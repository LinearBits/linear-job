package mailinbound

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/LinearBits/linear-bits/shared/telemetry"

	"github.com/LinearBits/linear-job/internal/applymail"
)

// tooLargeReceivedStub is the stored stand-in for a mail too large to fetch,
// built from the webhook's own fields, made storable as sharedmail makes a
// fetched mail: a NUL, or a \u0000 or lone surrogate in jsonb, would fail the
// insert on every Svix retry.
func tooLargeReceivedStub(id, from, subject string, to []string, raw json.RawMessage) *sharedmail.ReceivedEmail {
	addresses := make([]string, len(to))
	for i, address := range to {
		addresses[i] = pgtext.Text(address)
	}
	stored, err := pgtext.JSONB(raw)
	if err != nil {
		stored = json.RawMessage(`{}`)
	}
	return &sharedmail.ReceivedEmail{
		ID: pgtext.Text(id), From: pgtext.Text(from), To: addresses, Subject: pgtext.Text(subject),
		Text:    "This email was too large to show here. Ask the sender for a shorter version, or check your personal inbox if forwarding is on.",
		RawJSON: stored,
	}
}

func outboundDeliveryEvent(eventType string) (status, defaultReason string) {
	switch eventType {
	case "email.bounced":
		return "bounced", "Recipient address bounced."
	case "email.complained":
		return "complained", "Recipient marked email as spam; future notifications suppressed."
	case "email.delivery_delayed":
		return "delayed", "Delivery temporarily delayed by recipient server."
	}
	return "", ""
}

func (h *Handler) commitAndOK(ctx context.Context, w http.ResponseWriter, r *http.Request, eventID, eventType string) {
	if _, err := h.recordWebhookEvent(ctx, eventID, eventType); err != nil {
		telemetry.Failure(ctx, "webhook.inbound_mail", err, "stage", "idempotency_commit", "eventType", eventType)
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "webhook processing failed")
		return
	}
	telemetry.Event(
		ctx, "webhook.inbound_mail",
		"outcome", "success",
		"eventType", eventType,
		"duplicate", false,
	)
	w.WriteHeader(http.StatusOK)
}

// forwardIfWanted settles the personal-email copy queued by enqueueEmailForward
// for the account email: released when the candidate forwards this category
// (everything, unless they narrowed it), dropped otherwise. Idempotent, so a
// redelivery may call it again.
func (h *Handler) inboundLocalParts(routeAddrs []string) []string {
	if h.mail == nil {
		return nil
	}
	var locals []string
	seen := make(map[string]bool)
	for _, domain := range h.mail.InboundMailDomains() {
		for _, local := range localPartsForDomain(routeAddrs, domain) {
			key := strings.ToLower(local)
			if seen[key] {
				continue
			}
			seen[key] = true
			locals = append(locals, local)
		}
	}
	return locals
}

func (h *Handler) forwardIfWanted(ctx context.Context, profile *applymail.InboxProfile, messageID int64, label, subject string) {
	if h.repo == nil || profile == nil {
		return
	}
	forward := !ownPersonalCopy(subject) && h.repo.ShouldForwardLabel(ctx, profile.ProfileID, label)
	if err := h.repo.SettleEmailForward(ctx, messageID, profile.ProfileID, forward); err != nil {
		slog.WarnContext(ctx, "mailinbound: forward settle failed", "message", messageID, "profile", profile.ProfileID, "error", err)
	}
}
