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

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/jackc/pgx/v5/pgtype"
)

type followUpActionBody struct {
	Action         string `json:"action"`     // "done" | "snooze" | "log_outreach" | "send_email" | "polish_ai"
	TargetType     string `json:"targetType"` // "application" | "contact"
	ApplicationID  string `json:"applicationId"`
	ContactID      string `json:"contactId"`
	SnoozeDays     int    `json:"snoozeDays"`
	FollowUpDays   int    `json:"followUpDays"`
	Channel        string `json:"channel"`
	RecipientEmail string `json:"recipientEmail"`
	Subject        string `json:"subject"`
	Body           string `json:"body"`
	Note           string `json:"note"`
	JobTitle       string `json:"jobTitle"`
	Company        string `json:"company"`
}

func (h *Handler) handleFollowUpAction(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	h.executeFollowUpAction(w, r, p.ID)
}

func (h *Handler) handleExtensionListFollowUps(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	if _, ok := h.repo.(followUpQueueStore); !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	items, err := h.buildFollowUpQueueForProfile(r.Context(), profileID, "")
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "follow-up queue query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"items": items, "count": len(items)})
}

func (h *Handler) handleExtensionFollowUpAction(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	h.executeFollowUpAction(w, r, profileID)
}

func (h *Handler) executeFollowUpAction(w http.ResponseWriter, r *http.Request, profileID string) {
	ctx := r.Context()
	var body followUpActionBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	action := strings.ToLower(strings.TrimSpace(body.Action))
	targetType := strings.ToLower(strings.TrimSpace(body.TargetType))
	if targetType == "" {
		if strings.TrimSpace(body.ApplicationID) != "" {
			targetType = "application"
		} else if strings.TrimSpace(body.ContactID) != "" {
			targetType = "contact"
		}
	}
	appID := strings.TrimSpace(body.ApplicationID)
	contactID := strings.TrimSpace(body.ContactID)
	if appID != "" {
		if _, err := database.ParseUUID(appID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid applicationId")
			return
		}
	}
	if contactID != "" {
		if _, err := database.ParseUUID(contactID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid contactId")
			return
		}
	}

	now := time.Now().UTC()
	// A queue item names one target; the other id only links the touch to it.
	touchApp := appID != "" && targetType != "contact"
	touchContact := contactID != "" && targetType != "application"

	switch action {
	case "polish_ai":
		subj := clampLen(strings.TrimSpace(pgtext.Text(body.Subject)), 200)
		draft := clampLen(strings.TrimSpace(pgtext.Text(body.Body)), 3000)
		if draft == "" {
			httputil.WriteErr(w, http.StatusBadRequest, "body is required")
			return
		}
		if _, ok := h.takeUsage(w, r, profileID, usageFollowUps); !ok {
			return
		}
		polishedSubj, polishedBody, usedAI := h.polishOutreachDraft(ctx, profileID, body.JobTitle, body.Company, subj, draft)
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
		if touchApp {
			updated, err := h.repo.UpdateApplication(ctx, appID, profileID, ApplicationUpdate{
				SetSnoozedUntil: true,
				SnoozedUntil:    &until,
			})
			if err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "snooze failed")
				return
			}
			if updated == nil {
				httputil.WriteErr(w, http.StatusNotFound, "application not found")
				return
			}
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "snoozedUntil": until, "application": updated})
			return
		}
		if touchContact {
			if repo, ok := h.repo.(*Repository); ok && repo.db != nil {
				if err := repo.saveContactLeadFields(ctx, contactID, profileID, "", true, &until, false, nil); err != nil {
					writeFollowUpContactErr(w, err, "snooze failed")
					return
				}
				if err := h.clearPastContactTouchFollowUps(ctx, profileID, contactID, until); err != nil {
					httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "snooze failed")
					return
				}
				httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "snoozedUntil": until})
				return
			}
		}
		httputil.WriteErr(w, http.StatusBadRequest, "applicationId or contactId required")
		return

	case "done":
		if !touchApp && !touchContact {
			httputil.WriteErr(w, http.StatusBadRequest, "applicationId or contactId required")
			return
		}
		nextAt := followUpAfter(now, body.FollowUpDays, 0)
		if touchApp {
			updated, err := h.repo.UpdateApplication(ctx, appID, profileID, clearFollowUpUpdate(nextAt))
			if err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
				return
			}
			if updated == nil {
				httputil.WriteErr(w, http.StatusNotFound, "application not found")
				return
			}
			note := clampLen(strings.TrimSpace(pgtext.Text(body.Note)), 240)
			if note == "" {
				note = "Marked follow-up complete"
			}
			// Done closes the reminder; nothing was sent, so it is a note, not
			// outreach, and the no-response clock keeps running.
			if err := h.completeOpenApplicationReminders(ctx, profileID, appID); err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
				return
			}
			h.recordApplicationStageEvent(ctx, appID, profileID, "note", "", "", note)
		}
		if touchContact {
			if repo, ok := h.repo.(*Repository); ok && repo.db != nil {
				if err := repo.saveContactLeadFields(ctx, contactID, profileID, "", true, nextAt, false, nil); err != nil {
					writeFollowUpContactErr(w, err, "update failed")
					return
				}
				if err := h.clearPastContactTouchFollowUps(ctx, profileID, contactID, now.Add(24*time.Hour)); err != nil {
					httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
					return
				}
			}
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "nextFollowUpAt": nextAt})
		return

	case "log_outreach":
		if !touchApp && !touchContact {
			httputil.WriteErr(w, http.StatusBadRequest, "applicationId or contactId required")
			return
		}
		ch := strings.ToLower(strings.TrimSpace(body.Channel))
		if !touchChannels[ch] {
			ch = "email"
		}
		summary := clampLen(strings.TrimSpace(pgtext.Text(firstNonBlank(body.Note, body.Body, body.Subject))), 1000)
		if summary == "" {
			summary = "Sent follow-up outreach"
		}
		nextAt := followUpAfter(now, body.FollowUpDays, 0)
		if touchApp {
			updated, err := h.repo.UpdateApplication(ctx, appID, profileID, clearFollowUpUpdate(nextAt))
			if err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
				return
			}
			if updated == nil {
				httputil.WriteErr(w, http.StatusNotFound, "application not found")
				return
			}
			if err := h.recordFollowUpOnApplication(ctx, profileID, appID, fmt.Sprintf("Outreach (%s): %s", ch, clampLen(summary, 200))); err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
				return
			}
		}
		if touchContact {
			h.recordContactOutreach(ctx, profileID, contactID, appID, ch, summary, nextAt)
			if err := h.clearPastContactTouchFollowUps(ctx, profileID, contactID, now); err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
				return
			}
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "nextFollowUpAt": nextAt})
		return

	case "send_email":
		h.sendFollowUpEmail(w, r, profileID, body, appID, contactID, touchApp, touchContact, now)
		return

	default:
		httputil.WriteErr(w, http.StatusBadRequest, "action must be done, snooze, log_outreach, send_email, or polish_ai")
	}
}

// sendFollowUpEmail sends from the Apply Inbox with the same checks as compose.
func (h *Handler) sendFollowUpEmail(w http.ResponseWriter, r *http.Request, profileID string, body followUpActionBody, appID, contactID string, touchApp, touchContact bool, now time.Time) {
	ctx := r.Context()
	if h.mail == nil || !h.mail.Available() {
		writeMailNotConfigured(w)
		return
	}
	parsedTo, perr := netmail.ParseAddress(strings.TrimSpace(body.RecipientEmail))
	if perr != nil || parsedTo.Address == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "valid recipientEmail is required")
		return
	}
	toAddr := strings.ToLower(parsedTo.Address)
	if h.isApplyInboxAddress(toAddr) {
		httputil.WriteErr(w, http.StatusBadRequest, "cannot send to an apply inbox address")
		return
	}
	subject := applymail.OneLineHeader(clampLen(strings.TrimSpace(pgtext.Text(body.Subject)), 200))
	text := clampLen(strings.TrimSpace(pgtext.Text(body.Body)), 6000)
	if subject == "" || text == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "subject and body are required")
		return
	}
	if touchApp {
		app, err := h.repo.GetApplication(ctx, appID, profileID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		if app == nil {
			httputil.WriteErr(w, http.StatusNotFound, "application not found")
			return
		}
	}
	vault, err := h.ensureApplyInbox(ctx, profileID)
	if err != nil || !vault.ApplyInboxEnabled || strings.TrimSpace(vault.ApplyInboxAddress) == "" {
		httputil.WriteErr(w, http.StatusPreconditionFailed, "enable your Apply Inbox in Jobs Settings before sending follow-up emails")
		return
	}
	accountEmail := ""
	if p, perr := h.profileByID(ctx, profileID); perr == nil && p != nil {
		accountEmail = p.Email
	}
	if !h.currentApplyInboxHealth(ctx, &vault, accountEmail).Active {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "apply inbox provider health is unavailable")
		return
	}
	mailSlot, ok := h.allowOutboundMail(w, ctx, profileID)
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
		httputil.LogAndWriteErr(w, err, http.StatusBadGateway, "send failed")
		return
	}
	providerID := ""
	if result != nil {
		providerID = result.ProviderID
	}
	raw, _ := json.Marshal(map[string]any{"providerId": providerID, "to": toAddr, "origin": "follow_up_queue"})
	var appPtr *string
	if touchApp {
		appPtr = &appID
	}
	thread, msg, storeErr := h.repo.AppendEmailMessage(ctx, profileID, appPtr, nil, toAddr, subject, "outbound", providerID, vault.ApplyInboxAddress, []string{toAddr}, text, "", raw)
	if storeErr != nil {
		slog.Warn("jobs: store follow-up email failed", "profile", profileID, "error", storeErr)
	}
	nextAt := followUpAfter(now, body.FollowUpDays, 7)
	if touchApp {
		if _, err := h.repo.UpdateApplication(ctx, appID, profileID, clearFollowUpUpdate(nextAt)); err != nil {
			slog.Warn("jobs: follow-up email reschedule failed", "profile", profileID, "error", err)
		}
		// The mail is already sent, so a bookkeeping failure is logged rather
		// than reported as a failed send.
		if err := h.recordFollowUpOnApplication(ctx, profileID, appID, "Follow-up email sent to "+toAddr+": "+clampLen(subject, 120)); err != nil {
			slog.Warn("jobs: follow-up email bookkeeping failed", "profile", profileID, "error", err)
		}
	}
	if touchContact {
		h.recordContactOutreach(ctx, profileID, contactID, appID, "email", clampLen(subject+" — "+text, 500), nextAt)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"sent":           true,
		"threadId":       thread.ID,
		"messageId":      msg.ID,
		"nextFollowUpAt": nextAt,
	})
}

// followUpAfter is now+days when 1..90 days are asked for, else fallback days (0 = none).
func followUpAfter(now time.Time, days, fallback int) *time.Time {
	if days <= 0 {
		days = fallback
	}
	if days <= 0 || days > 90 {
		return nil
	}
	t := now.Add(time.Duration(days) * 24 * time.Hour)
	return &t
}

func clearFollowUpUpdate(nextAt *time.Time) ApplicationUpdate {
	return ApplicationUpdate{SetNextFollowUpAt: true, NextFollowUpAt: nextAt, SetSnoozedUntil: true}
}

// recordFollowUpOnApplication logs outreach the candidate actually sent:
// it closes due reminders and restarts the no-response clock.
func (h *Handler) recordFollowUpOnApplication(ctx context.Context, profileID, appID, note string) error {
	if err := h.completeOpenApplicationReminders(ctx, profileID, appID); err != nil {
		return err
	}
	h.recordApplicationStageEvent(ctx, appID, profileID, "outreach", "", "", note)
	return h.bumpApplicationPipelineActivity(ctx, profileID, appID)
}

func writeFollowUpContactErr(w http.ResponseWriter, err error, message string) {
	if errors.Is(err, errContactMissing) {
		httputil.WriteErr(w, http.StatusNotFound, "contact not found")
		return
	}
	httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, message)
}

// recordContactOutreach logs an outbound touch and moves a new or cold lead to reached_out.
func (h *Handler) recordContactOutreach(ctx context.Context, profileID, contactID, appID, channel, summary string, nextAt *time.Time) {
	if cStore, ok := h.contactStore(); ok {
		if _, err := cStore.CreateContactTouch(ctx, ContactTouchInput{
			ProfileID:     profileID,
			ContactID:     contactID,
			ApplicationID: appID,
			Channel:       channel,
			Direction:     "outbound",
			Summary:       summary,
			FollowUpAt:    nextAt,
		}); err != nil {
			slog.Warn("jobs: record contact touch failed", "profile", profileID, "error", err)
		}
	}
	if repo, ok := h.repo.(*Repository); ok && repo.db != nil {
		if err := repo.markContactReachedOut(ctx, contactID, profileID, true, nextAt); err != nil {
			slog.Warn("jobs: contact lead status update failed", "profile", profileID, "error", err)
		}
	}
}

func (h *Handler) completeOpenApplicationReminders(ctx context.Context, profileID, applicationID string) error {
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		return nil
	}
	pid, err1 := database.ParseUUID(profileID)
	aid, err2 := database.ParseUUID(applicationID)
	if err1 != nil || err2 != nil {
		return errors.Join(err1, err2)
	}
	_, err := repo.db.Pool().Exec(ctx, `
update linear_job.jobtrace_application_events
   set completed_at = now()
 where profile_id = $1 and application_id = $2
   and kind = 'reminder' and completed_at is null and due_at <= now() + interval '24 hours'`, pid, aid)
	return err
}

func (h *Handler) bumpApplicationPipelineActivity(ctx context.Context, profileID, applicationID string) error {
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		return nil
	}
	pid, err1 := database.ParseUUID(profileID)
	aid, err2 := database.ParseUUID(applicationID)
	if err1 != nil || err2 != nil {
		return errors.Join(err1, err2)
	}
	_, err := repo.db.Pool().Exec(ctx, `
update linear_job.jobtrace_applications
   set pipeline_activity_at = now(), updated_at = now()
 where id = $1 and profile_id = $2`, aid, pid)
	return err
}

func (h *Handler) clearPastContactTouchFollowUps(ctx context.Context, profileID, contactID string, cutoff time.Time) error {
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		return nil
	}
	pid, err1 := database.ParseUUID(profileID)
	cid, err2 := database.ParseUUID(contactID)
	if err1 != nil || err2 != nil {
		return errors.Join(err1, err2)
	}
	_, err := repo.db.Pool().Exec(ctx, `
update linear_job.jobtrace_contact_touches
   set follow_up_at = null
 where profile_id = $1 and contact_id = $2
   and follow_up_at is not null and follow_up_at <= $3`, pid, cid, pgtype.Timestamptz{Time: cutoff, Valid: true})
	return err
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
