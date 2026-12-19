package notify

import (
	"net/url"
	"strings"
)

// appBaseURL is the public Learn origin the sender links to ("" when the
// sender does not know it, as in tests).
func appBaseURL(sender any) string {
	if s, ok := sender.(interface{ AppBaseURL() string }); ok {
		return strings.TrimRight(strings.TrimSpace(s.AppBaseURL()), "/")
	}
	return ""
}

// notificationPath is where a notification's subject lives in Jobs.
func notificationPath(workspace, event string) string {
	if Workspace(workspace) == WorkspaceEmployer {
		return "/jobs/employer"
	}
	switch event {
	case "reply", "message":
		return "/jobs/pipeline/inbox"
	case "interview":
		return "/jobs/pipeline/interviews"
	case "job_match":
		return "/jobs/search"
	case "in_progress_reminder":
		return "/jobs/pipeline?status=in_progress"
	case "ai_apply_needs_you":
		return "/jobs/apply/ai"
	default:
		return "/jobs/pipeline"
	}
}

// WithLinks appends the deep link and the preferences link to a plain-text
// notification body. Without a base URL the body is returned unchanged.
func WithLinks(body, base, workspace, event string) string {
	if base == "" {
		return body
	}
	if _, err := url.Parse(base); err != nil {
		return body
	}
	return strings.TrimRight(body, "\n") +
		"\n\n--\nOpen in LinearBits: " + base + notificationPath(workspace, event) +
		"\nEmail preferences: " + base + "/profile#notifications"
}
