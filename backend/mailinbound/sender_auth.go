package mailinbound

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"

	"github.com/LinearBits/linear-job/internal/applymail"
)

// recordSenderVerdict stores whether the receiving server authenticated the
// sender of a stored inbound message (applymail.SenderVerified). A failed
// write fails the delivery so the provider retries: an unrecorded pass would
// read as unverified for good.
func (h *Handler) recordSenderVerdict(ctx context.Context, profileID string, msg applymail.EmailMessage, raw json.RawMessage) (bool, error) {
	if !applymail.SenderVerified(raw) {
		return false, nil
	}
	if msg.SenderVerified {
		return true, nil
	}
	if err := h.repo.MarkEmailMessageSenderVerified(ctx, msg.ID, profileID); err != nil {
		return false, err
	}
	return true, nil
}

var linkTokenRe = regexp.MustCompile(`(?i)\S*(?:://|www\.)\S*`)

// scrubLinks drops every link-like token, so text an unauthenticated sender
// wrote cannot put a link where the product presents its own findings.
func scrubLinks(text string) string {
	if !containsLink(text) {
		return text
	}
	return strings.Join(strings.Fields(linkTokenRe.ReplaceAllString(text, "")), " ")
}
