package ingest

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestLiveAggregatorPollPersistsEveryEnabledSource(t *testing.T) {
	if os.Getenv("LIVE_JOB_SOURCE_TEST") != "1" {
		t.Skip("LIVE_JOB_SOURCE_TEST not enabled")
	}
	databaseURL := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL not configured")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}

	db := database.NewDB(pool)
	sources := loadEnabledAggregatorSources(ctx, db)
	if len(sources) == 0 {
		t.Fatal("expected at least one enabled aggregator source")
	}
	var started time.Time
	if err := pool.QueryRow(ctx, "select clock_timestamp()").Scan(&started); err != nil {
		t.Fatal(err)
	}

	// Production runs the tech-only focus (JOBS_IT_ONLY defaults on).
	previous, settings := ITOnly(), CurrentSettings()
	SetITOnly(true)
	t.Cleanup(func() {
		SetITOnly(previous)
		SetSettings(settings)
	})
	RunAggregatorPoll(ctx, db)

	checked := 0
	for _, configured := range sources {
		source := configured.Source
		if !configured.due(started) || len(MissingSourceCredentials(source)) > 0 {
			continue
		}
		checked++
		var (
			lastJobCount, lastKept, lastSkipped int
			lastError                           string
			persistedJobs                       int
		)
		if err := pool.QueryRow(ctx, `
			select last_job_count, last_kept_count, last_skipped_count, last_error
			from linear_job.jobtrace_source_config
			where source = $1 and enabled and last_succeeded_at >= $2
		`, source, started).Scan(&lastJobCount, &lastKept, &lastSkipped, &lastError); err != nil {
			t.Fatalf("source %s health: %v", source, err)
		}
		if err := pool.QueryRow(ctx, `
			select count(*)
			from linear_job.jobtrace_jobs jobs
			join linear_job.jobtrace_companies companies on companies.id = jobs.company_id
			where companies.ats_provider = $1 and jobs.status = 'active'
		`, source).Scan(&persistedJobs); err != nil {
			t.Fatalf("source %s persisted jobs: %v", source, err)
		}
		t.Logf("%-22s fetched=%d kept=%d skipped=%d persisted=%d", source, lastJobCount, lastKept, lastSkipped, persistedJobs)
		// A feed outside the market can keep nothing; what it keeps must land.
		if lastJobCount == 0 || lastError != "" || lastKept+lastSkipped != lastJobCount || (lastKept > 0 && persistedJobs == 0) {
			t.Fatalf("source %s health=(jobs:%d kept:%d skipped:%d error:%q) persisted=%d", source, lastJobCount, lastKept, lastSkipped, lastError, persistedJobs)
		}
	}
	if checked == 0 {
		t.Skip("no enabled aggregator with available credentials was due for a poll")
	}
	var discovered int
	if err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_companies where discovered_from <> ''`).Scan(&discovered); err != nil {
		t.Fatal(err)
	}
	t.Logf("boards discovered from feed links: %d", discovered)
}
