package jobs

import (
	"net/mail"
	"net/url"
	"strings"
)

// ExtractMailto returns the email address from a mailto: apply URL, or "".
func ExtractMailto(applyURL string) string {
	raw := strings.TrimSpace(applyURL)
	if raw == "" {
		return ""
	}
	lower := strings.ToLower(raw)
	if !strings.HasPrefix(lower, "mailto:") {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	addr := strings.TrimSpace(u.Opaque)
	if addr == "" {
		addr = strings.TrimPrefix(u.Path, "/")
	}
	if i := strings.IndexAny(addr, "?&"); i >= 0 {
		addr = addr[:i]
	}
	// RFC 6068: "+" in a mailto address is literal (jobs+eng@acme.com), not
	// the form-encoded space QueryUnescape would turn it into.
	addr, err = url.PathUnescape(addr)
	if err != nil {
		return ""
	}
	addr = strings.TrimSpace(addr)
	parsed, err := mail.ParseAddress(addr)
	if err != nil {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(parsed.Address))
}

// trustedAutoEmailSources are the curated ATS providers whose postings carry a
// first-party employer apply address. Aggregator feeds (arbeitnow, jobicy,
// remoteok) re-scrape free-text mailto links that can be poisoned, so autopilot
// must never auto-email an address harvested from them — those matches are
// saved for the user to review and send manually instead.
var trustedAutoEmailSources = map[string]bool{
	"greenhouse": true,
	"lever":      true,
	"ashby":      true,
}

// IsTrustedAutoEmailSource reports whether a job's source (its company's ATS
// provider) is trustworthy enough to auto-email without human review.
func IsTrustedAutoEmailSource(source string) bool {
	return trustedAutoEmailSources[strings.ToLower(strings.TrimSpace(source))]
}

// autoEmailNeedsReview reports whether an AI Apply run of this origin must
// leave an email application for the candidate to send: only the candidate's
// own "manual" act, or a posting from a trusted ATS, may email by itself.
func autoEmailNeedsReview(origin, source string) bool {
	return origin != "manual" && !IsTrustedAutoEmailSource(source)
}

// ResolveApplyEmail prefers a stored apply_email, then mailto from apply_url.
func ResolveApplyEmail(stored, applyURL string) string {
	if e := strings.TrimSpace(strings.ToLower(stored)); e != "" {
		if _, err := mail.ParseAddress(e); err == nil {
			return e
		}
	}
	return ExtractMailto(applyURL)
}
