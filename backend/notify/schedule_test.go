package notify

import (
	"testing"
	"time"
)

func TestScheduledAtDefersImmediateDeliveryUntilOvernightQuietHoursEnd(t *testing.T) {
	now := time.Date(2026, time.July, 28, 4, 30, 0, 0, time.UTC)

	got, err := scheduledAt(now, "immediate", "America/Chicago", "22:00", "07:00")
	if err != nil {
		t.Fatal(err)
	}
	want := time.Date(2026, time.July, 28, 12, 0, 0, 0, time.UTC)
	if !got.Equal(want) {
		t.Fatalf("scheduled time = %s, want %s", got, want)
	}
}

func TestScheduledAtUsesNextLocalDailyAndWeeklyWindows(t *testing.T) {
	now := time.Date(2026, time.July, 28, 16, 0, 0, 0, time.UTC)

	daily, err := scheduledAt(now, "daily", "America/Chicago", "", "")
	if err != nil {
		t.Fatal(err)
	}
	wantDaily := time.Date(2026, time.July, 29, 14, 0, 0, 0, time.UTC)
	if !daily.Equal(wantDaily) {
		t.Fatalf("daily time = %s, want %s", daily, wantDaily)
	}

	weekly, err := scheduledAt(now, "weekly", "America/Chicago", "", "")
	if err != nil {
		t.Fatal(err)
	}
	wantWeekly := time.Date(2026, time.August, 3, 14, 0, 0, 0, time.UTC)
	if !weekly.Equal(wantWeekly) {
		t.Fatalf("weekly time = %s, want %s", weekly, wantWeekly)
	}
}

func TestScheduledAtRejectsIncompleteQuietHours(t *testing.T) {
	_, err := scheduledAt(time.Now(), "immediate", "UTC", "22:00", "")
	if err == nil {
		t.Fatal("expected incomplete quiet hours to fail")
	}
}

func TestSelectEmailPreferenceUsesExactThenWildcardThenDefaults(t *testing.T) {
	preferences := []emailPreference{
		{Event: "*", Cadence: "weekly", Enabled: true, Timezone: "UTC"},
		{Event: "interview", Cadence: "off", Enabled: false, Timezone: "UTC"},
	}

	exact := selectEmailPreference(WorkspaceCandidate, "interview", preferences)
	if exact.Enabled || exact.Cadence != "off" {
		t.Fatalf("exact preference = %+v", exact)
	}
	wildcard := selectEmailPreference(WorkspaceCandidate, "reply", preferences)
	if !wildcard.Enabled || wildcard.Cadence != "weekly" {
		t.Fatalf("wildcard preference = %+v", wildcard)
	}
	defaultPreference := selectEmailPreference(WorkspaceCandidate, "job_match", nil)
	if !defaultPreference.Enabled || defaultPreference.Cadence != "daily" {
		t.Fatalf("default preference = %+v", defaultPreference)
	}
	unknown := selectEmailPreference(WorkspaceEmployer, "unrecognized", nil)
	if unknown.Enabled || unknown.Cadence != "off" {
		t.Fatalf("unknown default must fail closed, got %+v", unknown)
	}
}

func TestNormalizeParamsEnforcesWorkspaceScopeAndHeaderSafety(t *testing.T) {
	_, err := normalizeParams(Params{
		ProfileID:      "profile",
		OrganizationID: "organization",
		Workspace:      WorkspaceCandidate,
		Event:          "reply",
		DedupeKey:      "reply:1",
		Subject:        "Reply",
		Body:           "Body",
	})
	if err == nil {
		t.Fatal("candidate organization scope should fail")
	}

	_, err = normalizeParams(Params{
		ProfileID: "profile",
		Workspace: WorkspaceCandidate,
		Event:     "reply",
		DedupeKey: "reply:1",
		Subject:   "Reply\r\nBcc: attacker@example.com",
		Body:      "Body",
	})
	if err == nil {
		t.Fatal("header injection should fail")
	}
}
