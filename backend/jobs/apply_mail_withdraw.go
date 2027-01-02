package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const maxWithdrawalMessageLen = 5000

// withdrawalContactStore is optional so handler fakes need not implement it.
type withdrawalContactStore interface {
	WithdrawalContacts(ctx context.Context, profileID, applicationID string) ([]withdrawalContact, error)
}

type activeEmailApplyOpStore interface {
	HasDeliveringEmailApply(ctx context.Context, profileID, applicationID string) (bool, error)
}

// withdrawalTarget is where a withdrawal goes: an address, and the thread to
// reply on when the address came from the application's mail.
type withdrawalTarget struct {
	address, threadID string
}

// withdrawalRecipient picks the employer address on record for an
// application: the first contact with a usable, non-no-reply address outside
// the apply domain that is not the candidate's own, else the job's apply email.
func (h *Handler) withdrawalRecipient(ctx context.Context, profileID, accountEmail string, app *Application) (withdrawalTarget, error) {
	own := strings.ToLower(strings.TrimSpace(accountEmail))
	usable := func(candidates ...string) string {
		for _, c := range candidates {
			if addr := h.replyRecipient(c); addr != "" && !IsNoReplyAddress(addr) && addr != own {
				return addr
			}
		}
		return ""
	}
	if store := h.storesView().withdrawalContactStore; store != nil {
		contacts, err := store.WithdrawalContacts(ctx, profileID, app.ID)
		if err != nil {
			return withdrawalTarget{}, err
		}
		for _, c := range contacts {
			var candidates []string
			var one string
			var many []string
			if json.Unmarshal(c.ReplyTo, &one) == nil && strings.TrimSpace(one) != "" {
				candidates = append(candidates, one)
			} else if json.Unmarshal(c.ReplyTo, &many) == nil {
				candidates = append(candidates, many...)
			}
			if addr := usable(append(candidates, c.Address)...); addr != "" {
				return withdrawalTarget{address: addr, threadID: c.ThreadID}, nil
			}
		}
	}
	if app.JobID != "" {
		stored, _, err := h.repo.GetJobApplyEmail(ctx, app.JobID)
		if err != nil {
			return withdrawalTarget{}, err
		}
		if addr := usable(stored); addr != "" {
			return withdrawalTarget{address: addr}, nil
		}
	}
	return withdrawalTarget{}, nil
}

func withdrawalLetter(app *Application, name string) string {
	role := "this role"
	if title := strings.TrimSpace(app.JobTitle); title != "" {
		role = "the " + title + " role"
	}
	if company := strings.TrimSpace(app.JobCompany); company != "" {
		role += " at " + company
	}
	letter := "Hello,\n\nThank you for considering me for " + role + ". I would like to withdraw my application, as I am no longer pursuing this opportunity.\n\nI appreciate your time and wish you the best with your search.\n\nBest regards,"
	if name = strings.TrimSpace(name); name != "" {
		letter += "\n" + name
	}
	return letter
}

func withdrawalSubject(app *Application) string {
	subject := "Withdrawing my application"
	if title := applymail.OneLineHeader(app.JobTitle); title != "" {
		subject += ": " + title
	}
	return clampLen(subject, 200)
}

// handleWithdrawApplicationByEmail sends a withdrawal from the apply inbox to
// the employer address on record and moves the application to withdrawn.
// The web client holds the request in its mail outbox for the undo window;
// once it arrives the mail goes out. 409 no_employer_address when there is no
// one to write to. A GET, or a POST with ?dryRun=1, sends nothing and answers
// {from, to, subject, body, threadId} so the recipient can be shown first.
func (h *Handler) handleWithdrawApplicationByEmail(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	dryRun := r.Method == http.MethodGet || r.URL.Query().Get("dryRun") == "1"
	if !dryRun && h.impersonating(ctx) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "withdrawing is not available while impersonating a member")
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	var body struct {
		Message string `json:"message"`
	}
	if r.Method != http.MethodGet && !decodeOptionalJSONBody(w, r, &body) {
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
	switch app.Status {
	case "saved":
		writeWithdrawConflict(w, "not_submitted", "This application has not been submitted yet.")
		return
	case "withdrawn":
		writeWithdrawConflict(w, "already_withdrawn", "This application is already withdrawn.")
		return
	case "tentative":
		writeWithdrawConflict(w, "tentative", "Review the forwarded application before changing its stage.")
		return
	}
	if activeStore := h.storesView().activeEmailApplyOpStore; activeStore != nil {
		delivering, derr := activeStore.HasDeliveringEmailApply(ctx, p.ID, app.ID)
		if derr != nil {
			httputil.LogAndWriteErrForRequest(w, r, derr, http.StatusInternalServerError, "query failed")
			return
		}
		if delivering {
			writeWithdrawConflict(w, "email_apply_delivering", "The application email is currently being delivered; try again once delivery finishes.")
			return
		}
	}
	if h.mail == nil || !h.mail.Available() {
		writeMailNotConfigured(w, r)
		return
	}
	vault, err := h.careerInboxForSend(ctx, p.ID)
	if err != nil {
		writeApplyInboxErr(w, r, err, "query failed")
		return
	}
	if vault == nil || !vault.ApplyInboxEnabled || vault.ApplyInboxAddress == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "enable your apply inbox before sending")
		return
	}
	text := strings.TrimSpace(body.Message)
	if text == "" {
		text = withdrawalLetter(app, vault.FullName)
	}
	if len(text) > maxWithdrawalMessageLen {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "message is too long")
		return
	}
	if hasUnresolvedTemplateFields(text) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "fill in the placeholders before sending")
		return
	}
	target, err := h.withdrawalRecipient(ctx, p.ID, p.Email, app)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if target.address == "" {
		writeWithdrawConflict(w, "no_employer_address", "There is no employer email address on record for this application.")
		return
	}
	var thread *EmailThread
	if target.threadID != "" {
		if thread, err = h.repo.GetEmailThread(ctx, target.threadID, p.ID); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
	}
	subject, threadID := withdrawalSubject(app), ""
	if thread != nil {
		subject, threadID = replySubject(thread.Subject), thread.ID
	}
	if dryRun {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"from": vault.ApplyInboxAddress, "to": target.address, "subject": subject, "body": text, "threadId": threadID})
		return
	}
	if !h.currentApplyInboxHealth(ctx, vault, p.Email).Active {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "apply inbox provider health is unavailable")
		return
	}
	if h.rejectSuppressedBounceRecipient(w, r, ctx, p.ID, target.address) {
		return
	}
	mailSlot, ok := h.allowOutboundMail(w, r, ctx, p.ID)
	if !ok {
		return
	}
	params := mail.SendParams{
		From: applyFromHeader(vault), To: target.address, Subject: subject,
		HTML: personalMailHTML(text), Text: text, ReplyTo: vault.ApplyInboxAddress,
	}
	scope := "withdraw|" + app.ID
	if thread != nil {
		if store := h.storesView().mailReplyIDStore; store != nil {
			if ids, ierr := store.EmailThreadReplyIDs(ctx, p.ID, thread.ID); ierr == nil && len(ids) > 0 {
				params.InReplyTo, params.References = ids[len(ids)-1], ids
			}
		}
		scope += "|" + thread.ID + "|" + params.InReplyTo
	}
	params.IdempotencyKey = outboundMailIdempotencyKey(p.ID, scope, target.address, params.Subject, text)
	result, err := h.mail.SendFrom(ctx, params)
	if err != nil {
		h.releaseOutboundMail(ctx, p.ID, mailSlot)
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "send failed")
		return
	}
	// The mail is out: nothing below may fail the request and invite a resend.
	ctx = context.WithoutCancel(ctx)
	providerID := ""
	if result != nil {
		providerID = result.ProviderID
	}
	raw, _ := json.Marshal(map[string]any{"providerId": providerID, "to": target.address})
	var msg EmailMessage
	if thread != nil {
		msg, err = h.repo.AppendEmailMessageToThread(ctx, thread.ID, p.ID, params.Subject, "outbound", providerID, vault.ApplyInboxAddress, []string{target.address}, text, "", raw)
	} else {
		appID, jobID := app.ID, optionalID(&app.JobID)
		_, msg, err = h.repo.AppendEmailMessage(ctx, p.ID, &appID, jobID, target.address, params.Subject, "outbound", providerID, vault.ApplyInboxAddress, []string{target.address}, text, "", raw)
	}
	if err != nil {
		slog.WarnContext(r.Context(), "jobs: store withdrawal mail failed", "application", app.ID, "error", err)
	}
	var warnings []string
	if err := h.cancelRunsForWithdrawal(ctx, p.ID, app.ID); err != nil {
		warnings = append(warnings, "Open AI Apply run could not be canceled automatically; check AI Apply status.")
	}
	withdrawn := "withdrawn"
	updated, err := h.repo.UpdateApplication(ctx, app.ID, p.ID, ApplicationUpdate{Status: &withdrawn})
	if err != nil || updated == nil {
		slog.WarnContext(r.Context(), "jobs: application not marked withdrawn after the withdrawal mail", "application", app.ID, "error", err)
		warnings = append(warnings, "Withdrawal email was sent, but the application status could not be updated automatically.")
		updated = app
	} else {
		if from := lockedPreviousStatus(updated, app.Status); from != updated.Status {
			h.recordApplicationStageEvent(ctx, updated.ID, p.ID, "stage_change", from, updated.Status, "Withdrawn by email to "+target.address)
		}
		h.publishApplication(p.ID, updated, ApplicationChangeSourceWeb)
	}
	h.attachApplicationFits(ctx, p.ID, []*Application{updated})
	resp := map[string]any{"application": updated, "message": msg, "to": target.address}
	if len(warnings) > 0 {
		resp["warnings"] = warnings
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
}

func writeWithdrawConflict(w http.ResponseWriter, code, message string) {
	httputil.WriteProblem(w, nil, httputil.NewProblem(nil, http.StatusConflict, code, message))
}

// cancelRunsForWithdrawal stops an AI Apply run still open on a withdrawn
// application, so it is not submitted after the employer was told.
func (h *Handler) cancelRunsForWithdrawal(ctx context.Context, profileID, applicationID string) error {
	store := h.storesView().aiApplyStore
	if store == nil {
		return nil
	}
	run, err := store.GetOpenAIApplyRunForApplication(ctx, profileID, applicationID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: lookup open AI Apply run for withdrawal failed", "application", applicationID, "error", err)
		return err
	}
	if run == nil {
		return nil
	}
	if run.Channel == "email" {
		if emails := h.storesView().aiApplyEmailCancelStore; emails != nil {
			if _, err := emails.CancelEmailAIApplyRun(ctx, profileID, run.ID, "application withdrawn"); err != nil {
				slog.WarnContext(ctx, "jobs: email AI Apply run left open on a withdrawn application", "run", run.ID, "error", err)
				return err
			}
			return nil
		}
	}
	if _, err := store.FinishAIApplyRun(ctx, profileID, run.ID, aiRunCanceled, "application withdrawn", "", false,
		[]string{aiRunQueued, aiRunRunning, aiRunNeedsUser}, ""); err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply run left open on a withdrawn application", "run", run.ID, "error", err)
		return err
	}
	return nil
}
