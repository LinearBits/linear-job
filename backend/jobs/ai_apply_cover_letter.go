package jobs

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// aiApplyCoverLetterQuestion names the cover letter on a review hold when no
// form field did.
const aiApplyCoverLetterQuestion = "Cover letter"

// errCoverLetterNeedsReview stops an AI Apply email before it is prepared.
var errCoverLetterNeedsReview = errors.New("the cover letter AI Apply wrote needs your approval before it is sent")

// coverLetterLabelRe matches what the extension pastes the letter into.
var coverLetterLabelRe = regexp.MustCompile(`\bcover ?letter`)

func coverLetterQuestion(label string) bool {
	return coverLetterLabelRe.MatchString(normalizeQuestion(label))
}

func coverLetterTextField(q aiQuestion) bool {
	return (q.Type == "text" || q.Type == "textarea") && len(q.Options) == 0 &&
		coverLetterQuestion(q.Label) && !neverDraft(q.Label) && !personalYesNoQuestion(q.Label)
}

// answerLimit is how much of an answer to the question is kept and approved.
func answerLimit(question string) int {
	if coverLetterQuestion(question) {
		return maxCoverLetterLen
	}
	return maxLongFieldLen
}

// letterForRun is the text of the run's cover letter: the member's own letter,
// or the text they approved on the run. draft means AI wrote it and the member
// has neither edited it (UpdateCoverLetter then stores it as "manual") nor
// approved it.
func letterForRun(letter *CoverLetter, run *AIApplyRun) (text string, draft bool) {
	if letter == nil {
		return "", false
	}
	if letter.Source != "ai" {
		return letter.Body, false
	}
	for _, a := range packetApprovedAnswers(run) {
		if coverLetterQuestion(a.Question) && strings.TrimSpace(a.Answer) != "" {
			return a.Answer, false
		}
	}
	return letter.Body, true
}

func (h *Handler) applicationCoverLetter(ctx context.Context, profileID string, app *Application) (*CoverLetter, error) {
	if app == nil || app.CoverLetterID == nil || *app.CoverLetterID == "" {
		return nil, nil
	}
	return h.repo.GetCoverLetter(ctx, *app.CoverLetterID, profileID)
}

// answersForReview are the run's answers, and with includeLetter its cover
// letter, that the candidate has to approve before anything is sent.
func (h *Handler) answersForReview(ctx context.Context, learning aiApplyLearningStore, profileID string, run *AIApplyRun, includeLetter bool) ([]ReviewedAnswer, error) {
	answers, err := learning.ListRunAnswers(ctx, profileID, run.ID)
	if err != nil {
		return nil, err
	}
	approved := approvedAnswerIndex(run)
	pending := slices.DeleteFunc(answersAwaitingReview(answers), func(a ReviewedAnswer) bool {
		_, ok := approved[normalizeQuestion(a.Question)]
		return ok
	})
	if !includeLetter || slices.ContainsFunc(pending, func(a ReviewedAnswer) bool { return coverLetterQuestion(a.Question) }) {
		return pending, nil
	}
	app, err := h.repo.GetApplication(ctx, run.ApplicationID, profileID)
	if err != nil {
		return nil, err
	}
	letter, err := h.applicationCoverLetter(ctx, profileID, app)
	if err != nil {
		return nil, err
	}
	if text, draft := letterForRun(letter, run); draft && strings.TrimSpace(text) != "" && !hasUnresolvedTemplateFields(text) {
		pending = append(pending, ReviewedAnswer{Question: aiApplyCoverLetterQuestion, Answer: text})
	}
	return pending, nil
}

// stopRunForReview parks a leased run as needs_user until the candidate
// approves pending. A nil run means its lease moved on.
func (h *Handler) stopRunForReview(ctx context.Context, store aiApplyStore, profileID string, run *AIApplyRun, runnerID string, pending []ReviewedAnswer) (*AIApplyRun, error) {
	reviews := h.storesView().aiApplyReviewStore
	ok := reviews != nil
	if !ok {
		return nil, errors.New("AI Apply review storage unavailable")
	}
	if stored, err := reviews.SetAIApplyReviewAnswers(ctx, profileID, run.ID, runnerID, pending); err != nil || !stored {
		return nil, err
	}
	held, err := store.FinishAIApplyRun(ctx, profileID, run.ID, aiRunNeedsUser, aiApplyReviewReason, "", false, []string{aiRunRunning}, runnerID)
	if err != nil || held == nil {
		return nil, err
	}
	what := "Check the answers AI Apply wrote for " + firstNonBlank(run.JobCompany, "the employer") + " and approve them to submit (" + needsUserCopy(aiApplyReviewReason) + ")."
	if len(pending) == 1 && coverLetterQuestion(pending[0].Question) {
		what = "Check the cover letter AI Apply wrote for " + firstNonBlank(run.JobCompany, "the employer") + " and approve it to send your application."
	}
	h.notifyRun(ctx, profileID, run, "AI Apply needs you: "+run.JobTitle, what)
	h.PublishApplicationChange(ctx, profileID, run.ApplicationID, ApplicationChangeSourceAIApply)
	return held, nil
}

// holdMissingCoverLetter turns a runner's "this form needs a cover letter" into
// a review hold when the letter exists and only waits for approval, so the
// approval releases it. Nil means the runner's own outcome stands.
func (h *Handler) holdMissingCoverLetter(ctx context.Context, store aiApplyStore, profileID string, run *AIApplyRun, runnerID, reason string) (*AIApplyRun, error) {
	field, ok := strings.CutPrefix(reason, "unknown-field:")
	if !ok || !coverLetterQuestion(field) {
		return nil, nil
	}
	learning, ok := h.learningStore()
	if !ok {
		return nil, nil
	}
	if settings, err := store.GetAIApplySettings(ctx, profileID); err != nil || !settings.ReviewBeforeSubmit {
		return nil, err
	}
	pending, err := h.answersForReview(ctx, learning, profileID, run, true)
	if err != nil || !slices.ContainsFunc(pending, func(a ReviewedAnswer) bool { return coverLetterQuestion(a.Question) }) {
		return nil, err
	}
	return h.stopRunForReview(ctx, store, profileID, run, runnerID, pending)
}

// draftLetterHold queues an email run that is due at once: the email worker
// picks it up next and holds it for review.
func draftLetterHold() AIApplyHold {
	return AIApplyHold{aiHoldSitePacing, time.Now()}
}

// emailApplyOptions are the AI Apply rules of an application email; the zero
// value sends the kit as it is, as the member's own "Apply by email" does.
type emailApplyOptions struct {
	// Automatic marks a send by AI Apply, which needs only what the email
	// carries instead of the whole kit checklist.
	Automatic bool
	// Run supplies the cover letter text the member approved.
	Run *AIApplyRun
	// HoldDraftLetter refuses a letter AI wrote that the member has not
	// approved, with errCoverLetterNeedsReview.
	HoldDraftLetter bool
}

func (h *Handler) applyApplicationByEmail(ctx context.Context, p *jobcontract.Profile, applicationID string) (*Application, int, error) {
	return h.applyApplicationByEmailWithOptions(ctx, p, applicationID, emailApplyOptions{})
}
