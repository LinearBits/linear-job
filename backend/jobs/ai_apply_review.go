package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// aiApplyReviewReason is the needs_user reason of a run held at Submit until
// the candidate approves the answers AI Apply wrote.
const aiApplyReviewReason = "review-before-submit"

// aiAnswerSourceApproved marks a runner answer the candidate approved; it is
// already recorded and reviewed, so it is not recorded again.
const aiAnswerSourceApproved = "approved"

// ReviewedAnswer is one form answer: as AI Apply wrote it while a review hold
// waits on it, or as the candidate approved it.
type ReviewedAnswer struct {
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

// aiApplyReviewStore is optional so handler fakes need not implement it.
type aiApplyReviewStore interface {
	SetAIApplyReviewAnswers(ctx context.Context, profileID, runID, runnerID string, answers []ReviewedAnswer) (bool, error)
	ApproveAIApplyRun(ctx context.Context, profileID, runID string, answers []ReviewedAnswer) (bool, error)
}

type aiApplyApproveAndRequeueStore interface {
	ApproveAndRequeueAIApplyRun(ctx context.Context, profileID, runID string, answers []ReviewedAnswer) (*AIApplyRun, bool, error)
}

func reviewedAnswersJSON(raw []byte) []ReviewedAnswer {
	out := []ReviewedAnswer{}
	if len(raw) > 0 && json.Unmarshal(raw, &out) != nil {
		return []ReviewedAnswer{}
	}
	return out
}

// answersAwaitingReview includes every unreviewed proposal, including option fields.
func answersAwaitingReview(answers []RunAnswer) []ReviewedAnswer {
	out := []ReviewedAnswer{}
	for _, a := range answers {
		if (a.Source != "ai" && a.Source != "template") || a.Review == "corrected" || (a.Review == "correct" && a.CorrectedAnswer == "") {
			continue
		}
		answer := firstNonBlank(a.CorrectedAnswer, a.Answer)
		if strings.TrimSpace(answer) == "" {
			continue
		}
		out = append(out, ReviewedAnswer{Question: firstNonBlank(a.Label, a.Key), Answer: answer})
	}
	return out
}

// holdRunForReview enforces review before submit at the runner's submit
// event, which the runner sends before it clicks Submit. A run with answers
// awaiting review that the candidate has not approved stops as needs_user,
// those answers on its record, and the runner gets 409 review_required. An
// approval covers the questions it answered, not new ones a later page asks.
// The claim withheld a cover letter AI wrote, so includeLetter (false only
// when the runner saw no field for one) puts it up for approval too.
// It reports whether it wrote the response.
func (h *Handler) holdRunForReview(w http.ResponseWriter, r *http.Request, store aiApplyStore, profileID string, run *AIApplyRun, runnerID string, includeLetter bool) bool {
	ctx := r.Context()
	settings, err := store.GetAIApplySettings(ctx, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "approval settings unavailable")
		return true
	}
	if !settings.Enabled || settings.Consent == nil || settings.Consent.Version != aiApplyTermsVersion ||
		settings.Consent.Actor != aiApplyConsentSelf {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "confirm AI Apply in your settings before submitting")
		return true
	}
	learning, hasLearning := h.learningStore()
	if !hasLearning || h.storesView().aiApplyReviewStore == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "answer review unavailable")
		return true
	}
	pending, err := h.answersForReview(ctx, learning, profileID, run, includeLetter)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answers query failed")
		return true
	}
	if len(pending) == 0 {
		return false
	}
	held, err := h.stopRunForReview(ctx, store, profileID, run, runnerID, pending)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "review hold failed")
		return true
	}
	if held == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run is no longer running")
		return true
	}
	p := httputil.NewProblem(r, http.StatusConflict, "review_required", "Approve the answers AI Apply wrote before it submits.")
	httputil.WriteProblem(w, r, p)
	return true
}

// An unsaved proposal would be invisible to the submit review.
func withholdUnrecordedDrafts(out []aiAnswer) {
	for i := range out {
		if out[i].Source == "ai" || out[i].Source == "template" {
			out[i].Answer, out[i].Source, out[i].Provider = "", "none", ""
		}
	}
}

// runnerEchoesReviewHold: after a 409 review_required the runner reports the
// hold it was told about as its own needs_user finish. The run already
// stopped there, so that report is answered with the run, not a conflict.
func runnerEchoesReviewHold(run *AIApplyRun, runnerID, outcome, reason string) bool {
	return outcome == aiRunNeedsUser && (run.Reason == aiApplyReviewReason || run.Reason == "resume_changed") &&
		run.Status == aiRunNeedsUser && strings.TrimSpace(reason) == run.Reason &&
		runnerID != "" && run.runnerID == clampLen(runnerID, 100)
}

// approvedAnswers validates the candidate's approval against the answers the
// hold waits on: each must be approved, non-empty and free of template
// placeholders. It returns the approved answers, or a client error message
// and the review questions left out.
func approvedAnswers(in, waiting []ReviewedAnswer) ([]ReviewedAnswer, []string, string) {
	if len(in) == 0 {
		return nil, nil, "answers required"
	}
	if len(in) > aiApplyMaxQuestions {
		return nil, nil, "too many answers"
	}
	out := make([]ReviewedAnswer, 0, len(in))
	given := map[string]bool{}
	for _, a := range in {
		question := strings.TrimSpace(a.Question)
		answer := strings.TrimSpace(a.Answer)
		key := normalizeQuestion(question)
		if key == "" || answer == "" {
			return nil, nil, "every answer needs a question and an answer"
		}
		if tooLong(question, maxLongFieldLen) || tooLong(answer, answerLimit(question)) {
			return nil, nil, "answers are too long"
		}
		if hasUnresolvedTemplateFields(answer) {
			return nil, nil, "fill in the placeholders before approving"
		}
		if given[key] {
			continue
		}
		given[key] = true
		out = append(out, ReviewedAnswer{Question: question, Answer: answer})
	}
	var missing []string
	for _, a := range waiting {
		if !given[normalizeQuestion(a.Question)] {
			missing = append(missing, a.Question)
		}
	}
	return out, missing, ""
}

// mergeApprovedAnswers keeps what the candidate approved on an earlier hold
// of the run, the new approval winning for a question asked again.
func mergeApprovedAnswers(run *AIApplyRun, answers []ReviewedAnswer) []ReviewedAnswer {
	given := map[string]bool{}
	for _, a := range answers {
		given[normalizeQuestion(a.Question)] = true
	}
	merged := append([]ReviewedAnswer{}, answers...)
	for _, a := range packetApprovedAnswers(run) {
		if key := normalizeQuestion(a.Question); key != "" && !given[key] && len(merged) < 2*aiApplyMaxQuestions {
			given[key] = true
			merged = append(merged, a)
		}
	}
	return merged
}

// approvedAnswerIndex maps an approved run's answers by normalized question.
func approvedAnswerIndex(run *AIApplyRun) map[string]string {
	out := map[string]string{}
	if run == nil || !run.Approved {
		return out
	}
	for _, a := range run.ApprovedAnswers {
		if key := normalizeQuestion(a.Question); key != "" {
			out[key] = a.Answer
		}
	}
	return out
}

func packetApprovedAnswers(run *AIApplyRun) []ReviewedAnswer {
	if run == nil || !run.Approved || run.ApprovedAnswers == nil {
		return []ReviewedAnswer{}
	}
	return run.ApprovedAnswers
}

// handleApproveAIApplyRun stores the answers the candidate approved for a run
// held for review and puts it back in the queue. The next claim carries them
// (approvedAnswers) and the runner fills them in verbatim.
func (h *Handler) handleApproveAIApplyRun(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	p, store, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	reviews := h.storesView().aiApplyReviewStore
	ok = reviews != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "AI Apply is unavailable")
		return
	}
	var body struct {
		Answers []ReviewedAnswer `json:"answers"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if run.Status != aiRunNeedsUser || run.Reason != aiApplyReviewReason {
		writeNotAwaitingReview(w)
		return
	}
	answers, missing, problem := approvedAnswers(body.Answers, run.ReviewAnswers)
	if problem != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", problem)
		return
	}
	if len(missing) > 0 {
		prob := httputil.NewProblem(r, http.StatusUnprocessableEntity, "answers_incomplete", "Approve every answer AI Apply wrote.")
		prob.Fields = map[string]any{"missing": missing}
		httputil.WriteProblem(w, r, prob)
		return
	}
	if !ensureAIApplyEnabledOrErr(w, r, ctx, store, p.ID) {
		return
	}
	if !h.usesAIApplyTrial(ctx, p) {
		if _, err := h.creditBalance(ctx, p, h.monthlyApplyCredits(ctx, p)); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "credit balance unavailable")
			return
		}
	}
	merged := mergeApprovedAnswers(run, answers)
	var (
		approved bool
		updated  *AIApplyRun
		err      error
	)
	if atomicStore, ok := reviews.(aiApplyApproveAndRequeueStore); ok {
		updated, approved, err = atomicStore.ApproveAndRequeueAIApplyRun(ctx, p.ID, run.ID, merged)
		if err != nil && !approved {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "approve failed")
			return
		}
		if !approved {
			writeNotAwaitingReview(w)
			return
		}
	} else {
		approved, err = reviews.ApproveAIApplyRun(ctx, p.ID, run.ID, merged)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "approve failed")
			return
		}
		if !approved {
			writeNotAwaitingReview(w)
			return
		}
		updated, err = store.RequeueAIApplyRun(ctx, p.ID, run.ID, false)
	}
	switch {
	case errors.Is(err, errAIApplyQueueCapacity):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", noApplicationCreditsMessage)
		return
	case errors.Is(err, errAIApplyPossibleSubmit), errors.Is(err, errAIApplyRunOpen):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
		return
	case err != nil:
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "requeue failed")
		return
	case updated == nil:
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this application is no longer waiting to be sent")
		return
	}
	h.learnApprovedAnswers(ctx, p.ID, run.ID, answers)
	h.PublishApplicationChange(ctx, p.ID, run.ApplicationID, ApplicationChangeSourceAIApply)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"run": updated})
}

func writeNotAwaitingReview(w http.ResponseWriter) {
	httputil.WriteProblem(w, nil, httputil.NewProblem(nil, http.StatusConflict, "not_awaiting_review", "This run is not waiting for its answers to be approved."))
}

// learnApprovedAnswers marks the run's recorded answers reviewed: kept as
// written, or corrected to what the candidate approved.
func (h *Handler) learnApprovedAnswers(ctx context.Context, profileID, runID string, answers []ReviewedAnswer) {
	learning, ok := h.learningStore()
	if !ok {
		return
	}
	recorded, err := learning.ListRunAnswers(ctx, profileID, runID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply approved answers not learned", "run", runID, "error", err)
		return
	}
	byKey := map[string]RunAnswer{}
	for _, a := range recorded {
		byKey[a.Key] = a
	}
	for _, a := range answers {
		row, found := byKey[clampLen(normalizeQuestion(a.Question), 500)]
		if !found || row.Review != "" {
			continue
		}
		review, corrected := "correct", ""
		if strings.TrimSpace(row.Answer) != a.Answer {
			review, corrected = "corrected", a.Answer
		}
		if _, err := learning.ReviewRunAnswers(ctx, profileID, runID, row.Key, review, corrected); err != nil {
			slog.WarnContext(ctx, "jobs: AI Apply approved answer not learned", "run", runID, "error", err)
		}
	}
}
