package mailinbound

import (
	"testing"
	"time"

	"github.com/LinearBits/linear-job/internal/applymail"
)

func TestInterviewNoticeUsesTheInterviewsOwnClock(t *testing.T) {
	start := time.Date(2026, time.November, 19, 5, 30, 0, 0, time.UTC)
	got := interviewNoticeText(&applymail.InterviewEvent{StartsAt: &start, Timezone: "America/Chicago"})
	if got != "Added to Interviews for Wed, Nov 18, 2026 at 11:30 PM CST." {
		t.Fatalf("notice = %q", got)
	}
	if got := interviewNoticeText(&applymail.InterviewEvent{StartsAt: &start}); got != "Added to Interviews for Thu, Nov 19, 2026 at 5:30 AM UTC." {
		t.Fatalf("no-zone notice = %q", got)
	}
	if got := interviewNoticeText(&applymail.InterviewEvent{ActionURL: "https://cal.example/x"}); got != "Choose a time from the scheduling link in Interviews." {
		t.Fatalf("link notice = %q", got)
	}
}
