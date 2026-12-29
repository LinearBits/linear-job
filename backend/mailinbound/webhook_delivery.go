package mailinbound

import (
	"context"
	"log/slog"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/telemetry"
	"github.com/LinearBits/linear-job/internal/applymail"
)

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

func (h *Handler) commitAndOK(ctx context.Context, w http.ResponseWriter, eventID, eventType string) {
	if _, err := h.recordWebhookEvent(ctx, eventID, eventType); err != nil {
		telemetry.Failure(ctx, "webhook.inbound_mail", err, "stage", "idempotency_commit", "eventType", eventType)
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "webhook processing failed")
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
func (h *Handler) forwardIfWanted(ctx context.Context, profile *applymail.InboxProfile, messageID int64, label, subject string) {
	if h.repo == nil || profile == nil {
		return
	}
	forward := !ownPersonalCopy(subject) && h.repo.ShouldForwardLabel(ctx, profile.ProfileID, label)
	if err := h.repo.SettleEmailForward(ctx, messageID, profile.ProfileID, forward); err != nil {
		slog.WarnContext(ctx, "mailinbound: forward settle failed", "message", messageID, "profile", profile.ProfileID, "error", err)
	}
}
