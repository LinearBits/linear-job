package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// cutLabelMin: older extensions report at most 80 characters of a question,
// so a label shorter than this is whole.
const cutLabelMin = 70

// aiApplyAnswerStore is optional so handler fakes need not implement it.
type aiApplyAnswerStore interface {
	AnswerAIApplyRun(ctx context.Context, profileID, runID string, answers []ReviewedAnswer) (bool, error)
}

// askedQuestion finds the recorded question a reported label names: the same
// label, or the only one a cut label begins, unanswered ones first.
func askedQuestion(rows []RunAnswer, label string) *RunAnswer {
	key := normalizeQuestion(label)
	if key == "" {
		return nil
	}
	var begun, unanswered []*RunAnswer
	for i := range rows {
		asked := normalizeQuestion(rows[i].Label)
		if asked == key {
			return &rows[i]
		}
		if !strings.HasPrefix(asked, key) {
			continue
		}
		begun = append(begun, &rows[i])
		if rows[i].Source == "none" {
			unanswered = append(unanswered, &rows[i])
		}
	}
	switch {
	case utf8.RuneCountInString(label) < cutLabelMin:
		return nil
	case len(unanswered) == 1:
		return unanswered[0]
	case len(begun) == 1:
		return begun[0]
	}
	return nil
}

// fieldAnswerProblem says what a field takes when the typed answer is not it,
// or "". A select may list only the options it had loaded, so it is not checked.
func fieldAnswerProblem(q aiQuestion, answer string) string {
	if fieldAnswer(q, answer) != "" {
		return ""
	}
	switch {
	case q.Type == "radio" || q.Type == "checkbox":
		const shown = 8
		if len(q.Options) > shown {
			return fmt.Sprintf("Use the form's own choices, such as: %s.", strings.Join(q.Options[:shown], ", "))
		}
		return "Use the form's own choices: " + strings.Join(q.Options, ", ") + "."
	case len(q.Options) > 0:
		return ""
	case q.Type == "date":
		return "Enter the full date, such as 2027-02-01."
	case q.Type == "number":
		return "Enter one number, such as 120000."
	}
	return ""
}

// handleAnswerAIApplyRun stores the answer the candidate typed for the question
// a run stopped on and queues the run again. The answer belongs to this run, so
// it works for a question the library must not reuse; saveToLibrary also keeps
// it for later forms when the question is reusable. Drafts of the run stay
// unreviewed. A refused retry keeps the answer on the run.
func (h *Handler) handleAnswerAIApplyRun(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, _, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	learning, hasLearning := h.learningStore()
	store := h.storesView().aiApplyAnswerStore
	hasStore := store != nil
	if !hasLearning || !hasStore {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "AI Apply is unavailable")
		return
	}
	var body struct {
		Question      string `json:"question"`
		Answer        string `json:"answer"`
		SaveToLibrary bool   `json:"saveToLibrary"`
		Category      string `json:"category"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	q := aiQuestion{Label: clampLen(strings.TrimSpace(body.Question), maxLongFieldLen)}
	answer := strings.TrimSpace(body.Answer)
	if normalizeQuestion(q.Label) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "This question has no text to answer. Finish it in the employer tab.")
		return
	}
	if msg := answerBodyProblem(answer); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	body.Category = strings.TrimSpace(body.Category)
	if body.Category != "" && !answerCategories[body.Category] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid category")
		return
	}
	if signatureRe.MatchString(q.Label) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Only you can sign. Finish this one in the employer tab.")
		return
	}
	if certificationRe.MatchString(q.Label) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Only you can certify or agree to declarations. Finish this one in the employer tab.")
		return
	}
	if run.Status != aiRunNeedsUser || !strings.HasPrefix(run.Reason, unknownFieldPrefix) {
		writeNotAwaitingAnswer(w)
		return
	}
	if _, missing := missingFile(run.Steps, run.Reason); missing {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "file_required", "The form needs a file here, not text. Attach it in the employer tab.")
		return
	}
	if aiApplyStepsHavePossibleSubmit(run.Steps) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "check the employer site and confirmation email before retrying")
		return
	}
	rows, err := learning.ListRunAnswers(ctx, p.ID, run.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answers query failed")
		return
	}
	row := askedQuestion(rows, q.Label)
	if row != nil {
		q = aiQuestion{Label: row.Label, Type: row.FieldType, Options: row.Options}
		if signatureRe.MatchString(q.Label) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Only you can sign. Finish this one in the employer tab.")
			return
		}
		if certificationRe.MatchString(q.Label) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Only you can certify or agree to declarations. Finish this one in the employer tab.")
			return
		}
		if msg := fieldAnswerProblem(q, answer); msg != "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
			return
		}
	}
	typed := firstNonBlank(fieldAnswer(q, answer), answer)
	stored, err := store.AnswerAIApplyRun(ctx, p.ID, run.ID, mergeApprovedAnswers(run, []ReviewedAnswer{{Question: q.Label, Answer: typed}}))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answer save failed")
		return
	}
	if !stored {
		writeNotAwaitingAnswer(w)
		return
	}
	if row != nil {
		if _, err := learning.ReviewRunAnswers(ctx, p.ID, run.ID, row.Key, "corrected", typed); err != nil {
			slog.WarnContext(r.Context(), "jobs: AI Apply typed answer not recorded", "run", run.ID, "error", err)
		}
	}
	if body.SaveToLibrary {
		if err := h.saveRunAnswerToLibrary(ctx, p.ID, run, learning, q, body.Category, answer); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError,
				"Your answer is kept for this application, but it could not be saved to your library. Try again.")
			return
		}
	}
	retry := r.WithContext(ctx)
	retry.Body, retry.ContentLength = http.NoBody, 0
	h.handleRetryAIApplyRun(w, retry)
}

func (h *Handler) saveRunAnswerToLibrary(ctx context.Context, profileID string, run *AIApplyRun, learning aiApplyLearningStore, q aiQuestion, category, answer string) error {
	question := []RunAnswer{{Label: q.Label, Options: q.Options}}
	if h.markReusableAnswers(ctx, profileID, run, question); !question[0].Reusable {
		return nil
	}
	library, err := h.repo.ListAnswers(ctx, profileID)
	if err != nil {
		return err
	}
	if err := h.saveLibraryAnswer(ctx, profileID, category, q.Label, answer, library); err != nil {
		return err
	}
	if _, err := learning.DismissAnswerRequest(ctx, profileID, answerRequestKey(q.Label)); err != nil {
		slog.WarnContext(ctx, "jobs: clearing answered request failed", "profile", profileID, "error", err)
	}
	return nil
}

func writeNotAwaitingAnswer(w http.ResponseWriter) {
	httputil.WriteProblem(w, nil, httputil.NewProblem(nil, http.StatusConflict, "not_awaiting_answer", "This run is not waiting for an answer."))
}
