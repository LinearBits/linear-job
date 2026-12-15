package ingest

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/jackc/pgx/v5/pgxpool"
)

func migratedTestDB(t *testing.T) (*database.DB, *pgxpool.Pool) {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	return database.NewDB(pool), pool
}

func TestIngestSettingsRoundTrip(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	original, err := LoadSettings(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = SaveSettings(context.Background(), db, original, "")
	})
	if original.Market != MarketGlobal || len(original.RoleCategories) != len(roles.ITCategories) || !original.AutoDiscoverBoards {
		t.Fatalf("seeded settings = %+v, want the global market, every tech category and discovery on", original)
	}
	saved, err := SaveSettings(ctx, db, Settings{Market: MarketGlobal, RoleCategories: []roles.Category{roles.Data, roles.Backend}}, "")
	if err != nil {
		t.Fatal(err)
	}
	loaded, err := LoadSettings(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Market != MarketGlobal || loaded.AutoDiscoverBoards || len(loaded.RoleCategories) != 2 ||
		loaded.RoleCategories[0] != roles.Backend || loaded.RoleCategories[1] != roles.Data {
		t.Fatalf("loaded = %+v, saved = %+v", loaded, saved)
	}
	if CurrentSettings().Market != MarketGlobal {
		t.Fatal("saving must install the policy for the next pass")
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_ingest_settings set role_categories = '{}'`); err == nil {
		t.Fatal("the table must refuse an empty category list")
	}
}

func TestDiscoverBoardsRegistersAndPausesFailingBoards(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	cleanup := func() {
		_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_companies where discovered_from = 'test_feed' or slug in ('discover-co-test', 'discover-co-test-lever')`)
		_, _ = pool.Exec(context.Background(), `update linear_job.jobtrace_source_config set enabled = true where source = 'breezy'`)
	}
	cleanup()
	t.Cleanup(cleanup)
	withITOnly(t, true)
	withSettings(t, DefaultSettings())

	// A curated row already owns the plain slug: discovery falls back.
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_companies (name, slug, ats_provider, board_token)
values ('Discover Co Test', 'discover-co-test', 'greenhouse', 'discover-co-curated')`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set enabled = false where source = 'breezy'`); err != nil {
		t.Fatal(err)
	}
	if !DisabledATSProviders(ctx, db)["breezy"] {
		t.Fatal("a switched-off provider must read as disabled")
	}
	jobs := []CompanyJob{
		{CompanyName: "Discover Co Test", Job: RawJob{Title: "Backend Engineer", Location: "Austin, TX", ApplyURL: "https://jobs.lever.co/discover-co-test-board/1"}},
		{CompanyName: "Discover Co Test", Job: RawJob{Title: "Data Engineer", Location: "Austin, TX", ApplyURL: "https://jobs.lever.co/discover-co-test-board/2"}},
		{CompanyName: "Known", Job: RawJob{Title: "Backend Engineer", Location: "Austin, TX", ApplyURL: "https://boards.greenhouse.io/DISCOVER-CO-CURATED/jobs/3"}},
		{CompanyName: "Paused", Job: RawJob{Title: "Backend Engineer", Location: "Austin, TX", ApplyURL: "https://pausedco.breezy.hr/p/4"}},
	}
	if added := DiscoverBoards(ctx, db, "test_feed", jobs); added != 1 {
		t.Fatalf("added = %d, want only the new Lever board", added)
	}
	var (
		id, slug, provider, token string
		pollEnabled, autoCreated  bool
	)
	if err := pool.QueryRow(ctx, `select id::text, slug, ats_provider, board_token, poll_enabled, auto_created
from linear_job.jobtrace_companies where discovered_from = 'test_feed'`).Scan(&id, &slug, &provider, &token, &pollEnabled, &autoCreated); err != nil {
		t.Fatal(err)
	}
	if slug != "discover-co-test-lever" || provider != "lever" || token != "discover-co-test-board" || !pollEnabled || autoCreated {
		t.Fatalf("discovered row = %s %s %s poll=%v auto=%v", slug, provider, token, pollEnabled, autoCreated)
	}
	if again := DiscoverBoards(ctx, db, "test_feed", jobs); again != 0 {
		t.Fatalf("a known board must not be registered twice (added %d)", again)
	}

	for i := 0; i < discoveredBoardFailureLimit; i++ {
		recordPollHealth(ctx, db, id, errors.New("HTTP 404"))
	}
	if err := pool.QueryRow(ctx, `select poll_enabled from linear_job.jobtrace_companies where id = $1::uuid`, id).Scan(&pollEnabled); err != nil {
		t.Fatal(err)
	}
	if pollEnabled {
		t.Fatal("a discovered board must stop polling after repeated failures")
	}
}

func TestSourceConfigRecordsYieldAndPacing(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	var before struct {
		kept, skipped, fetched int32
	}
	if err := pool.QueryRow(ctx, `select last_kept_count, last_skipped_count, last_job_count
from linear_job.jobtrace_source_config where source = 'jobspresso'`).Scan(&before.kept, &before.skipped, &before.fetched); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `update linear_job.jobtrace_source_config
set last_kept_count = $1, last_skipped_count = $2, last_job_count = $3 where source = 'jobspresso'`, before.kept, before.skipped, before.fetched)
	})
	recordSourceSuccess(ctx, db, "jobspresso", 10, FilterStats{Fetched: 10, Kept: 4, OutOfMarket: 5, NotTech: 1})
	var kept, skipped, fetched, interval int32
	if err := pool.QueryRow(ctx, `select last_kept_count, last_skipped_count, last_job_count, poll_interval_minutes
from linear_job.jobtrace_source_config where source = 'jobspresso'`).Scan(&kept, &skipped, &fetched, &interval); err != nil {
		t.Fatal(err)
	}
	if kept != 4 || skipped != 6 || fetched != 10 || interval != 120 {
		t.Fatalf("yield = kept %d skipped %d fetched %d interval %d", kept, skipped, fetched, interval)
	}
	var feeds, providers int
	if err := pool.QueryRow(ctx, `select count(*) filter (where kind = 'aggregator'), count(*) filter (where kind = 'ats')
from linear_job.jobtrace_source_config`).Scan(&feeds, &providers); err != nil {
		t.Fatal(err)
	}
	if feeds < len(aggregatorSources) || providers != len(ATSProviders) {
		t.Fatalf("seeded rows: %d feeds (want >= %d), %d providers (want %d)", feeds, len(aggregatorSources), providers, len(ATSProviders))
	}
	for _, source := range aggregatorSources {
		var exists bool
		if err := pool.QueryRow(ctx, `select exists(select 1 from linear_job.jobtrace_source_config where source = $1)`, source).Scan(&exists); err != nil || !exists {
			t.Errorf("feed %q has no config row", source)
		}
	}
}

func TestExpireUnseenJobsOnlyWhileTheSourceIsAlive(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		liveBoard    = "e1000000-0000-4000-8000-000000000001"
		deadBoard    = "e1000000-0000-4000-8000-000000000002"
		feedCo       = "e1000000-0000-4000-8000-000000000003"
		employerCo   = "e1000000-0000-4000-8000-000000000004"
		cappedBoard  = "e1000000-0000-4000-8000-000000000005"
		cappedFeedCo = "e1000000-0000-4000-8000-000000000006"
		brokenFeedCo = "e1000000-0000-4000-8000-000000000007"
	)
	ids := []string{liveBoard, deadBoard, feedCo, employerCo, cappedBoard, cappedFeedCo, brokenFeedCo}
	type feedRow struct {
		source    string
		succeeded any
		count     int
		cap       int
	}
	feeds := []*feedRow{{source: "workingnomads"}, {source: "jobspresso"}, {source: "landingjobs"}}
	for _, f := range feeds {
		if err := pool.QueryRow(ctx, `select last_succeeded_at, last_job_count, fetch_cap from linear_job.jobtrace_source_config where source = $1`, f.source).Scan(&f.succeeded, &f.count, &f.cap); err != nil {
			t.Fatal(err)
		}
	}
	cleanup := func() {
		bg := context.Background()
		for _, id := range ids {
			_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_events where job_id in (select id from linear_job.jobtrace_jobs where company_id = $1::uuid)`, id)
			_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, id)
			_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, id)
		}
		for _, f := range feeds {
			_, _ = pool.Exec(bg, `update linear_job.jobtrace_source_config set last_succeeded_at = $2, last_job_count = $3, fetch_cap = $4 where source = $1`, f.source, f.succeeded, f.count, f.cap)
		}
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, auto_created, last_polled_at)
values ($1::uuid, 'Live Board', 'expire-live-board-test', 'greenhouse', 'expire-live-test', false, now()),
       ($2::uuid, 'Dead Board', 'expire-dead-board-test', 'greenhouse', 'expire-dead-test', false, now() - interval '10 days'),
       ($3::uuid, 'Feed Co', 'workingnomads-expire-feed-test', 'workingnomads', '', true, now() - interval '30 days'),
       ($4::uuid, 'Employer Co', 'expire-employer-test', 'manual', 'expire-employer-test', false, null),
       ($5::uuid, 'Capped Board', 'expire-capped-board-test', 'workday', 'capped.wd1/Careers', false, now()),
       ($6::uuid, 'Capped Feed Co', 'jobspresso-expire-capped-test', 'jobspresso', '', true, now() - interval '30 days'),
       ($7::uuid, 'Broken Feed Co', 'landingjobs-expire-broken-test', 'landingjobs', '', true, now() - interval '30 days')`,
		liveBoard, deadBoard, feedCo, employerCo, cappedBoard, cappedFeedCo, brokenFeedCo); err != nil {
		t.Fatal(err)
	}
	// workingnomads: alive, under its cap. jobspresso: alive, filled its cap.
	// landingjobs: "succeeds" but fetched nothing (a broken parser).
	if _, err := pool.Exec(ctx, `
update linear_job.jobtrace_source_config set last_succeeded_at = now(),
  last_job_count = case source when 'workingnomads' then 30 when 'jobspresso' then 100 else 0 end,
  fetch_cap = 100
where source in ('workingnomads', 'jobspresso', 'landingjobs')`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_jobs (company_id, external_id, title, last_seen_at)
values ($1::uuid, 'old', 'Backend Engineer', now() - interval '30 days'),
       ($1::uuid, 'fresh', 'Backend Engineer', now() - interval '2 days'),
       ($2::uuid, 'old', 'Backend Engineer', now() - interval '30 days'),
       ($3::uuid, 'old', 'Backend Engineer', now() - interval '30 days'),
       ($4::uuid, 'old', 'Backend Engineer', now() - interval '90 days'),
       ($5::uuid, 'month', 'Backend Engineer', now() - interval '30 days'),
       ($5::uuid, 'quarter', 'Backend Engineer', now() - interval '70 days'),
       ($6::uuid, 'month', 'Backend Engineer', now() - interval '30 days'),
       ($6::uuid, 'quarter', 'Backend Engineer', now() - interval '70 days'),
       ($7::uuid, 'old', 'Backend Engineer', now() - interval '30 days')`,
		liveBoard, deadBoard, feedCo, employerCo, cappedBoard, cappedFeedCo, brokenFeedCo); err != nil {
		t.Fatal(err)
	}
	if _, err := ExpireUnseenJobs(ctx, db, 21); err != nil {
		t.Fatal(err)
	}
	rows, err := pool.Query(ctx, `
select c.slug || '/' || j.external_id, j.status,
       exists(select 1 from linear_job.jobtrace_events e where e.job_id = j.id and e.kind = 'disappeared')
from linear_job.jobtrace_jobs j join linear_job.jobtrace_companies c on c.id = j.company_id
where c.id = any($1::uuid[])`, ids)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	got := map[string]string{}
	for rows.Next() {
		var key, status string
		var event bool
		if err := rows.Scan(&key, &status, &event); err != nil {
			t.Fatal(err)
		}
		if event {
			status += "+event"
		}
		got[key] = status
	}
	want := map[string]string{
		"expire-live-board-test/old":            "gone+event",
		"expire-live-board-test/fresh":          "active",
		"expire-dead-board-test/old":            "active",
		"workingnomads-expire-feed-test/old":    "gone+event",
		"expire-employer-test/old":              "active",
		"expire-capped-board-test/month":        "active",
		"expire-capped-board-test/quarter":      "gone+event",
		"jobspresso-expire-capped-test/month":   "active",
		"jobspresso-expire-capped-test/quarter": "gone+event",
		"landingjobs-expire-broken-test/old":    "active",
	}
	for key, status := range want {
		if got[key] != status {
			t.Errorf("%s = %q, want %q (all: %v)", key, got[key], status, got)
		}
	}
}

func TestBoardSweepLockKeepsSweepsApart(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	holder, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer holder.Release()
	if _, err := holder.Exec(ctx, `select pg_advisory_lock($1)`, boardSweepLockKey); err != nil {
		t.Fatal(err)
	}
	if !BoardSweepBusy(ctx, db) {
		t.Fatal("a held sweep lock must read as busy")
	}
	ran := false
	if withBoardSweepLock(ctx, db, func() { ran = true }) || ran {
		t.Fatal("a second sweep must not run while the lock is held")
	}
	if _, err := holder.Exec(ctx, `select pg_advisory_unlock($1)`, boardSweepLockKey); err != nil {
		t.Fatal(err)
	}
	if BoardSweepBusy(ctx, db) {
		t.Fatal("the lock was released")
	}
	if !withBoardSweepLock(ctx, db, func() { ran = true }) || !ran {
		t.Fatal("a sweep runs once the lock is free")
	}
	if BoardSweepBusy(ctx, db) {
		t.Fatal("the sweep must release its lock")
	}
}

func TestScheduledFeedPollStandsDownWhenAnotherPollJustRan(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	var before any
	if err := pool.QueryRow(ctx, `select last_polled_at from linear_job.jobtrace_source_config where source = 'workingnomads'`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `update linear_job.jobtrace_source_config set last_polled_at = $1 where source = 'workingnomads'`, before)
	})
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set last_polled_at = now() where source = 'workingnomads'`); err != nil {
		t.Fatal(err)
	}
	useRoutedFixtures(t, map[string]string{}) // any request fails the test
	stale := enabledSource{Source: "workingnomads", Cap: 10, Interval: 2 * time.Hour, LastPolledAt: time.Now().Add(-3 * time.Hour)}
	pollAggregatorSource(ctx, db, stale, false)
}

func TestBoardSweepSkipsPausedProvidersAndSinksFailingBoards(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		failing = "e2000000-0000-4000-8000-000000000001"
		fresh   = "e2000000-0000-4000-8000-000000000002"
		paused  = "e2000000-0000-4000-8000-000000000003"
	)
	ids := []string{failing, fresh, paused}
	cleanup := func() {
		bg := context.Background()
		for _, id := range ids {
			_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, id)
		}
		_, _ = pool.Exec(bg, `update linear_job.jobtrace_source_config set enabled = true, last_error = '' where source in ('gem', 'rippling')`)
	}
	cleanup()
	t.Cleanup(cleanup)
	// Push every other board behind these three so the batch is ours.
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, last_polled_at, last_attempted_at)
values ($1::uuid, 'Failing', 'sweep-failing-test', 'rippling', 'sweep-failing-test', null, now()),
       ($2::uuid, 'Fresh', 'sweep-fresh-test', 'rippling', 'sweep-fresh-test', null, null),
       ($3::uuid, 'Paused', 'sweep-paused-test', 'gem', 'sweep-paused-test', null, null)`, failing, fresh, paused); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set enabled = false where source = 'gem'`); err != nil {
		t.Fatal(err)
	}
	rows, err := db.Q.ListJobtraceCompaniesForPoll(ctx, 5000)
	if err != nil {
		t.Fatal(err)
	}
	position := map[string]int{}
	for i, row := range rows {
		position[row.ID] = i + 1
	}
	if position[paused] != 0 {
		t.Fatal("a board on a paused provider must not enter the sweep")
	}
	if position[fresh] == 0 || position[failing] == 0 || position[fresh] > position[failing] {
		t.Fatalf("a never-tried board must come before one that just failed: fresh=%d failing=%d", position[fresh], position[failing])
	}

	recordProviderHealth(ctx, db, map[string]*providerTally{
		"rippling": {ok: 0, failed: 2, lastError: "HTTP 404"},
		"gem":      {ok: 3, failed: 1, lastError: "HTTP 500"},
	})
	var ripplingError, gemError string
	var gemSucceeded bool
	if err := pool.QueryRow(ctx, `select last_error from linear_job.jobtrace_source_config where source = 'rippling'`).Scan(&ripplingError); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `select last_error, last_succeeded_at > now() - interval '1 minute' from linear_job.jobtrace_source_config where source = 'gem'`).Scan(&gemError, &gemSucceeded); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(ripplingError, "all 2 boards") || gemError != "" || !gemSucceeded {
		t.Fatalf("provider health: rippling=%q gem=%q succeeded=%v", ripplingError, gemError, gemSucceeded)
	}
}

// A failed read of the provider switches used to answer "none disabled", so a
// database blip polled every provider an operator had switched off.
func TestDisabledATSProvidersKeepsTheLastSwitchesWhenTheReadFails(t *testing.T) {
	lastDisabledATS.Lock()
	saved := lastDisabledATS.set
	lastDisabledATS.set = nil
	lastDisabledATS.Unlock()
	t.Cleanup(func() {
		lastDisabledATS.Lock()
		lastDisabledATS.set = saved
		lastDisabledATS.Unlock()
	})
	readFailed := errors.New("connection refused")

	if got := rememberDisabledATS(nil, readFailed); len(got) != 0 {
		t.Fatalf("before any read the switches must fail open, got %v", got)
	}
	if got := rememberDisabledATS(map[string]bool{"breezy": true}, nil); !got["breezy"] {
		t.Fatalf("a successful read must be answered: %v", got)
	}
	got := rememberDisabledATS(nil, readFailed)
	if !got["breezy"] {
		t.Fatalf("a failed read must answer the last switches read, got %v", got)
	}
	got["lever"] = true
	if again := rememberDisabledATS(nil, readFailed); again["lever"] {
		t.Fatal("a caller's change leaked into the remembered switches")
	}
	if got := rememberDisabledATS(map[string]bool{}, nil); len(got) != 0 {
		t.Fatalf("re-enabling every provider must be remembered too, got %v", got)
	}
}

func TestDisabledATSProvidersSurvivesAnUnreadableDatabasePostgres(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	cleanup := func() {
		_, _ = pool.Exec(context.Background(), `update linear_job.jobtrace_source_config set enabled = true where source = 'breezy'`)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set enabled = false where source = 'breezy'`); err != nil {
		t.Fatal(err)
	}
	if !DisabledATSProviders(ctx, db)["breezy"] {
		t.Fatal("a switched-off provider must read as disabled")
	}
	broken, err := pgxpool.New(ctx, os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	broken.Close()
	if !DisabledATSProviders(ctx, database.NewDB(broken))["breezy"] {
		t.Fatal("an unreadable database re-enabled a switched-off provider")
	}
}
