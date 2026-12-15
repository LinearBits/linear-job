package mailinbound

import (
	"context"
	"net/http"

	"github.com/LinearBits/linear-job/internal/applymail"
	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
)

// holdInbound keeps mail to a suspended account's inbox stored but
// undelivered: not labeled, announced, forwarded to the personal email or
// acted on. The account finds it unread in its inbox if the suspension is
// lifted. Idempotent per provider id, like deliverInbound.
func (h *Handler) holdInbound(ctx context.Context, profile *applymail.InboxProfile, received *sharedmail.ReceivedEmail, providerID, _ string) (int, string, error) {
	msg, err := h.repo.GetEmailMessageByProviderID(ctx, profile.ProfileID, providerID)
	if err != nil {
		return http.StatusInternalServerError, "message lookup failed", err
	}
	if msg == nil {
		stored, serr := h.storeHeld(ctx, profile.ProfileID, received, providerID)
		if serr != nil {
			return http.StatusInternalServerError, "store failed", serr
		}
		msg = &stored
	}
	if _, err := h.recordSenderVerdict(ctx, profile.ProfileID, *msg, received.RawJSON); err != nil {
		return http.StatusInternalServerError, "sender verdict failed", err
	}
	if err := h.repo.SettleEmailForward(ctx, msg.ID, profile.ProfileID, false); err != nil {
		return http.StatusInternalServerError, "forward hold failed", err
	}
	return 0, "", nil
}

// storeHeld files a held mail on the thread it quotes or continues, never on
// an application: nothing about it is trusted until the account is back.
func (h *Handler) storeHeld(ctx context.Context, profileID string, received *sharedmail.ReceivedEmail, providerID string) (applymail.EmailMessage, error) {
	fromAddr := normalizeAddress(received.From)
	subject := applymail.OneLineHeader(received.Subject)
	bodyText := received.Text
	if bodyText == "" {
		bodyText = stripTags(mailTextBlockBreakRe.ReplaceAllString(received.HTML, "\n"))
	}
	thread, err := h.repo.FindEmailThreadByMessageIDs(ctx, profileID, referencedMessageIDs(received.RawJSON))
	if err != nil {
		return applymail.EmailMessage{}, err
	}
	if thread == nil {
		if thread, err = h.repo.FindEmailThreadBySubject(ctx, profileID, fromAddr, subject); err != nil {
			return applymail.EmailMessage{}, err
		}
	}
	if thread != nil {
		return h.repo.AppendEmailMessageToThread(ctx, thread.ID, profileID, subject, "inbound", providerID, fromAddr, received.To, bodyText, received.HTML, received.RawJSON)
	}
	_, msg, err := h.repo.AppendEmailMessage(ctx, profileID, nil, nil, fromAddr, subject, "inbound", providerID, fromAddr, received.To, bodyText, received.HTML, received.RawJSON)
	return msg, err
}
