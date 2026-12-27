package jobs

import (
	"reflect"
	"testing"
	"time"
)

func TestPipelineVelocityCountsOffersAndFirstReply(t *testing.T) {
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	applied := now.AddDate(0, 0, -20)
	at := func(days int) time.Time { return applied.AddDate(0, 0, days) }
	apps := []velocityAppRow{
		{ID: "declined", Company: "Acme", Status: "withdrawn", AppliedAt: &applied, StageEnteredAt: at(15), EmploymentType: "full_time"},
		{ID: "started", Company: "Beta", Status: "in_progress", StageEnteredAt: at(1), EmploymentType: "full_time"},
	}
	transitions := []velocityTransitionRow{
		{ApplicationID: "declined", FromStatus: "applied", ToStatus: "interviewing", CreatedAt: at(2)},
		{ApplicationID: "declined", FromStatus: "interviewing", ToStatus: "offer", CreatedAt: at(12)},
		{ApplicationID: "declined", FromStatus: "offer", ToStatus: "withdrawn", CreatedAt: at(15)},
	}
	report := computePipelineVelocityReport(apps, transitions, 90, now)
	if report.SubmittedCount != 1 {
		t.Fatalf("submitted = %d; an application still being filled in is not submitted", report.SubmittedCount)
	}
	if report.OfferCount != 1 || report.InterviewedCount != 1 {
		t.Fatalf("offers %d, interviews %d; a declined offer still counts", report.OfferCount, report.InterviewedCount)
	}
	if len(report.FastestEmployers) != 1 || *report.FastestEmployers[0].MedianDaysToMove != 2 {
		t.Fatalf("days to first reply = %+v, want 2", report.FastestEmployers)
	}
}

func TestPipelineVelocityOrderIsStable(t *testing.T) {
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	applied := now.AddDate(0, 0, -10)
	var apps []velocityAppRow
	var transitions []velocityTransitionRow
	for i, to := range []string{"interviewing", "offer", "rejected", "accepted"} {
		id := string(rune('a' + i))
		apps = append(apps, velocityAppRow{ID: id, Company: "Company " + id, Status: to, AppliedAt: &applied, LeadSource: "source_" + id})
		transitions = append(transitions, velocityTransitionRow{ApplicationID: id, FromStatus: "applied", ToStatus: to, CreatedAt: applied.AddDate(0, 0, 3)})
	}
	want := computePipelineVelocityReport(apps, transitions, 90, now)
	for range 20 {
		if got := computePipelineVelocityReport(apps, transitions, 90, now); !reflect.DeepEqual(got, want) {
			t.Fatalf("the report changed order between loads:\n%+v\n%+v", got, want)
		}
	}
}
