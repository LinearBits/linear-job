package applymail

import (
	"encoding/json"
	"testing"
)

func TestSenderVerifiedReadsOnlyTheProvidersAuthenticationVerdict(t *testing.T) {
	for _, tc := range []struct {
		name string
		raw  string
		want bool
	}{
		{"dkim pass without aligned dmarc", `{"authentication":{"spf":"pass","dkim":"pass","dmarc":"gray"}}`, false},
		{"dkim pass with dmarc fail", `{"authentication":{"spf":"pass","dkim":"pass","dmarc":"fail"}}`, false},
		{"dmarc pass without dkim", `{"authentication":{"spf":"pass","dkim":"gray","dmarc":"pass"}}`, true},
		{"dmarc pass with case and spaces", `{"authentication":{"dmarc":" PASS "}}`, true},
		{"spf alone checks only the envelope", `{"authentication":{"spf":"pass","dkim":"gray","dmarc":"gray"}}`, false},
		{"failures", `{"authentication":{"spf":"fail","dkim":"fail","dmarc":"fail"}}`, false},
		{"provider could not evaluate", `{"authentication":{"dkim":"processing_failed","dmarc":"unknown"}}`, false},
		{"null for older mail", `{"authentication":null,"subject":"hi"}`, false},
		{"missing", `{"subject":"hi"}`, false},
		{"not a string", `{"authentication":{"dkim":true,"dmarc":{"result":"pass"}}}`, false},
		{"sender-written header claims pass", `{"headers":{"authentication-results":"mx; dkim=pass; dmarc=pass"},"authentication":{"dkim":"gray","dmarc":"gray"}}`, false},
		{"nested object is not the verdict", `{"headers":{"authentication":{"dkim":"pass"}}}`, false},
		{"empty", ``, false},
		{"garbage", `not json`, false},
	} {
		if got := SenderVerified(json.RawMessage(tc.raw)); got != tc.want {
			t.Errorf("%s: SenderVerified(%s) = %v, want %v", tc.name, tc.raw, got, tc.want)
		}
	}
}
