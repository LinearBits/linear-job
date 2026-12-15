//go:build feedintegration

package ingest

import (
	"encoding/json"
	"net/http"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type pollFixture struct {
	Source     string
	ExternalID string
	Body       json.RawMessage
}

func TestProviderPersistence(t *testing.T) {
	cfg, err := pgxpool.ParseConfig(os.Getenv("TEST_DATABASE_URL"))
	if err != nil || cfg.ConnConfig.Host != "127.0.0.1" || len(cfg.ConnConfig.Fallbacks) != 0 || cfg.ConnConfig.Database != "linear_job_feed_test" || cfg.ConnConfig.User != "feed_test" {
		t.Fatal("use make test-feeds to start a disposable local database")
	}
	db, pool := migratedTestDB(t)
	ctx := t.Context()
	raw, err := os.ReadFile("testdata/provider_poll.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures map[string]pollFixture
	if err := json.Unmarshal(raw, &fixtures); err != nil {
		t.Fatal(err)
	}
	boards := map[string]string{"workday": "acme.wd5/External", "eightfold": "acme.eightfold.ai/acme.com"}
	if len(fixtures) != 13 {
		t.Fatalf("expected 13 providers, got %d", len(fixtures))
	}
	var requested sync.Map
	routeFixtureResponses(t, func(req *http.Request) (int, string, string) {
		fixture, ok := fixtures[req.URL.Host+req.URL.Path]
		if !ok {
			t.Errorf("no local response for %s", req.URL.Host)
			return http.StatusNotFound, "application/json", "{}"
		}
		requested.Store(fixture.Source, true)
		return http.StatusOK, "application/json", string(fixture.Body)
	})
	withITOnly(t, true)
	withSettings(t, CurrentSettings())
	t.Setenv("ADZUNA_COUNTRY", "us")
	var feeds []string
	companyIDs := map[string]string{}
	for _, fixture := range fixtures {
		name := fixture.Source
		for _, k := range SourceCredentialEnv(name) {
			t.Setenv(k, "local-fixture")
		}
		if token, ok := boards[name]; ok {
			var id string
			err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token)
        values($1,$2,$3,$4) returning id::text`, name+" Fixture", "lab-"+name, name, token).Scan(&id)
			if err != nil {
				t.Fatal(err)
			}
			companyIDs[name] = id
		} else {
			feeds = append(feeds, name)
		}
	}
	t.Setenv("USAJOBS_USER_AGENT", "feed@example.test")
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set enabled=(source=any($1::text[])), fetch_cap=2
    where kind='aggregator'`, feeds); err != nil {
		t.Fatal(err)
	}

	jobIDs := map[string]string{}
	for trial := 1; trial <= 2; trial++ {
		if trial > 1 {
			if _, err := pool.Exec(ctx, `update linear_job.jobtrace_source_config set last_polled_at=now()-interval '30 days'
          where kind='aggregator' and enabled`); err != nil {
				t.Fatal(err)
			}
		}
		var started time.Time
		if err := pool.QueryRow(ctx, "select clock_timestamp()").Scan(&started); err != nil {
			t.Fatal(err)
		}
		requested.Clear()
		RunAggregatorPoll(ctx, db)
		for name, token := range boards {
			if err := ProcessCompany(ctx, db, companyIDs[name], name, token); err != nil {
				t.Fatalf("%s: %v", name, err)
			}
		}
		for _, r := range fixtures {
			name := r.Source
			if _, ok := requested.Load(name); !ok {
				t.Errorf("no request for %s on poll %d", name, trial)
			}
			if _, ok := boards[name]; !ok {
				var healthy bool
				err := pool.QueryRow(ctx, `select coalesce(last_succeeded_at >= $1 and last_error='' and last_job_count=1
            and last_kept_count=1 and last_skipped_count=0,false)
            from linear_job.jobtrace_source_config where source=$2`, started, name).Scan(&healthy)
				if err != nil || !healthy {
					t.Errorf("%s poll %d did not record one successful import (query error %v)", name, trial, err)
				}
			}
			var id string
			err := pool.QueryRow(ctx, `select j.id::text from linear_job.jobtrace_jobs j
        join linear_job.jobtrace_companies c on c.id=j.company_id
        where c.ats_provider=$1 and j.external_id=$2 and j.title='Senior Backend Software Engineer'
          and j.status='active' and j.apply_url<>'' and c.name like '%Fixture'`, name, r.ExternalID).Scan(&id)
			if err != nil {
				t.Errorf("%s missing active job %s on poll %d: %v", name, r.ExternalID, trial, err)
				continue
			}
			if trial > 1 && jobIDs[name] != id {
				t.Errorf("%s job identity changed", name)
			}
			jobIDs[name] = id
		}
		var count int
		if err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_jobs`).Scan(&count); err != nil || count != len(fixtures) {
			t.Fatalf("poll %d got %d jobs, expected %d (query error %v)", trial, count, len(fixtures), err)
		}
		t.Logf("poll %d checked %d feeds and %d ATS boards, %d unique rows", trial, len(feeds), len(boards), count)
	}
}
