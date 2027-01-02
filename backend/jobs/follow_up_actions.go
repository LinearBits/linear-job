package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	netmail "net/mail"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/pgtext"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type followUpActionBody struct {
	Action         string     `json:"action"`     // "done" | "snooze" | "log_outreach" | "send_email" | "polish_ai"
	TargetType     string     `json:"targetType"` // "application" | "contact"
	ApplicationID  string     `json:"applicationId"`
	ContactID      string     `json:"contactId"`
	SnoozeDays     int        `json:"snoozeDays"`
	DueAt          *time.Time `json:"dueAt"`
	FollowUpDays   int        `json:"followUpDays"`
	Channel        string     `json:"channel"`
	RecipientEmail string     `json:"recipientEmail"`
	Subject        string     `json:"subject"`
	Body           string     `json:"body"`
	Note           string     `json:"note"`
	JobTitle       string     `json:"jobTitle"`
	Company        string     `json:"company"`
}

func (h *Handler) handleFollowUpAction(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	h.executeFollowUpAction(w, r, p.ID, ApplicationChangeSourceWeb)
}

func (h *Handler) handleExtensionListFollowUps(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	if h.storesView().followUpQueueStore == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	items, err := h.buildFollowUpQueueForProfile(r.Context(), profileID, "")
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "follow-up queue query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"items": items, "count": len(items)})
}

func (h *Handler) handleExtensionFollowUpAction(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	h.executeFollowUpAction(w, r, profileID, ApplicationChangeSourceExtension)
}

func (h *Handler) executeFollowUpAction(w http.ResponseWriter, r *http.Request, profileID, source string) {
	ctx := r.Context()
	var body followUpActionBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	action := strings.ToLower(strings.TrimSpace(body.Action))
	appID := strings.TrimSpace(body.ApplicationID)
	contactID := strings.TrimSpace(body.ContactID)
	target, err := resolveFollowUpTarget(body.TargetType, appID, contactID)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	if appID != "" {
		if _, err := database.ParseUUID(appID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid applicationId")
			return
		}
	}
	if contactID != "" {
		if _, err := database.ParseUUID(contactID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid contactId")
			return
		}
	}

	now := time.Now().UTC()
	writer := applicationWriter{ProfileID: profileID, Source: source}
	switch action {
	case "polish_ai":
		subj := clampLen(strings.TrimSpace(pgtext.Text(body.Subject)), 200)
		draft := clampLen(strings.TrimSpace(pgtext.Text(body.Body)), 3000)
		if draft == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "body is required")
			return
		}
		slot, ok := h.takeUsage(w, r, profileID, usageFollowUps)
		if !ok {
			return
		}
		polishedSubj, polishedBody, usedAI := h.polishOutreachDraft(ctx, profileID,
			clampLen(strings.TrimSpace(body.JobTitle), maxTitleLen), clampLen(strings.TrimSpace(body.Company), maxShortFieldLen), subj, draft)
		if !usedAI {
			h.releaseUsage(ctx, profileID, slot)
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"ok":       true,
			"polished": usedAI,
			"subject":  polishedSubj,
			"body":     polishedBody,
		})
		return

	case "snooze":
		days := min(max(body.SnoozeDays, 0), 60)
		if days == 0 {
			days = 3
		}
		until := now.Add(time.Duration(days) * 24 * time.Hour)
		if target.application() && body.DueAt != nil && body.DueAt.After(now) {
			until = body.DueAt.AddDate(0, 0, days)
		}
		if maxUntil := now.AddDate(1, 0, 0); until.After(maxUntil) {
			until = maxUntil
		}
		app, err := h.snoozeQueuedFollowUp(ctx, writer, target, until, now)
		switch {
		case errors.Is(err, errFollowUpTargetMissing):
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		case errors.Is(err, errFollowUpApplicationMissing):
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", err.Error())
		case errors.Is(err, errFollowUpClosed):
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
		case err != nil && target.contact():
			writeFollowUpContactErr(w, r, err, "snooze failed")
		case err != nil:
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "snooze failed")
		case app != nil:
			h.attachApplicationFits(ctx, profileID, []*Application{app})
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "snoozedUntil": until, "application": app})
		default:
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "snoozedUntil": until})
		}

	case "done", "log_outreach":
		in := queuedFollowUpCompletion{note: body.Note, nextAt: followUpAfter(now, body.FollowUpDays, 0), dueAt: body.DueAt}
		if action == "log_outreach" {
			in.outreach, in.channel, in.dueAt = true, body.Channel, nil
			in.note = firstNonBlank(body.Note, body.Body, body.Subject)
		}
		_, err := h.completeQueuedFollowUp(ctx, writer, target, in, now)
		switch {
		case errors.Is(err, errFollowUpTargetMissing):
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		case err != nil && target.application():
			writeFollowUpApplicationErr(w, r, err)
		case err != nil && in.outreach:
			writeFollowUpContactErr(w, r, err, "outreach could not be recorded")
		case err != nil:
			writeFollowUpContactErr(w, r, err, "update failed")
		default:
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "nextFollowUpAt": in.nextAt})
		}

	case "send_email":
		h.sendFollowUpEmail(w, r, profileID, source, body, appID, contactID, target.application(), target.contact(), now)
		return

	default:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "action must be done, snooze, log_outreach, send_email, or polish_ai")
	}
}

const maxFollowUpEmailLen = 6000

// sendFollowUpEmail sends from the Apply Inbox with the same checks as compose.
func (h *Handler) sendFollowUpEmail(w http.ResponseWriter, r *http.Request, profileID, source string, body followUpActionBody, appID, contactID string, touchApp, touchContact bool, now time.Time) {
	ctx := r.Context()
	if h.mail == nil || !h.mail.Available() {
		writeMailNotConfigured(w, r)
		return
	}
	parsedTo, perr := netmail.ParseAddress(strings.TrimSpace(body.RecipientEmail))
	if perr != nil || parsedTo.Address == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "valid recipientEmail is required")
		return
	}
	toAddr := strings.ToLower(parsedTo.Address)
	if h.isApplyInboxAddress(toAddr) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "cannot send to an apply inbox address")
		return
	}
	subject := applymail.OneLineHeader(clampLen(strings.TrimSpace(pgtext.Text(body.Subject)), 200))
	text := strings.TrimSpace(pgtext.Text(body.Body))
	if subject == "" || text == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "subject and body are required")
		return
	}
	if applymail.HasUnresolvedTemplateFields(subject) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", applymail.UnfinishedTemplateMessage(subject))
		return
	}
	if applymail.HasUnresolvedTemplateFields(text) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", applymail.UnfinishedTemplateMessage(text))
		return
	}
	if tooLong(text, maxFollowUpEmailLen) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Keep the email to 6,000 characters or fewer.")
		return
	}
	if touchApp {
		app, err := h.repo.GetApplication(ctx, appID, profileID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if app == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
			return
		}
		if terminalApplicationStatus(app.Status) {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "reopen the application before sending a follow-up")
			return
		}
	}
	if touchContact {
		found, err := h.followUpContactExists(ctx, profileID, contactID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if !found {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "contact not found")
			return
		}
	}
	vault, err := h.ensureApplyInbox(ctx, profileID)
	if err != nil {
		writeApplyInboxErr(w, r, err, "apply inbox lookup failed")
		return
	}
	if !vault.ApplyInboxEnabled || strings.TrimSpace(vault.ApplyInboxAddress) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusPreconditionFailed, "", "enable your Apply Inbox in Jobs Settings before sending follow-up emails")
		return
	}
	accountEmail := ""
	if p, perr := h.profileByID(ctx, profileID); perr == nil && p != nil {
		accountEmail = p.Email
	}
	if !h.currentApplyInboxHealth(ctx, &vault, accountEmail).Active {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "apply inbox provider health is unavailable")
		return
	}
	if h.rejectSuppressedBounceRecipient(w, r, ctx, profileID, toAddr) {
		return
	}
	mailSlot, ok := h.allowOutboundMail(w, r, ctx, profileID)
	if !ok {
		return
	}
	result, err := h.mail.SendFrom(ctx, mail.SendParams{
		From:           applyFromHeader(&vault),
		To:             toAddr,
		Subject:        subject,
		HTML:           personalMailHTML(text),
		Text:           text,
		ReplyTo:        vault.ApplyInboxAddress,
		IdempotencyKey: outboundMailIdempotencyKey(profileID, firstNonBlank(appID, contactID, "followup"), toAddr, subject, text),
	})
	if err != nil {
		h.releaseOutboundMail(ctx, profileID, mailSlot)
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "send failed")
		return
	}
	providerID := ""
	if result != nil {
		providerID = result.ProviderID
	}
	// The mail is out: record it even when the member closed the tab.
	ctx = context.WithoutCancel(ctx)
	raw, _ := json.Marshal(map[string]any{"providerId": providerID, "to": toAddr, "origin": "follow_up_queue"})
	var appPtr *string
	if touchApp {
		appPtr = &appID
	}
	thread, msg, storeErr := h.repo.AppendEmailMessage(ctx, profileID, appPtr, nil, toAddr, subject, "outbound", providerID, vault.ApplyInboxAddress, []string{toAddr}, text, "", raw)
	if storeErr != nil {
		slog.WarnContext(r.Context(), "jobs: store follow-up email failed", "profile", profileID, "error", storeErr)
	}
	nextAt := followUpAfter(now, body.FollowUpDays, 7)
	if touchApp {
		if err := h.finishApplicationFollowUp(ctx, profileID, appID, nextAt, "Follow-up email sent to "+toAddr+": "+clampLen(subject, 120), true, nil); err != nil {
			slog.WarnContext(r.Context(), "jobs: follow-up email bookkeeping failed", "profile", profileID, "error", err)
		}
		h.PublishApplicationChange(ctx, profileID, appID, source)
	}
	if touchContact {
		if err := h.updateContactFollowUp(ctx, ContactTouchInput{
			ProfileID: profileID, ContactID: contactID, ApplicationID: appID,
			Channel: "email", Direction: "outbound", Summary: clampLen(subject+" — "+text, 500), FollowUpAt: nextAt,
		}, now); err != nil {
			slog.WarnContext(r.Context(), "jobs: sent email but could not update contact", "profile", profileID, "error", err)
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"sent":           true,
		"threadId":       thread.ID,
		"messageId":      msg.ID,
		"nextFollowUpAt": nextAt,
	})
}

// followUpAfter is now+days, at most 90 days ahead, or fallback days (0 = none)
// when none were asked for.
func followUpAfter(now time.Time, days, fallback int) *time.Time {
	if days <= 0 {
		days = fallback
	}
	if days <= 0 {
		return nil
	}
	days = min(days, 90)
	t := now.Add(time.Duration(days) * 24 * time.Hour)
	return &t
}

type applicationFollowUpWriter interface {
	FinishApplicationFollowUp(context.Context, string, string, *time.Time, string, bool, *time.Time) error
	SnoozeApplicationFollowUp(context.Context, string, string, time.Time) (*Application, error)
}

func (h *Handler) finishApplicationFollowUp(ctx context.Context, profileID, appID string, nextAt *time.Time, note string, outreach bool, dueAt *time.Time) error {
	store := h.storesView().applicationFollowUpWriter
	ok := store != nil
	if !ok {
		return errors.New("application follow-ups unavailable")
	}
	return store.FinishApplicationFollowUp(ctx, profileID, appID, nextAt, note, outreach, dueAt)
}

func writeFollowUpApplicationErr(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, errFollowUpApplicationMissing) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	}
	httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not update follow-up")
}

func writeFollowUpContactErr(w http.ResponseWriter, r *http.Request, err error, message string) {
	if errors.Is(err, errContactMissing) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "contact not found")
		return
	}
	httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, message)
}

type contactFollowUpWriter interface {
	UpdateContactFollowUp(context.Context, ContactTouchInput, time.Time) error
}

func (h *Handler) updateContactFollowUp(ctx context.Context, in ContactTouchInput, now time.Time) error {
	store := h.storesView().contactFollowUpWriter
	ok := store != nil
	if !ok {
		return errors.New("contact follow-ups are unavailable")
	}
	return store.UpdateContactFollowUp(ctx, in, now.Add(24*time.Hour))
}

func (h *Handler) polishOutreachDraft(ctx context.Context, profileID, jobTitle, company, subject, draft string) (string, string, bool) {
	p, err := h.profileByID(ctx, profileID)
	if err != nil || p == nil {
		return subject, draft, false
	}
	// The platform client is a paid feature; a personal key is always allowed.
	client, err := h.resolveAllowedAI(ctx, p)
	if err != nil || client == nil {
		return subject, draft, false
	}
	sysPrompt := "You are an expert technical career coach. Tighten and personalize the user's job-search outreach or follow-up message so it sounds natural, concise (under 110 words), confident, and human. Never invent fake credentials, metrics, or referrals. Return strict JSON: {\"subject\":\"...\",\"body\":\"...\"}."
	userPrompt := fmt.Sprintf("Role: %s\nCompany: %s\nCurrent Subject: %s\nDraft:\n%s",
		firstNonBlank(jobTitle, "Tech Role"), firstNonBlank(company, "Employer"), subject, draft)
	callCtx, cancel := context.WithTimeout(ctx, 18*time.Second)
	defer cancel()
	schema := map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"subject", "body"},
		"properties": map[string]any{
			"subject": map[string]any{"type": "string"},
			"body":    map[string]any{"type": "string"},
		},
	}
	start := time.Now()
	raw, err := client.CompleteJSON(callCtx, sysPrompt, userPrompt, "outreach_polish", schema, 420)
	h.noteAIUsage(ctx, profileID, client, start, err)
	if err != nil || len(raw) == 0 {
		return subject, draft, false
	}
	var parsed struct {
		Subject string `json:"subject"`
		Body    string `json:"body"`
	}
	if json.Unmarshal(raw, &parsed) != nil || strings.TrimSpace(parsed.Body) == "" {
		return subject, draft, false
	}
	outSubj := strings.TrimSpace(parsed.Subject)
	if outSubj == "" {
		outSubj = subject
	}
	return clampLen(outSubj, 200), clampLen(strings.TrimSpace(parsed.Body), 3000), true
}

// followUpContactExists reports whether the person is in this member's
// contacts, before mail goes out in their name.
func (h *Handler) followUpContactExists(ctx context.Context, profileID, contactID string) (bool, error) {
	store, ok := h.contactStore()
	if !ok {
		return false, errors.New("contacts are unavailable")
	}
	contact, err := store.GetContact(ctx, contactID, profileID)
	return contact != nil, err
}
