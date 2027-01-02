package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// resolveAllowedAI selects a personal client or an entitled platform client in
// one credential lookup. Callers can keep their non-AI fallback when it returns nil.
func (h *Handler) resolveAllowedAI(ctx context.Context, p *jobcontract.Profile) (*resumeopenai.Client, error) {
	ai, err := h.resolveAIFeatureClient(ctx, p.ID, FeatureWriting)
	if err != nil || ai == nil || !ai.Enabled() {
		return nil, err
	}
	if ai == h.ai && !h.hasEntitlement(ctx, p, jobcontract.FlagAIResume) {
		return nil, nil
	}
	return ai, nil
}

const maxKitAnswerIDs = 50

// handleBuildKit assembles an application kit: links a tailored resume
// variant + cover letter and snapshots selected answer-library entries onto
// the application, then marks it kit_ready. This never contacts a
// third-party ATS — it only prepares artifacts for the assisted apply step.
func (h *Handler) handleBuildKit(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
		return
	}
	app, err := h.repo.GetApplication(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}

	var body struct {
		ResumeVariantID string   `json:"resumeVariantId"`
		CoverLetterID   string   `json:"coverLetterId"`
		AnswerIDs       []string `json:"answerIds"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if len(body.AnswerIDs) > maxKitAnswerIDs {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "too many answerIds")
		return
	}

	var attachVariantID *string
	if body.ResumeVariantID != "" {
		if _, err := database.ParseUUID(body.ResumeVariantID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeVariantId")
			return
		}
		if h.resumes == nil {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume store not available")
			return
		}
		owned, err := h.resumes.ResumeVariantOwnedBy(ctx, body.ResumeVariantID, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if !owned {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resume variant not found")
			return
		}
		variantID := body.ResumeVariantID
		attachVariantID = &variantID
	}

	var coverLetterID *string
	if body.CoverLetterID != "" {
		if _, err := database.ParseUUID(body.CoverLetterID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid coverLetterId")
			return
		}
		letter, err := h.repo.GetCoverLetter(ctx, body.CoverLetterID, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if letter == nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "cover letter not found")
			return
		}
		coverLetterID = &body.CoverLetterID
	}

	for _, aid := range body.AnswerIDs {
		if _, err := database.ParseUUID(aid); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid answerId")
			return
		}
	}

	answers, err := h.repo.ListAnswers(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	wanted := make(map[string]bool, len(body.AnswerIDs))
	for _, id := range body.AnswerIDs {
		wanted[id] = true
	}
	snapshot := make([]map[string]string, 0, len(answers))
	for _, a := range answers {
		if body.AnswerIDs != nil {
			if !wanted[a.ID] {
				continue
			}
		} else if !a.IsDefault {
			continue
		}
		snapshot = append(snapshot, map[string]string{"question": a.Question, "answer": a.Answer, "category": a.Category})
	}
	snapshotJSON, err := json.Marshal(snapshot)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "encode failed")
		return
	}

	if attachVariantID != nil {
		updated, err := h.repo.UpdateApplication(ctx, id, p.ID, ApplicationUpdate{SetResumeVariant: true, ResumeVariantID: attachVariantID})
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
			return
		}
		if updated == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
	}

	if saved, err := h.repo.SetApplicationKit(ctx, id, p.ID, coverLetterID, snapshotJSON); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "kit save failed")
		return
	} else if !saved {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	}

	app, err = h.repo.GetApplication(ctx, id, p.ID)
	if err != nil || app == nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"application": app,
		"readiness":   h.applicationKitReadiness(ctx, p.ID, app),
	})
}

// handleSubmitApplication records assisted apply and returns the employer URL
// for the applicant to open. Sending an application is a separate action.
func (h *Handler) handleSubmitApplication(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
		return
	}
	app, err := h.repo.GetApplication(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	// Idempotency: only a 'saved' application can be submitted. A re-submit,
	// double-click, or replay of an already-applied or pipeline-advanced
	// application returns the current state without resetting its status.
	if app.Status != "saved" {
		h.writeAssistedSubmitResult(ctx, w, p, app)
		return
	}
	if reason, err := h.applicationEligibilityReason(ctx, app.JobID, p.ID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not verify job availability")
		return
	} else if reason != "" {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", reason)
		return
	}
	if !app.KitReady {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "build an application kit before applying")
		return
	}
	readiness := h.applicationKitReadiness(ctx, p.ID, app)
	if !readiness.Complete() {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "",
			"application kit is incomplete: "+strings.Join(readiness.MissingLabels(), ", "),
		)
		return
	}

	undoDaily, derr := h.takeDailyApplyWithUndo(ctx, p, app)
	if writeDailyJobLimit(w, derr) {
		return
	}
	// Only the caller who wins the status change sends an inbox notification.
	claimed, err := h.repo.SubmitApplication(ctx, id, p.ID, "assisted")
	if err != nil {
		undoDaily()
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "submit failed")
		return
	}
	app, err = h.repo.GetApplication(ctx, id, p.ID)
	if err != nil || app == nil {
		if !claimed {
			undoDaily()
		}
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !claimed {
		undoDaily()
		h.writeAssistedSubmitResult(ctx, w, p, app)
		return
	}

	h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
	title := "Application ready: " + app.JobTitle
	body := "Your kit for " + app.JobTitle + " at " + app.JobCompany + " is ready — open the employer's apply page to finish."
	var notifJobID *string
	if app.JobID != "" {
		notifJobID = &app.JobID
	}
	if _, err := h.repo.CreateNotification(ctx, p.ID, "applied", title, body, notifJobID, &app.ID); err != nil {
		slog.WarnContext(r.Context(), "jobs: submit notification failed", "profile", p.ID, "application", id, "error", err)
	}

	h.writeAssistedSubmitResult(ctx, w, p, app)
}

func (h *Handler) writeAssistedSubmitResult(ctx context.Context, w http.ResponseWriter, p *jobcontract.Profile, app *Application) {
	// Older clients display creditsBalance. The balance is informational and
	// its availability cannot prevent a manual application.
	balance, _ := h.creditBalance(ctx, p, h.monthlyApplyCredits(ctx, p))
	applyURL := ""
	if app.Job != nil {
		applyURL = app.Job.ApplyURL
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"application":    app,
		"applyUrl":       applyURL,
		"creditsBalance": balance,
	})
}

// refundCredit reverses a spent credit when the submit step that consumed it
// failed. Returns the resulting balance.
