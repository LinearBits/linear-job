package jobs

import (
	"strings"
	"testing"
	"time"
)

func TestEnrichWeeklyReportActionItems(t *testing.T) {
	now := time.Now().UTC()
	base := WeeklyCareerReport{
		PeriodDays:  7,
		WindowStart: now.Add(-7 * 24 * time.Hour),
		WindowEnd:   now,
	}
	base = finalizeWeeklyReport(base)

	// Without meta or follow-ups, default momentum item
	if len(base.ActionItems) == 0 {
		t.Fatal("expected at least default action item")
	}

	meta := &ResumeEnrichmentMetadata{
		RoleCategory:   "Backend Development",
		SeniorityLevel: "Senior",
		TopSkills:      []string{"Go", "Kubernetes", "PostgreSQL"},
	}

	enriched := enrichWeeklyReportActionItems(base, meta, 2)
	foundFollowUp := false
	foundRole := false
	foundSkills := false

	for _, item := range enriched.ActionItems {
		if strings.Contains(item, "high-priority follow-up") {
			foundFollowUp = true
		}
		if strings.Contains(item, "Backend Development") {
			foundRole = true
		}
		if strings.Contains(item, "Go, Kubernetes, PostgreSQL") {
			foundSkills = true
		}
	}

	if !foundFollowUp {
		t.Errorf("expected follow-up item in %v", enriched.ActionItems)
	}
	if !foundRole {
		t.Errorf("expected role item in %v", enriched.ActionItems)
	}
	if !foundSkills {
		t.Errorf("expected skills item in %v", enriched.ActionItems)
	}
}

func TestWeeklyReportMomentumMatchesActivity(t *testing.T) {
	item := func(applied, studied int) string {
		r := WeeklyCareerReport{PeriodDays: 7}
		r.Pipeline.AppliedInWin = applied
		r.Learning.StudyEventsCount = studied
		items := finalizeWeeklyReport(r).ActionItems
		if len(items) != 1 {
			t.Fatalf("applied %d, studied %d: got %d items %v, want 1", applied, studied, len(items), items)
		}
		return items[0]
	}
	for _, tc := range []struct {
		name             string
		applied, studied int
		want             string
	}{
		{"nothing", 0, 0, "Nothing logged"},
		{"applications only", 2, 0, "Your search is moving"},
		{"study only", 0, 3, "Your study is on track"},
		{"both", 2, 3, "Momentum is healthy"},
	} {
		if got := item(tc.applied, tc.studied); !strings.HasPrefix(got, tc.want) {
			t.Errorf("%s: got %q, want it to start with %q", tc.name, got, tc.want)
		}
	}
}

func TestWeeklyReportActionItemsUseSingularForOne(t *testing.T) {
	var r WeeklyCareerReport
	r.AIApply.NeedsUser, r.Pipeline.Saved, r.Pipeline.Interviewing = 1, 1, 1
	r.Learning.OpenMistakes, r.Inbox.InboundReplies = 1, 1
	text := strings.Join(enrichWeeklyReportActionItems(finalizeWeeklyReport(r), nil, 1).ActionItems, "\n")
	for _, bad := range []string{"(s)", "(ies)", "1 saved roles", "replies"} {
		if strings.Contains(text, bad) {
			t.Errorf("found %q in:\n%s", bad, text)
		}
	}
}
