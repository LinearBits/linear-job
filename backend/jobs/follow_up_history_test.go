package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

type followUpHistoryTestStore struct {
	*commercialTestStore
	upcomingApps     []upcomingFollowUpAppRow
	upcomingContacts []upcomingFollowUpContactRow
	historyItems     []FollowUpHistoryItem
}

func (s *followUpHistoryTestStore) ListUpcomingFollowUpAppRows(context.Context, string, time.Time, time.Time, int) ([]upcomingFollowUpAppRow, error) {
	return s.upcomingApps, nil
}

func (s *followUpHistoryTestStore) ListUpcomingFollowUpContactRows(context.Context, string, time.Time, int) ([]upcomingFollowUpContactRow, error) {
	return s.upcomingContacts, nil
}

func (s *followUpHistoryTestStore) ListFollowUpHistoryEvents(context.Context, string, int) ([]FollowUpHistoryItem, error) {
	return s.historyItems, nil
}

func TestHandleListFollowUpHistoryReturnsBucketsAndCounts(t *testing.T) {
	now := time.Now().UTC()
	past := now.Add(-2 * time.Hour)
	futureApp := now.Add(72 * time.Hour)
	futureContact := now.Add(48 * time.Hour)

	store := &followUpHistoryTestStore{
		commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{},
			applicantProfile: &ApplicantProfile{FullName: "Ahmed Test"},
			followUpCands: []followUpCandidateRow{
				{
					AppID:          "app-due-1",
					Title:          "Senior Backend Engineer",
					Company:        "DueCo",
					Status:         "applied",
					NextFollowUpAt: &past,
					NextAction:     "Check hiring manager status",
					ActivityAt:     now.Add(-5 * 24 * time.Hour),
				},
			},
		},
		upcomingApps: []upcomingFollowUpAppRow{
			{
				AppID:        "app-up-1",
				Title:        "Staff Platform Engineer",
				Company:      "LaterCo",
				Status:       "applied",
				DueAt:        futureApp,
				Kind:         "explicit_reminder",
				NextAction:   "Send portfolio link",
				LeadPriority: "high",
			},
		},
		upcomingContacts: []upcomingFollowUpContactRow{
			{
				ContactID:    "contact-up-1",
				FullName:     "Sam Recruiter",
				CompanyName:  "AgencyCo",
				Role:         "Technical Recruiter",
				Email:        "sam@agency.test",
				Relationship: "recruiter",
				LeadStatus:   "reached_out",
				DueAt:        futureContact,
			},
		},
		historyItems: []FollowUpHistoryItem{
			{
				ID:            "app_event:ev-1",
				TargetType:    "application",
				ApplicationID: "app-hist-1",
				JobTitle:      "Distributed Systems Engineer",
				Company:       "DoneCo",
				Status:        "applied",
				Kind:          "outreach",
				Channel:       "linkedin",
				Note:          "Messaged recruiter on LinkedIn",
				OccurredAt:    now.Add(-30 * time.Minute),
			},
		},
	}

	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/jobs/pipeline/follow-ups/history", nil)
	h.handleListFollowUpHistory(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}

	var got FollowUpHistoryResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if got.Counts.Due != 1 || len(got.Due) != 1 || got.Due[0].ApplicationID != "app-due-1" {
		t.Fatalf("unexpected due payload: %+v", got.Due)
	}
	if got.Counts.Upcoming != 2 || len(got.Upcoming) != 2 {
		t.Fatalf("expected 2 upcoming items sorted soonest first, got %+v", got.Upcoming)
	}
	if got.Upcoming[0].ContactID != "contact-up-1" || got.Upcoming[1].ApplicationID != "app-up-1" {
		t.Fatalf("upcoming order wrong: %+v", got.Upcoming)
	}
	if got.Counts.History != 1 || len(got.History) != 1 || got.History[0].Channel != "linkedin" {
		t.Fatalf("unexpected history payload: %+v", got.History)
	}
}

func TestExtensionListFollowUpHistoryRequiresApplicationsReadScope(t *testing.T) {
	if scope, ok := extensionRouteScope("GET /api/extension/v1/follow-ups/history"); !ok || scope != scopeApplicationsRead {
		t.Fatalf("route scope=%q ok=%v, want %q", scope, ok, scopeApplicationsRead)
	}
	rawToken := "ljx_history_test"
	store := &followUpHistoryTestStore{
		commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{},
			extTokenHash:     extensionTokenHash(rawToken),
		},
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, richResumeSource{ownedResumeSource{id: testResumeID}}, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/follow-ups/history", nil)
	req.Header.Set("Authorization", "Bearer "+rawToken)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("extension history status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestRepositoryFollowUpHistoryQueriesPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)

	ctx := context.Background()
	owner := uuid.NewString()
	if _, err := db.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db, owner)
		_, _ = db.Exec(ctx, `delete from identity.users where id=$1::uuid`, owner)
	})

	repo := NewRepository(db)
	now := time.Now().UTC().Truncate(time.Second)
	future := now.Add(72 * time.Hour)

	var appID string
	err := db.QueryRow(ctx, `
insert into jobs.jobtrace_applications (
  profile_id, job_title, job_company, status, source_url, canonical_url, next_follow_up_at, next_action, priority
) values ($1::uuid, 'Staff Go Engineer', 'PostgresCo', 'applied', 'https://postgresco.test/jobs/1', 'https://postgresco.test/jobs/1', $2, 'Follow up on coding screen', 'high')
returning id::text`, owner, future).Scan(&appID)
	if err != nil {
		t.Fatal(err)
	}

	if err := repo.FinishApplicationFollowUp(ctx, owner, appID, &future, "Sent LinkedIn note to recruiter", true, nil); err != nil {
		t.Fatal(err)
	}

	upcomingApps, err := repo.ListUpcomingFollowUpAppRows(ctx, owner, now, now.Add(24*time.Hour), 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(upcomingApps) != 1 || upcomingApps[0].AppID != appID || upcomingApps[0].NextAction != "Follow up on coding screen" {
		t.Fatalf("unexpected upcomingApps: %+v", upcomingApps)
	}

	contact, err := repo.CreateContact(ctx, ContactInput{
		ProfileID:    owner,
		FullName:     "Jordan Recruiter",
		CompanyName:  "PostgresCo",
		Relationship: "recruiter",
		Source:       "manual",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateContactTouch(ctx, ContactTouchInput{
		ProfileID:     owner,
		ContactID:     contact.ID,
		ApplicationID: appID,
		Channel:       "email",
		Direction:     "outbound",
		Summary:       "Sent intro email",
		FollowUpAt:    &future,
	}); err != nil {
		t.Fatal(err)
	}
	if err := repo.UpdateContactFollowUp(ctx, ContactTouchInput{
		ProfileID:  owner,
		ContactID:  contact.ID,
		FollowUpAt: &future,
	}, now.Add(24*time.Hour)); err != nil {
		t.Fatal(err)
	}

	upcomingContacts, err := repo.ListUpcomingFollowUpContactRows(ctx, owner, now.Add(24*time.Hour), 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(upcomingContacts) != 1 || upcomingContacts[0].ContactID != contact.ID {
		t.Fatalf("unexpected upcomingContacts: %+v", upcomingContacts)
	}

	history, err := repo.ListFollowUpHistoryEvents(ctx, owner, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(history) != 2 {
		t.Fatalf("expected 2 history entries (app outreach + contact touch), got %d: %+v", len(history), history)
	}
}
