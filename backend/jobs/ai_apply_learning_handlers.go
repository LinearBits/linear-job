package jobs

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// --- handlers ---

// handleAIApplyRunAnswers returns what a run proposed on the employer's form,
// plus the résumé and cover letter attached to its application. missingFile
// names the file field a waiting run stopped on; no typed answer fills it.
func (h *Handler) handleAIApplyRunAnswers(w http.ResponseWriter, r *http.Request) {
	p, _, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok {
		return
	}
	ls, ok := h.learningStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	ctx := r.Context()
	answers, err := ls.ListRunAnswers(ctx, p.ID, run.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answers query failed")
		return
	}
	h.markReusableAnswers(ctx, p.ID, run, answers)
	resp := map[string]any{"answers": answers}
	if file, missing := missingFile(run.Steps, run.Reason); missing && run.Status == aiRunNeedsUser {
		resp["missingFile"] = file
	}
	if app, err := h.repo.GetApplication(ctx, run.ApplicationID, p.ID); err == nil && app != nil {
		docs := h.runResumeDocuments(ctx, p.ID, app)
		if app.CoverLetterID != nil && *app.CoverLetterID != "" {
			if letter, err := h.repo.GetCoverLetter(ctx, *app.CoverLetterID, p.ID); err == nil && letter != nil {
				docs["coverLetter"] = map[string]any{"id": letter.ID, "title": letter.Title, "body": letter.Body}
			}
		}
		resp["documents"] = docs
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, resp)
}

// runResumeDocuments describes the résumé a run sends, resolved exactly as the
// runner packet does (resolveResumeAttachment): the kit's variant, else the
// application's résumé, else — with nothing picked — the latest résumé.
// resumeAttached is false when that lookup finds no file to send.
func (h *Handler) runResumeDocuments(ctx context.Context, profileID string, app *Application) map[string]any {
	attachment := h.resolveResumeAttachment(ctx, profileID, app)
	docs := map[string]any{"tailored": false, "resumeAttached": attachment != nil}
	if attachment != nil {
		docs["resumeFilename"] = attachment.Filename
	}
	if app.ResumeID != nil && *app.ResumeID != "" {
		docs["resumeId"] = *app.ResumeID
	}
	switch {
	case app.ResumeVariantID != nil && *app.ResumeVariantID != "":
		docs["resumeVariantId"] = *app.ResumeVariantID
		docs["resumeSource"] = "variant"
		docs["tailored"] = attachment != nil
	case app.ResumeID != nil && *app.ResumeID != "":
		docs["resumeSource"] = "application"
	case attachment != nil && h.resumes != nil:
		if latest, found, err := h.resumes.LatestResumeIDForOwner(ctx, profileID); err == nil && found {
			docs["resumeId"] = latest
			docs["resumeSource"] = "latest"
		}
	}
	return docs
}

// handleReviewAIApplyRunAnswers records the candidate's review of a run's
// answers. With no key every proposed answer is marked correct; with a key
// and an answer, that one is corrected. Confirmed and corrected answers are
// saved to the answer library so later forms reuse them.
func (h *Handler) handleReviewAIApplyRunAnswers(w http.ResponseWriter, r *http.Request) {
	p, _, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(r.Context(), p, entitlement.FlagAutoApply); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	ls, ok := h.learningStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	var body struct {
		Key    string `json:"key"`
		Answer string `json:"answer"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	ctx := r.Context()
	body.Key = strings.TrimSpace(body.Key)
	body.Answer = strings.TrimSpace(body.Answer)
	// A correction is the candidate's own words and may reach the library, so
	// the library's rules apply. A refused one changes nothing: the run's
	// answer keeps its review state and the library is not written.
	if body.Key != "" && body.Answer != "" {
		if msg := answerBodyProblem(body.Answer); msg != "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
			return
		}
	}
	answers, err := ls.ListRunAnswers(ctx, p.ID, run.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answers query failed")
		return
	}
	library, err := h.repo.ListAnswers(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answers query failed")
		return
	}
	saved := 0
	if body.Key == "" {
		if _, err := ls.ReviewRunAnswers(ctx, p.ID, run.ID, "", "correct", ""); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "review save failed")
			return
		}
		seenKeys := map[string]bool{}
		for _, a := range answers {
			if a.Review == "" && libraryWorthy(a) {
				normKey := normalizeQuestion(a.Label)
				if normKey != "" && seenKeys[normKey] {
					continue
				}
				if err := h.saveLibraryAnswer(ctx, p.ID, "", a.Label, a.Answer, library); err != nil {
					slog.WarnContext(r.Context(), "jobs: saving reviewed answer failed", "profile", p.ID, "error", err)
					continue
				}
				if normKey != "" {
					seenKeys[normKey] = true
				}
				saved++
			}
		}
	} else {
		var target *RunAnswer
		for i := range answers {
			if answers[i].Key == body.Key {
				target = &answers[i]
				break
			}
		}
		if target == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "answer not found")
			return
		}
		review, corrected := "correct", ""
		if body.Answer != "" && body.Answer != target.Answer {
			review, corrected = "corrected", body.Answer
		}
		if _, err := ls.ReviewRunAnswers(ctx, p.ID, run.ID, body.Key, review, corrected); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "review save failed")
			return
		}
		toSave := ""
		if review == "corrected" {
			toSave = corrected
		} else if libraryWorthy(*target) {
			toSave = target.Answer
		}
		if toSave != "" && !signatureRe.MatchString(target.Label) && !certificationRe.MatchString(target.Label) {
			if err := h.saveLibraryAnswer(ctx, p.ID, "", target.Label, toSave, library); err != nil {
				httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "library save failed")
				return
			}
			saved++
			if _, err := ls.DismissAnswerRequest(ctx, p.ID, body.Key); err != nil {
				slog.WarnContext(r.Context(), "jobs: clearing answered request failed", "profile", p.ID, "error", err)
			}
		}
	}
	updated, err := ls.ListRunAnswers(ctx, p.ID, run.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answers query failed")
		return
	}
	h.markReusableAnswers(ctx, p.ID, run, updated)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"answers": updated, "savedToLibrary": saved})
}

// handleListAnswerRequests returns the questions AI Apply met and could not
// answer, minus any the library now answers.
func (h *Handler) handleListAnswerRequests(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	ls, ok := h.learningStore()
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"requests": []AnswerRequest{}, "total": 0})
		return
	}
	ctx := r.Context()
	library, err := h.repo.ListAnswers(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	requests, err := ls.ListAnswerRequests(ctx, p.ID, maxAnswerRequests, answeredRequestLabels(library)...)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"requests": requests, "total": len(requests)})
}

// answeredRequestLabels names the saved questions as ListAnswerRequests finds
// them: by queue key, and by text for rows stored under an older key.
func answeredRequestLabels(library []Answer) []string {
	labels := make([]string, 0, 2*len(library))
	for _, a := range library {
		if label, ok := validExactAnswerKey(a); ok {
			labels = append(labels, label)
			for _, exact := range []string{answerRequestKey(a.Question), strings.TrimSpace(a.Question)} {
				if exact != label {
					labels = append(labels, exact)
				}
			}
		}
	}
	return labels
}

// handleAnswerAnswerRequest saves the candidate's answer to a queued question
// into the library and clears it from the queue.
func (h *Handler) handleAnswerAnswerRequest(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	var body struct {
		Key      string `json:"key"`
		Question string `json:"question"`
		Answer   string `json:"answer"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	// The question is an employer's label, stored clamped when AI Apply met it,
	// so clamping again keeps it (and the queue key derived from it) the same.
	// The answer is the candidate's own words: the library's rules apply, and
	// an over-long or unfinished answer is refused rather than cut.
	question := clampLen(strings.TrimSpace(body.Question), maxLongFieldLen)
	if question == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "This question has no text to answer. Mark it not relevant instead.")
		return
	}
	answer := strings.TrimSpace(body.Answer)
	if msg := answerBodyProblem(answer); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	if !libraryReusable(aiQuestion{Label: question}) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "This question cannot be saved for reuse across applications.")
		return
	}
	ctx := r.Context()
	library, err := h.repo.ListAnswers(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if err := h.saveLibraryAnswer(ctx, p.ID, "", question, answer, library); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	if ls, ok := h.learningStore(); ok {
		key := strings.TrimSpace(body.Key)
		if key == "" {
			key = answerRequestKey(question)
		}
		if _, err := ls.DismissAnswerRequest(ctx, p.ID, key); err != nil {
			slog.WarnContext(r.Context(), "jobs: clearing answered request failed", "profile", p.ID, "error", err)
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) handleDismissAnswerRequest(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	var body struct {
		Key string `json:"key"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	ls, ok := h.learningStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	dismissed, err := ls.DismissAnswerRequest(r.Context(), p.ID, strings.TrimSpace(body.Key))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !dismissed {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "question not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) handleListRejectionPatterns(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	ls, ok := h.learningStore()
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"patterns": []RejectionPattern{}})
		return
	}
	patterns, err := ls.ListRejectionPatterns(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"patterns": patterns})
}

// patternKey normalizes a hand-entered pattern the way learning does.
func patternKey(kind, label string) (norm, display string, err error) {
	label = strings.TrimSpace(label)
	switch kind {
	case "title":
		norm, display = titleFamily(label)
		if norm == "" {
			return "", "", errors.New("enter a job title, such as Data Engineer")
		}
	case "skill":
		norm, display = normalizeSkill(label), clampLen(label, maxPatternLabelLen)
		if norm == "" {
			return "", "", errors.New("enter a skill, such as Kubernetes")
		}
	default:
		return "", "", errors.New("kind must be title or skill")
	}
	return norm, display, nil
}

func (h *Handler) handleAddRejectionPattern(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	var body struct {
		Kind  string `json:"kind"`
		Label string `json:"label"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	kind := strings.TrimSpace(body.Kind)
	norm, label, err := patternKey(kind, body.Label)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	ls, ok := h.learningStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	pattern, err := ls.UpsertManualRejectionPattern(r.Context(), p.ID, kind, norm, label)
	if errors.Is(err, errRejectionPatternLimit) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", fmt.Sprintf("you can keep up to %d skip rules; remove one first", maxManualRejectionPatterns))
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"pattern": pattern})
}

func (h *Handler) handleRemoveRejectionPattern(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	var body struct {
		Kind string `json:"kind"`
		Key  string `json:"key"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.Kind != "title" && body.Kind != "skill" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "kind must be title or skill")
		return
	}
	ls, ok := h.learningStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	removed, err := ls.RemoveRejectionPattern(r.Context(), p.ID, body.Kind, strings.TrimSpace(body.Key))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !removed {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "pattern not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
