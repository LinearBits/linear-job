package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type pgPriorityProfileStore struct{ db *database.DB }

func (s pgPriorityProfileStore) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (s pgPriorityProfileStore) ProfileByID(ctx context.Context, id string) (*profile.Profile, error) {
	var out profile.Profile
	var email, planID, subStatus *string
	err := s.db.Pool().QueryRow(ctx, `
select id::text, email, is_anonymous, plan_id, subscription_status
from public.profiles where id = $1::uuid`, id).Scan(&out.ID, &email, &out.IsAnonymous, &planID, &subStatus)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, nil
		}
		return nil, err
	}
	if email != nil {
		out.Email = *email
	}
	if planID != nil {
		out.PlanID = *planID
	}
	if subStatus != nil {
		out.SubscriptionStatus = *subStatus
	}
	return &out, nil
}

type unavailablePriorityProfileStore struct{ pgPriorityProfileStore }

func (unavailablePriorityProfileStore) ProfileByID(context.Context, string) (*profile.Profile, error) {
	return nil, errors.New("profile lookup unavailable")
}

func TestPriorityAlertSourceAllowlist(t *testing.T) {
	got := NormalizePriorityAlertSources([]string{" Greenhouse ", "social", "lever", "greenhouse", "ashby", "*"})
	if want := []string{"greenhouse", "lever", "ashby"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("sources = %v, want %v", got, want)
	}
}

func TestPrioritySavedSearchAlertsShareHitsAndRetryDueChecks(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Microsecond)
	owner, company := uuid.NewString(), uuid.NewString()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into public.profiles (id, email, is_anonymous, plan_id, subscription_status)
values ($1::uuid, $2, false, 'pro', 'active')`, owner, owner+"@example.invalid")
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'Priority Test', $1, 'greenhouse', $1)`, company)
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, `delete from public.profiles where id=$1::uuid`, owner)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1::uuid`, company)
	})
	provenance := func(job, sourceJob, source string, seen time.Time) {
		exec(`insert into linear_job.jobtrace_job_sources
(canonical_job_id, source_job_id, source, first_seen_at, last_seen_at) values ($1::uuid, $2::uuid, $3, $4, $4)`, job, sourceJob, source, seen)
	}
	insertJob := func(label, department, source string, seen time.Time) string {
		t.Helper()
		job := uuid.NewString()
		exec(`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, department, status, first_seen_at, last_seen_at)
values ($1::uuid, $2::uuid, $3, 'Backend Engineer', $4, 'active', $5, $5)`, job, company, label, department, seen)
		provenance(job, job, source, seen)
		return job
	}
	beforeOptIn := insertJob("older than opt-in", "Engineering", "greenhouse", now.Add(-10*time.Minute))
	first := insertJob("first priority", "Engineering", "greenhouse", now.Add(-3*time.Minute))
	insertJob("second priority", "Engineering", "greenhouse", now.Add(-2*time.Minute))
	mixed := insertJob("later approved provenance", "Engineering", "greenhouse", now.Add(-2*time.Minute))
	provenance(mixed, beforeOptIn, "other-feed", now.Add(-3*time.Minute))
	insertJob("other source", "Engineering", "other-feed", now.Add(-time.Minute))
	insertJob("outside the saved filter", "Marketing", "greenhouse", now.Add(-time.Minute))
	repo := NewRepository(db)
	profiles := pgPriorityProfileStore{db: db}
	filter, _ := json.Marshal(map[string]string{"company": company, "department": "Engineering"})
	optIn, standardCursor := now.Add(-5*time.Minute), now.Add(-time.Hour)
	input := SavedSearchInput{
		ProfileID: owner, Name: "Priority roles", Filter: filter, Channels: []string{"inbox"}, Cadence: "instant",
		Timezone: "UTC", DailyCap: 1, Active: true, PriorityAlertsEnabledAt: &optIn,
	}
	search, err := repo.CreateSavedSearch(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	exec(`update linear_job.jobtrace_saved_searches set cursor_at=$2 where id=$1::uuid`, search.ID, standardCursor)

	input.Name = "Email roles"
	input.Channels = []string{"inbox", "email"}
	emailSearch, err := repo.CreateSavedSearch(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	input.Name = "Webhook roles"
	input.Channels = []string{"inbox"}
	webhookSearch, err := repo.CreateSavedSearch(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	exec(`update linear_job.jobtrace_saved_searches set cursor_at=$2 where id=$1::uuid`, emailSearch.ID, standardCursor)
	exec(`update linear_job.jobtrace_saved_searches set cursor_at=$2, webhook_url='https://example.invalid/' where id=$1::uuid`, webhookSearch.ID, standardCursor)
	assertHits := func(searchID string, want int) {
		t.Helper()
		if hits, err := repo.CountSavedSearchHitsSince(ctx, searchID, standardCursor); err != nil || hits != want {
			t.Fatalf("search %s has %d hits, want %d (%v)", searchID, hits, want, err)
		}
	}
	assertNotifications := func(want int) {
		t.Helper()
		var count int
		err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_notifications
where profile_id=$1::uuid and kind='saved_search'`, owner).Scan(&count)
		if err != nil || count != want {
			t.Fatalf("inbox has %d notifications, want %d (%v)", count, want, err)
		}
	}
	disabled := &Handler{repo: repo, profiles: profiles}
	if err := disabled.dispatchPrioritySavedSearchAlerts(ctx, now); err != nil {
		t.Fatal(err)
	}
	assertHits(search.ID, 0)

	failing := &Handler{repo: repo, profiles: unavailablePriorityProfileStore{profiles}}
	failing.SetPriorityAlertSources([]string{"greenhouse"})
	if err := failing.dispatchPrioritySavedSearchAlerts(ctx, now); err != nil {
		t.Fatal(err)
	}
	assertHits(search.ID, 0)

	h := &Handler{repo: repo, profiles: profiles}
	h.SetPriorityAlertSources([]string{"greenhouse"})
	concurrently := func(first, second func() error) {
		t.Helper()
		completed := make(chan error, 2)
		go func() { completed <- first() }()
		go func() { completed <- second() }()
		for range 2 {
			if err := <-completed; err != nil {
				t.Fatal(err)
			}
		}
	}
	runPriority := func() error { return h.dispatchPrioritySavedSearchAlerts(ctx, now) }
	concurrently(runPriority, runPriority)
	assertHits(search.ID, 1)
	assertHits(emailSearch.ID, 0)
	assertHits(webhookSearch.ID, 0)
	assertNotifications(1)
	var hitJob string
	if err := db.Pool().QueryRow(ctx, `select job_id::text from linear_job.jobtrace_saved_search_hits where search_id=$1::uuid`, search.ID).Scan(&hitJob); err != nil || hitJob != first {
		t.Fatalf("priority hit = %s, want %s (%v)", hitJob, first, err)
	}
	current, err := repo.GetSavedSearch(ctx, search.ID, owner)
	if err != nil || current == nil || !current.CursorAt.Equal(standardCursor) || current.LastAlertAt != nil {
		t.Fatalf("priority changed the standard cadence or cursor: %+v (%v)", current, err)
	}
	var outbox int
	if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.notification_email_outbox where profile_id=$1::uuid`, owner).Scan(&outbox); err != nil || outbox != 0 {
		t.Fatalf("priority queued an email: %d (%v)", outbox, err)
	}

	exec(`update linear_job.jobtrace_saved_searches set daily_cap=0, quiet_start=0, quiet_end=24 where id=$1::uuid`, search.ID)
	now = now.Add(time.Minute)
	if err := runPriority(); err != nil {
		t.Fatal(err)
	}
	assertHits(search.ID, 1)

	exec(`update linear_job.jobtrace_saved_searches set quiet_start=null, quiet_end=null where id=$1::uuid`, search.ID)
	exec(`update public.profiles set plan_id='free' where id=$1::uuid`, owner)
	now = now.Add(time.Minute)
	if err := runPriority(); err != nil {
		t.Fatal(err)
	}
	assertHits(search.ID, 1)

	exec(`update public.profiles set plan_id='pro' where id=$1::uuid`, owner)
	now = now.Add(time.Minute)
	if err := runPriority(); err != nil {
		t.Fatal(err)
	}
	assertHits(search.ID, 2)
	assertNotifications(2)
	if err := h.dispatchSavedSearch(ctx, repo, search, now); err != nil {
		t.Fatal(err)
	}
	assertHits(search.ID, 5)
	assertNotifications(3)
	var priorityHits int
	if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_saved_search_hits where search_id=$1::uuid and priority_in_app`, search.ID).Scan(&priorityHits); err != nil || priorityHits != 2 {
		t.Fatalf("recorded %d priority hits, want 2 (%v)", priorityHits, err)
	}

	insertJob("racing standard and priority", "Engineering", "greenhouse", now.Add(15*time.Second))
	now = now.Add(time.Minute)
	concurrently(runPriority, func() error { return h.dispatchSavedSearch(ctx, repo, search, now) })
	assertHits(search.ID, 6)
	assertNotifications(4)
}
