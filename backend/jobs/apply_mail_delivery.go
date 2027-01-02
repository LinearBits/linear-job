package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/telemetry"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobmail"
)

var (
	errEmailApplyNotFound           = errors.New("not found")
	errEmailApplyNoCredits          = errors.New(noApplicationCreditsMessage)
	errEmailApplyProviderHealth     = errors.New("apply inbox provider health is unavailable")
	errEmailApplyMailNotConfigured  = errors.New("mail not configured")
	errEmailApplyAliasesUnsupported = errors.New("mail not configured for apply aliases")
	errEmailApplyInboxDisabled      = errors.New("enable your apply inbox before email apply")
	errEmailApplyNoJob              = errors.New("application has no job")
	errEmailApplyNoEmployerEmail    = errors.New("employer email not available for this job")
	errEmailApplyKitRequired        = errors.New("kit required")
)

func (h *Handler) handleApplyByEmail(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
		return
	}
	// A new send is paced like AI Apply; resuming one already prepared is not.
	release := func() {}
	undoDaily := func() {}
	current, gerr := h.repo.GetApplication(ctx, id, p.ID)
	if gerr != nil {
		httputil.LogAndWriteErrForRequest(w, r, gerr, http.StatusInternalServerError, "query failed")
		return
	}
	if current != nil && current.Status == "saved" {
		var derr error
		undoDaily, derr = h.takeDailyApplyWithUndo(ctx, p, current)
		if writeDailyJobLimit(w, derr) {
			return
		}
		applyURL := firstNonBlank(current.SourceURL, current.CanonicalURL)
		if current.Job != nil {
			applyURL = firstNonBlank(current.Job.ApplyURL, applyURL)
		}
		if employer := h.employerApplyEmail(ctx, current, applyURL); employer != "" {
			hold, rel, perr := h.takeEmailSlot(ctx, p.ID, "manual", emailSiteKey(employer))
			if perr != nil {
				undoDaily()
				httputil.LogAndWriteErrForRequest(w, r, perr, http.StatusInternalServerError, "pacing check failed")
				return
			}
			if hold != nil {
				undoDaily()
				wait := max(int(time.Until(hold.Until).Seconds()), 1)
				w.Header().Set("Retry-After", strconv.Itoa(wait))
				prob := httputil.NewProblem(r, http.StatusTooManyRequests, "email_apply_held",
					"AI Apply is spacing out applications so employers do not see a burst. Try again later.")
				prob.Fields = map[string]any{"status": "held", "hold": hold}
				httputil.WriteProblem(w, r, prob)
				return
			}
			release = rel
		}
	}
	app, balance, err := h.applyApplicationByEmail(ctx, p, id)
	if !emailSendMayHaveLeft(err) {
		release()
		undoDaily()
	}
	if err != nil {
		var unavailable *applicationUnavailableError
		if errors.As(err, &unavailable) {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", unavailable.Error())
			return
		}
		var setup *emailApplySetupError
		if errors.As(err, &setup) {
			slog.InfoContext(r.Context(), "jobs: email apply refused", "application", id, "error", err)
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", setup.Error())
			return
		}
		if errors.Is(err, errAIApplyRunOpen) {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
			return
		}
		if errors.Is(err, errEmailApplyPending) {
			telemetry.Event(ctx, "application.email.submit", "outcome", "pending", "profileId", p.ID, "applicationId", id)
			httputil.WriteJSON(w, http.StatusAccepted, map[string]any{
				"status": "pending", "message": errEmailApplyPending.Error(), "creditsBalance": balance,
			})
			return
		}
		if errors.Is(err, errEmailApplyNeedsReview) {
			response := map[string]any{
				"status": "needs_review", "message": errEmailApplyNeedsReview.Error(), "creditsBalance": balance,
			}
			var reviewErr *emailApplyReviewRequiredError
			if errors.As(err, &reviewErr) && reviewErr.OperationID != "" {
				response["operationId"] = reviewErr.OperationID
			}
			httputil.WriteJSON(w, http.StatusConflict, response)
			return
		}
		telemetry.Failure(
			ctx, "application.email.submit", err,
			"profileId", p.ID,
			"applicationId", id,
		)
		// The client sees a fixed message per outcome: err can wrap database
		// or provider text, which is logged, never echoed.
		status, msg := http.StatusInternalServerError, "email apply failed"
		switch {
		case errors.Is(err, errEmailApplyNotFound):
			status, msg = http.StatusNotFound, "application not found"
		case errors.Is(err, errEmailApplyNoCredits):
			status, msg = http.StatusPaymentRequired, "not enough apply credits"
		case errors.Is(err, errEmailApplyProviderHealth):
			status, msg = http.StatusServiceUnavailable, "apply inbox provider health is unavailable"
		case errors.Is(err, errEmailApplyInboxDisabled),
			errors.Is(err, errEmailApplyMailNotConfigured),
			errors.Is(err, errEmailApplyAliasesUnsupported),
			errors.Is(err, errEmailApplyNoJob),
			errors.Is(err, errEmailApplyNoEmployerEmail),
			errors.Is(err, errEmailApplyKitRequired):
			status, msg = http.StatusBadRequest, emailApplyBadRequestMessage(err.Error())
		}
		if status >= 500 {
			httputil.LogAndWriteErrForRequest(w, r, err, status, msg)
			return
		}
		slog.InfoContext(r.Context(), "jobs: email apply refused", "application", id, "status", status, "error", err)
		httputil.WriteErrForRequest(w, r, status, "", msg)
		return
	}
	telemetry.Event(
		ctx, "application.email.submit",
		"outcome", "success",
		"profileId", p.ID,
		"applicationId", id,
	)
	h.attachApplicationFits(ctx, p.ID, []*Application{app})
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"application":    app,
		"creditsBalance": balance,
	})
}

// applyApplicationByEmailWithOptions sends the application kit from the user's
// apply inbox address to the job's employer email after an explicit user action.
func (h *Handler) applyApplicationByEmailWithOptions(ctx context.Context, p *profile.Profile, applicationID string, opts emailApplyOptions) (*Application, int, error) {
	if p == nil || p.ID == "" {
		return nil, 0, fmt.Errorf("profile required")
	}
	profileID := p.ID
	if h.mail == nil || !h.mail.Available() {
		return nil, 0, errEmailApplyMailNotConfigured
	}
	vault, err := h.careerInboxForSend(ctx, profileID)
	if err != nil {
		return nil, 0, err
	}
	if vault == nil || !vault.ApplyInboxEnabled || vault.ApplyInboxAddress == "" {
		return nil, 0, errEmailApplyInboxDisabled
	}
	if !h.currentApplyInboxHealth(ctx, vault, p.Email).Active {
		return nil, 0, errEmailApplyProviderHealth
	}
	app, err := h.repo.GetApplication(ctx, applicationID, profileID)
	if err != nil {
		return nil, 0, err
	}
	if app == nil {
		return nil, 0, errEmailApplyNotFound
	}
	if app.Status == "saved" {
		if reason, err := h.applicationEligibilityReason(ctx, app.JobID, profileID); err != nil {
			return nil, 0, err
		} else if reason != "" {
			return nil, 0, &applicationUnavailableError{reason: reason}
		}
	}
	initialGrant := h.monthlyApplyCredits(ctx, p)
	if err := h.ensureMonthlyCredits(ctx, p, initialGrant); err != nil {
		return nil, 0, err
	}
	// Idempotency: an application that is not 'saved' has already been applied
	// via another method, or has a durable email operation to resume/finalize.
	if app.Status != "saved" {
		prepared, err := h.repo.PrepareEmailApply(ctx, EmailApplyPrepare{
			ApplicationID: applicationID, ProfileID: profileID, JobID: app.JobID,
		})
		if err != nil {
			return nil, 0, err
		}
		return h.finishPreparedEmailApply(ctx, app, prepared)
	}
	if !h.mail.SupportsExplicitFrom() {
		return nil, 0, errEmailApplyAliasesUnsupported
	}
	if app.JobID == "" {
		return nil, 0, errEmailApplyNoJob
	}
	stored, applyURL, err := h.repo.GetJobApplyEmail(ctx, app.JobID)
	if err != nil {
		return nil, 0, err
	}
	employer := ResolveApplyEmail(stored, applyURL)
	if employer == "" && app.Job != nil {
		employer = ExtractMailto(app.Job.ApplyURL)
	}
	if employer == "" {
		return nil, 0, errEmailApplyNoEmployerEmail
	}

	if !app.KitReady {
		if err := h.autoBuildMinimalKit(ctx, profileID, applicationID); err != nil {
			return nil, 0, fmt.Errorf("%w: %w", errEmailApplyKitRequired, err)
		}
		app, err = h.repo.GetApplication(ctx, applicationID, profileID)
		if err != nil || app == nil {
			return nil, 0, fmt.Errorf("query failed")
		}
	}
	readiness := h.applicationKitReadiness(ctx, profileID, app)
	if opts.Automatic {
		if strings.TrimSpace(vault.FullName) == "" {
			return nil, 0, &emailApplySetupError{"add your full name to your Autofill profile before AI Apply emails an application"}
		}
	} else if !readiness.Complete() {
		return nil, 0, &emailApplySetupError{"application kit is incomplete: " + strings.Join(readiness.MissingLabels(), ", ")}
	}

	// Resolve the résumé before claiming, charging, or sending. A ready résumé
	// record without retrievable bytes is not safe to present as a complete
	// email application.
	attachment := h.resolveResumeAttachment(ctx, profileID, app)
	if attachment == nil {
		return nil, 0, &emailApplySetupError{"add a résumé that can be attached before applying by email"}
	}

	coverLetter := ""
	if app.CoverLetterID != nil && *app.CoverLetterID != "" {
		letter, lerr := h.repo.GetCoverLetter(ctx, *app.CoverLetterID, profileID)
		if lerr != nil {
			return nil, 0, fmt.Errorf("linked cover letter unavailable: %w", lerr)
		}
		if letter == nil || strings.TrimSpace(letter.Body) == "" {
			return nil, 0, &emailApplySetupError{"linked cover letter is missing or empty; update the application kit"}
		}
		text, draft := letterForRun(letter, opts.Run)
		if draft && opts.HoldDraftLetter && !hasUnresolvedTemplateFields(text) {
			return nil, 0, errCoverLetterNeedsReview
		}
		coverLetter = text
	}
	subject, bodyText, bodyHTML, err := buildApplyEmailContent(vault, app, coverLetter)
	if err != nil {
		return nil, 0, err
	}
	runID := ""
	if opts.Run != nil {
		runID = opts.Run.ID
	}
	prepared, err := h.repo.PrepareEmailApply(ctx, EmailApplyPrepare{
		ApplicationID:         applicationID,
		ProfileID:             profileID,
		JobID:                 app.JobID,
		FromAddress:           vault.ApplyInboxAddress,
		ToAddress:             employer,
		Subject:               subject,
		BodyText:              bodyText,
		BodyHTML:              bodyHTML,
		AttachmentFilename:    attachment.Filename,
		AttachmentContentType: attachment.ContentType,
		AttachmentContent:     attachment.Content,
		JobTitle:              app.JobTitle,
		JobCompany:            app.JobCompany,
		RunID:                 runID,
	})
	if err != nil {
		return nil, 0, err
	}
	return h.finishPreparedEmailApply(ctx, app, prepared)
}

func (h *Handler) finishPreparedEmailApply(ctx context.Context, app *Application, prepared EmailApplyPrepareResult) (*Application, int, error) {
	switch prepared.Disposition {
	case EmailApplyOutOfCredits:
		return nil, prepared.Balance, errEmailApplyNoCredits
	case EmailApplyBusy:
		return nil, prepared.Balance, errEmailApplyPending
	case EmailApplyNeedsReview:
		operationID := ""
		if prepared.Operation != nil {
			operationID = prepared.Operation.ID
		}
		return nil, prepared.Balance, &emailApplyReviewRequiredError{OperationID: operationID}
	case EmailApplyCompleted, EmailApplyAlreadyApplied:
		return app, prepared.Balance, nil
	case EmailApplyReady, EmailApplyFinalize:
		if prepared.Operation == nil {
			return nil, prepared.Balance, fmt.Errorf("email apply operation unavailable")
		}
		if err := h.deliverEmailApplyOperation(ctx, *prepared.Operation, time.Now); err != nil {
			return nil, prepared.Balance, err
		}
		latest, err := h.repo.GetApplication(ctx, prepared.Operation.ApplicationID, prepared.Operation.ProfileID)
		if err != nil || latest == nil {
			return nil, prepared.Balance, fmt.Errorf("query failed")
		}
		return latest, prepared.Balance, nil
	default:
		return nil, prepared.Balance, fmt.Errorf("unknown email apply disposition")
	}
}

// resolveResumeAttachment renders the selected variant or résumé. With no
// selection it uses the owner's latest résumé; a failed render never substitutes
// an older original upload for the document the user chose.
func (h *Handler) resolveResumeAttachment(ctx context.Context, profileID string, app *Application) *mail.Attachment {
	if h.resumes == nil || app == nil {
		return nil
	}
	var filename, contentType string
	var data []byte
	var ok bool
	var err error
	switch {
	case app.ResumeVariantID != nil && *app.ResumeVariantID != "":
		filename, contentType, data, ok, err = h.resumes.ResumeDocumentForVariant(ctx, *app.ResumeVariantID, profileID, "docx")
	case app.ResumeID != nil && *app.ResumeID != "":
		filename, contentType, data, ok, err = h.resumeApplicationDocument(ctx, *app.ResumeID, profileID, "docx")
	default:
		if resumeID, found, lerr := h.resumes.LatestResumeIDForOwner(ctx, profileID); lerr == nil && found {
			filename, contentType, data, ok, err = h.resumeApplicationDocument(ctx, resumeID, profileID, "docx")
		} else if lerr != nil {
			err = lerr
		}
	}
	if err != nil {
		slog.WarnContext(ctx, "jobs: résumé attachment lookup failed", "profile", profileID, "application", app.ID, "error", err)
		return nil
	}
	if !ok || len(data) == 0 || isResumePlaceholder(filename) {
		return nil
	}
	if filename == "" {
		filename = "resume"
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	return &mail.Attachment{Filename: filename, ContentType: contentType, Content: data}
}

// resolveResumeAttachmentMeta checks existence, filename, and content type for
// the runner claim packet without rendering a DOCX or loading binary file bytes.
func (h *Handler) resolveResumeAttachmentMeta(ctx context.Context, profileID string, app *Application) (filename, contentType string, ok bool) {
	if h.resumes == nil || app == nil {
		return "", "", false
	}
	metaSource, hasMeta := h.resumes.(resumeDocumentMetaSource)
	if !hasMeta {
		att := h.resolveResumeAttachment(ctx, profileID, app)
		if att == nil {
			return "", "", false
		}
		return att.Filename, att.ContentType, true
	}
	var err error
	switch {
	case app.ResumeVariantID != nil && *app.ResumeVariantID != "":
		filename, contentType, ok, err = metaSource.ResumeDocumentMetaForVariant(ctx, *app.ResumeVariantID, profileID, "docx")
	case app.ResumeID != nil && *app.ResumeID != "":
		filename, contentType, ok, err = metaSource.ResumeDocumentMetaForOwner(ctx, *app.ResumeID, profileID, "docx")
	default:
		if resumeID, found, lerr := h.resumes.LatestResumeIDForOwner(ctx, profileID); lerr == nil && found {
			filename, contentType, ok, err = metaSource.ResumeDocumentMetaForOwner(ctx, resumeID, profileID, "docx")
		} else if lerr != nil {
			err = lerr
		}
	}
	if err != nil {
		slog.WarnContext(ctx, "jobs: résumé metadata lookup failed", "profile", profileID, "application", app.ID, "error", err)
		return "", "", false
	}
	if !ok || isResumePlaceholder(filename) {
		return "", "", false
	}
	if filename == "" {
		filename = "resume"
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	return filename, contentType, true
}

func (h *Handler) autoBuildMinimalKit(ctx context.Context, profileID, applicationID string) error {
	answers, err := h.repo.ListAnswers(ctx, profileID)
	if err != nil {
		return err
	}
	snapshot := make([]map[string]string, 0)
	for _, a := range answers {
		if a.IsDefault {
			snapshot = append(snapshot, map[string]string{"question": a.Question, "answer": a.Answer, "category": a.Category})
		}
	}
	snapshotJSON, err := json.Marshal(snapshot)
	if err != nil {
		return err
	}
	ok, err := h.repo.SetApplicationKit(ctx, applicationID, profileID, nil, snapshotJSON)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("could not build kit")
	}
	return nil
}

// emailApplySetupError names something the candidate must fix before an
// application can be emailed. Its message is ours and safe to show.
type emailApplySetupError struct{ message string }

func (e *emailApplySetupError) Error() string { return e.message }

func buildApplyEmailContent(vault *ApplicantProfile, app *Application, coverLetter string) (subject, text, htmlBody string, err error) {
	if hasUnresolvedTemplateFields(coverLetter) {
		return "", "", "", &emailApplySetupError{"linked cover letter has unfinished template fields; edit it before applying"}
	}
	name := "Applicant"
	if vault != nil && strings.TrimSpace(vault.FullName) != "" {
		name = strings.TrimSpace(vault.FullName)
	}
	subject = fmt.Sprintf("Application: %s — %s", app.JobTitle, name)
	var b strings.Builder
	b.WriteString(fmt.Sprintf("Hello,\n\nPlease find my application for %s at %s.\n\n", app.JobTitle, app.JobCompany))
	b.WriteString(fmt.Sprintf("Name: %s\n", name))
	if vault != nil {
		if vault.ApplyInboxAddress != "" {
			b.WriteString("Email: " + vault.ApplyInboxAddress + "\n")
		}
		if vault.Phone != "" {
			b.WriteString("Phone: " + vault.Phone + "\n")
		}
		if vault.LinkedInURL != "" {
			b.WriteString("LinkedIn: " + vault.LinkedInURL + "\n")
		}
		if vault.GitHubURL != "" {
			b.WriteString("GitHub: " + vault.GitHubURL + "\n")
		}
		if vault.PortfolioURL != "" {
			b.WriteString("Portfolio: " + vault.PortfolioURL + "\n")
		}
	}
	if cover := strings.TrimSpace(coverLetter); cover != "" {
		b.WriteString("\n--- Cover letter ---\n")
		b.WriteString(cover)
		b.WriteString("\n")
	}
	b.WriteString("\nThank you,\n" + name + "\n")
	text = b.String()
	htmlBody = jobmail.CandidateLetterHTML(text)
	return subject, text, htmlBody, nil
}
