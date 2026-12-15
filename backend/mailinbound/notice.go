package mailinbound

import "github.com/LinearBits/linear-job/internal/applymail"

func applicationStatusForMailLabel(label string) string {
	switch label {
	case "application_confirmation":
		return "applied"
	case "interview":
		return "interviewing"
	case "offer":
		return "offer"
	case "rejection":
		return "rejected"
	default:
		return ""
	}
}

// commitAndOK records the idempotency key once the event is fully handled.
// Recording it up front would make a Svix retry after a failed store look like a
// duplicate, silently dropping the mail.

// interviewNoticeText is the bell line for a detected interview. People read
// it, so the start is a written date on the interview's own clock (a 23:30
// Chicago interview must not read as the next day in UTC).
func interviewNoticeText(event *applymail.InterviewEvent) string {
	switch {
	case event.StartsAt != nil:
		return "Added to Interviews for " + applymail.InterviewStartText(*event.StartsAt, event.Timezone) + "."
	case event.ActionURL != "":
		return "Choose a time from the scheduling link in Interviews."
	default:
		return "Open the interview request and confirm the next step."
	}
}
