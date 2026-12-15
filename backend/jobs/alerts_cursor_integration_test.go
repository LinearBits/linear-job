package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestSavedSearchDispatchRunsWithOnePoolConnection(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	cfg := db.Pool().Config()
	cfg.MaxConns = 1
	cfg.MinConns = 0
	ctx := context.Background()
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	repo := NewRepository(database.NewDB(pool))
	owner, company := uuid.NewString(), uuid.NewString()
	if _, err := pool.Exec(ctx, "insert into public.profiles(id) values($1)", owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "delete from public.profiles where id=$1", owner) })
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token) values($1::uuid,'Single connection',$1::uuid::text,'manual',$1::uuid::text)`, company); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "delete from linear_job.jobtrace_companies where id=$1", company) })
	filter, _ := json.Marshal(savedFilter{Company: company})
	search, err := repo.CreateSavedSearch(ctx, SavedSearchInput{ProfileID: owner, Name: "Single connection", Filter: filter, Cadence: "instant", Timezone: "UTC", Active: true, Channels: []string{"inbox"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_jobs(company_id,external_id,title,status,role_category) values($1,'1','Engineer','active','backend')`, company); err != nil {
		t.Fatal(err)
	}
	pass, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if err := (&Handler{repo: repo}).dispatchSavedSearch(pass, repo, search, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if n, err := repo.CountSavedSearchHitsSince(ctx, search.ID, time.Unix(0, 0)); err != nil || n != 1 {
		t.Fatalf("saved search failed to deliver: %d, %v", n, err)
	}
}

type failSavedSearchNotificationStore struct{ Store }

func (failSavedSearchNotificationStore) CreateNotification(context.Context, string, string, string, string, *string, *string) (Notification, error) {
	return Notification{}, errors.New("injected notification failure")
}

func TestSavedSearchDrainsBurstWithTiedTimestampsAndDailyCap(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner, company := uuid.NewString(), uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles (id, email, is_anonymous) values ($1::uuid, $2, false)`, owner, owner+"@example.invalid"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values ($1::uuid, 'Cursor Test', $1, 'manual', $1)`, company); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(context.Background(), `delete from public.profiles where id=$1::uuid`, owner)
		_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_companies where id=$1::uuid`, company)
	})
	seen := time.Now().UTC().Add(-time.Minute).Truncate(time.Microsecond)
	remoteSeen := seen.Add(-10 * time.Second)
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_jobs
 (company_id, external_id, title, department, status, role_category, first_seen_at, last_seen_at, location, country, work_mode, remote)
 select $1::uuid, n::text, 'Backend Engineer', 'Engineering', 'active', 'backend',
        case when n <= 50 then $3::timestamptz else $2::timestamptz end, $2,
        case when n <= 50 then 'Austin, TX' else 'Chicago, IL' end, 'United States',
        case when n <= 50 then 'remote' else 'on_site' end, n <= 50
 from generate_series(1, 250) n`, company, seen, remoteSeen); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	includeRemote := true
	filter, _ := json.Marshal(savedFilter{Company: company, Location: "Chicago, IL", IncludeRemote: &includeRemote})
	search, err := repo.CreateSavedSearch(ctx, SavedSearchInput{
		ProfileID: owner, Name: "Backend roles", Filter: filter, Channels: []string{"inbox", "email"},
		Cadence: "instant", Timezone: "UTC", DailyCap: 7, Active: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	start := remoteSeen.Add(-time.Second)
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_saved_searches set cursor_at=$2 where id=$1::uuid`, search.ID, start); err != nil {
		t.Fatal(err)
	}
	h := &Handler{repo: repo}
	err = repo.WithSavedSearchDispatch(ctx, search, func(store Store, searches savedSearchStore, current SavedSearch) error {
		worker := &Handler{repo: failSavedSearchNotificationStore{store}}
		return worker.dispatchOneSavedSearch(ctx, searches, current, time.Now().UTC())
	})
	if err == nil {
		t.Fatal("expected the notification failure")
	}
	var hitsAfterFailure int
	if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_saved_search_hits where search_id=$1::uuid`, search.ID).Scan(&hitsAfterFailure); err != nil || hitsAfterFailure != 0 {
		t.Fatalf("notification failure consumed pending alerts: hits=%d error=%v", hitsAfterFailure, err)
	}
	afterCommitCalls := 0
	err = repo.WithSavedSearchDispatch(ctx, search, func(store Store, searches savedSearchStore, current SavedSearch) error {
		worker := &Handler{repo: store}
		if err := worker.dispatchOneSavedSearch(ctx, searches, current, time.Now().UTC()); err != nil {
			return err
		}
		store.(*savedSearchTxStore).afterCommit = append(store.(*savedSearchTxStore).afterCommit, func() { afterCommitCalls++ })
		return errors.New("injected failure after queuing")
	})
	if err == nil || afterCommitCalls != 0 {
		t.Fatalf("rolled-back batch delivered externally: error=%v callbacks=%d", err, afterCommitCalls)
	}
	var pendingAfterFailure int
	if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.notification_email_outbox where profile_id=$1::uuid`, owner).Scan(&pendingAfterFailure); err != nil || pendingAfterFailure != 0 {
		t.Fatalf("rolled-back digest remained queued: queued=%d error=%v", pendingAfterFailure, err)
	}
	errCh := make(chan error, 2)
	for range 2 {
		go func() { errCh <- h.dispatchSavedSearch(ctx, repo, search, time.Now().UTC()) }()
	}
	for range 2 {
		if err := <-errCh; err != nil {
			t.Fatal(err)
		}
	}
	for pass, want := range []int{7, 207, 250, 250} {
		current, err := repo.GetSavedSearch(ctx, search.ID, owner)
		if err != nil || current == nil {
			t.Fatalf("read cursor: %+v %v", current, err)
		}
		if pass > 0 {
			if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_saved_searches set daily_cap=0 where id=$1::uuid`, search.ID); err != nil {
				t.Fatal(err)
			}
		}
		if err := h.dispatchSavedSearch(ctx, repo, *current, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
		var hits int
		if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_saved_search_hits where search_id=$1::uuid`, search.ID).Scan(&hits); err != nil {
			t.Fatal(err)
		}
		if hits != want {
			t.Fatalf("pass %d: hits=%d, want %d", pass, hits, want)
		}
	}
	// Job matches default to a daily cadence, so the three batches merge into
	// one digest row rather than three emails.
	var queuedEmails int
	if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.notification_email_outbox where profile_id=$1::uuid and event='job_match' and body_text like '%Backend Engineer%'`, owner).Scan(&queuedEmails); err != nil || queuedEmails != 1 {
		t.Fatalf("matching batches were not queued as one daily digest: queued=%d error=%v", queuedEmails, err)
	}
	current, err := repo.GetSavedSearch(ctx, search.ID, owner)
	if err != nil || current == nil || !current.CursorAt.Equal(seen) || current.CursorJobID == "" {
		t.Fatalf("empty pass lost the durable cursor: %+v, error=%v", current, err)
	}
	lastID := current.CursorJobID
	if err := repo.MarkSavedSearchAlerted(ctx, search.ID, start, ""); err != nil {
		t.Fatal(err)
	}
	current, err = repo.GetSavedSearch(ctx, search.ID, owner)
	if err != nil || current == nil || !current.CursorAt.Equal(seen) || current.CursorJobID != lastID {
		t.Fatalf("older worker rewound the cursor: %+v, error=%v", current, err)
	}
	if _, err := db.Pool().Exec(ctx, `delete from linear_job.notification_preferences where profile_id=$1::uuid and event='job_match' and channel='email'`, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.notification_preferences (profile_id, workspace, event, channel, cadence, enabled) values ($1::uuid, 'candidate', 'job_match', 'email', 'off', false)`, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_jobs
 (company_id, external_id, title, status, role_category, location, country, work_mode)
 values ($1::uuid, 'later-role', 'Backend Engineer', 'active', 'backend', 'Chicago, IL', 'United States', 'on_site')`, company); err != nil {
		t.Fatal(err)
	}
	if err := h.dispatchSavedSearch(ctx, repo, *current, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.notification_email_outbox where profile_id=$1::uuid`, owner).Scan(&queuedEmails); err != nil || queuedEmails != 1 {
		t.Fatalf("disabled email preference was ignored: queued=%d error=%v", queuedEmails, err)
	}
}
