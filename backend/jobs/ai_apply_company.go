package jobs

import (
	"net/url"
	"strings"

	"github.com/LinearBits/linear-job/internal/jobparse"
)

// isATSHostname reports whether value is a bare ATS hostname or ATS URL (such as
// "job-boards.greenhouse.io") rather than an employer name. Real company names
// with dots (for example "Programmers.io") return false.
func isATSHostname(value string) bool {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" || !strings.Contains(trimmed, ".") || strings.ContainsAny(trimmed, " \t\r\n") {
		return false
	}
	candidate := trimmed
	if !strings.Contains(candidate, "://") {
		candidate = "https://" + candidate
	}
	parsed, err := url.Parse(candidate)
	if err != nil || parsed.Hostname() == "" || !strings.Contains(parsed.Hostname(), ".") {
		return false
	}
	return detectApplyATS(candidate, "") != "generic"
}

// normalizeRunCompany replaces blank or ATS-hostname company values (such as
// "job-boards.greenhouse.io") with the employer name parsed from applyURL when
// available, or "" if no real employer name can be recovered.
func normalizeRunCompany(company, applyURL string) string {
	trimmed := strings.TrimSpace(company)
	if trimmed != "" && !isATSHostname(trimmed) {
		return trimmed
	}
	if applyURL != "" {
		if ref, ok := jobparse.ParseATSBoardURL(applyURL); ok && strings.TrimSpace(ref.NameHint) != "" {
			return strings.TrimSpace(ref.NameHint)
		}
	}
	if trimmed != "" {
		if ref, ok := jobparse.ParseATSBoardURL(trimmed); ok && strings.TrimSpace(ref.NameHint) != "" {
			return strings.TrimSpace(ref.NameHint)
		}
	}
	return ""
}
