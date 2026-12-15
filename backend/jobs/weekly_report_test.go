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
		if strings.Contains(item, "high-priority follow-up(s)") {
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
