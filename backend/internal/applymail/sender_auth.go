package applymail

import (
	"encoding/json"

	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
)

// SenderVerified reports whether the receiving mail server authenticated an
// inbound message's sender through a passing DMARC verdict.
func SenderVerified(raw json.RawMessage) bool { return sharedmail.SenderVerified(raw) }
