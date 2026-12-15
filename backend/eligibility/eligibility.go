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
