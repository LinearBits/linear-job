package jobs

import (
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestFirstPartyInterviewStatusMapping(t *testing.T) {
	for input, want := range map[string]string{
		"scheduled": "scheduled",
		"completed": "completed",
		"cancelled": "dismissed",
	} {
		if got := firstPartyInterviewStatus(input); got != want {
			t.Fatalf("firstPartyInterviewStatus(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestApplyMailInterviewEventSource(t *testing.T) {
	event := interviewEventFromFields(
		"11111111-1111-4111-8111-111111111111",
		pgtype.UUID{},
		1,
		"22222222-2222-4222-8222-222222222222",
		"", "",
		"action_required",
		"Interview request",
		"Example Co",
		"Choose a time.",
		90,
		pgtype.Timestamptz{},
		pgtype.Timestamptz{},
		"", "", "",
		pgtype.Timestamptz{},
		pgtype.Timestamptz{},
	)
	if event.Source != "apply_mail" {
		t.Fatalf("legacy interview source = %q, want apply_mail", event.Source)
	}
}

func TestFirstPartyInterviewEventMapping(t *testing.T) {
	start := time.Date(2026, 8, 3, 15, 0, 0, 0, time.FixedZone("CDT", -5*60*60))
	event := firstPartyInterviewEvent(firstPartyInterviewFields{
		ID:               "11111111-1111-4111-8111-111111111111",
		ProfileID:        "22222222-2222-4222-8222-222222222222",
		ThreadID:         "33333333-3333-4333-8333-333333333333",
		ApplicationID:    "44444444-4444-4444-8444-444444444444",
		JobID:            "55555555-5555-4555-8555-555555555555",
		Status:           "scheduled",
		JobTitle:         "Platform Engineer",
		OrganizationName: "Example Co",
		StartsAt:         start,
		EndsAt:           start.Add(time.Hour),
		Timezone:         "America/Chicago",
		Location:         "Chicago",
		MeetingURL:       "https://meet.example.com/interview",
		CreatedAt:        start.Add(-time.Hour),
		UpdatedAt:        start,
	})
	if event.Source != "first_party" ||
		event.ApplicationID != "44444444-4444-4444-8444-444444444444" ||
		event.JobID != "55555555-5555-4555-8555-555555555555" ||
		event.ThreadID != "33333333-3333-4333-8333-333333333333" ||
		event.Title != "Interview: Platform Engineer" ||
		event.Counterpart != "Example Co" ||
		event.ActionURL != "https://meet.example.com/interview" ||
		event.StartsAt == nil || event.StartsAt.Location() != time.UTC {
		t.Fatalf("mapped first-party event = %+v", event)
	}
}

func TestFirstPartyInterviewQueryContract(t *testing.T) {
	query := strings.ToLower(listFirstPartyInterviewEventsSQL)
	for _, required := range []string{
		"submission.candidate_profile_id=$1::uuid",
		"submission.private_application_id is not null",
		"posting.application_route='internal'",
		"organization.verification_status in ('verified', 'manual_verified')",
		"from linear_job.employer_message_threads thread",
		"($2 or interview.status='scheduled')",
	} {
		if !strings.Contains(query, required) {
			t.Errorf("first-party interview query is missing %q", required)
		}
	}
	if strings.Contains(query, "join linear_job.employer_message_threads") {
		t.Fatal("message threads must be resolved by the unique correlated lookup, not a row-multiplying join")
	}
}
