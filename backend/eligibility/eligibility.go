package eligibility

import "time"

type Result struct {
	Category string `json:"category"`
	CanApply bool   `json:"canApply"`
	Reason   string `json:"reason"`
}

// UnverifiedReason explains a posting whose source can no longer be checked
// (status "unverified"): its board or feed died or stopped answering, so
// nothing can confirm the role is still open.
const UnverifiedReason = "We can no longer confirm this posting with its source. Check that it is still open on the employer's site before applying."

func EarliestKnownDate(postedAt *time.Time, firstSeenAt time.Time) time.Time {
	if postedAt != nil && !postedAt.IsZero() && (firstSeenAt.IsZero() || postedAt.Before(firstSeenAt)) {
		return *postedAt
	}
	return firstSeenAt
}

func Evaluate(status string, postedAt *time.Time, firstSeenAt, now time.Time) Result {
	return EvaluateWithLastSeen(status, postedAt, firstSeenAt, time.Time{}, now)
}

// EvaluateWithLastSeen applies S13 Live-Confirmed Evergreen Grace for active
// postings between 30 and 90 days old that were re-confirmed within 48 hours
// across a multi-day crawl span (at least 7 days after first discovery).
func EvaluateWithLastSeen(status string, postedAt *time.Time, firstSeenAt, lastSeenAt, now time.Time) Result {
	if status == "unverified" {
		return Result{"unverified", false, UnverifiedReason}
	}
	if status != "active" {
		return Result{"closed", false, "This posting has closed."}
	}
	date := EarliestKnownDate(postedAt, firstSeenAt)
	if date.IsZero() || date.After(now) {
		return Result{"unknown", true, "Posting age is unknown. Check availability with the employer."}
	}
	age := now.Sub(date)
	if isLiveConfirmedEvergreen(age, firstSeenAt, lastSeenAt, now) {
		return Result{
			Category: "evergreen",
			CanApply: true,
			Reason:   "Evergreen role — posted 30+ days ago, confirmed active recently on the employer board.",
		}
	}
	if age >= 60*24*time.Hour {
		return Result{"very_old", false, "Very old posting (60+ days). New applications are disabled."}
	}
	if age >= 30*24*time.Hour {
		return Result{"old", false, "Old posting (30–59 days). New applications are disabled."}
	}
	if postedAt == nil || postedAt.IsZero() || postedAt.After(now) {
		return Result{"unknown", true, "Posting age is unknown. Check availability with the employer."}
	}
	return Result{"current", true, ""}
}

func isLiveConfirmedEvergreen(age time.Duration, firstSeenAt, lastSeenAt, now time.Time) bool {
	if age < 30*24*time.Hour || age >= 90*24*time.Hour {
		return false
	}
	if firstSeenAt.IsZero() || lastSeenAt.IsZero() || lastSeenAt.After(now) {
		return false
	}
	if now.Sub(lastSeenAt) > 48*time.Hour {
		return false
	}
	return lastSeenAt.Sub(firstSeenAt) >= 7*24*time.Hour
}
