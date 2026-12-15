package applymail

import (
	"encoding/json"
	"strings"
)

// SenderVerified reports whether the receiving mail server authenticated an
// inbound message's sender, from the top-level "authentication" object of
// Resend's Receiving API response (GET /emails/receiving/{id}), the RawJSON a
// fetched mail is stored with.
//
// Resend computes {spf, dkim, dmarc} on its own receiving server, so the
// sender cannot forge them. DKIM "pass" means a valid signature from the From
// domain (a signature from any other domain reads "gray"), and DMARC "pass"
// means SPF or DKIM passed aligned with it; SPF alone checks only the envelope
// sender, so it does not count. Resend exposes no Authentication-Results or
// ARC headers, and header values are never read: whoever sends a mail writes
// its headers. A missing or null object (older mail, or a too-large mail
// stored from the webhook's metadata) is unverified.
func SenderVerified(raw json.RawMessage) bool {
	if len(raw) == 0 {
		return false
	}
	var payload struct {
		Authentication *struct {
			DKIM  json.RawMessage `json:"dkim"`
			DMARC json.RawMessage `json:"dmarc"`
		} `json:"authentication"`
	}
	if json.Unmarshal(raw, &payload) != nil || payload.Authentication == nil {
		return false
	}
	return authPassed(payload.Authentication.DKIM) || authPassed(payload.Authentication.DMARC)
}

func authPassed(raw json.RawMessage) bool {
	var verdict string
	if json.Unmarshal(raw, &verdict) != nil {
		return false
	}
	return strings.EqualFold(strings.TrimSpace(verdict), "pass")
}
