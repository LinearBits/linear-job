package jobs

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

func TestPostedHoursAndSalaryBenchmarkAgainstPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	companies := []string{uuid.NewString(), uuid.NewString()}
	for _, id := range companies {
		if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_companies (id,name,slug,ats_provider,board_token) values ($1::uuid,'Benchmark fixture',$1,'greenhouse',$1)`, id); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_jobs where company_id = any($1::uuid[])`, companies)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id = any($1::uuid[])`, companies)
	})
	var target string
	var ids []string
	for i := 0; i < 6; i++ {
		id := uuid.NewString()
		ids = append(ids, id)
		if i == 0 {
			target = id
		}
		if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_jobs
		(id,company_id,external_id,title,apply_url,status,role_category,location,country,salary_currency,salary_min,salary_max,posted_at,first_seen_at)
		values ($1::uuid,$2::uuid,$1,'Backend Engineer','https://example.test/'||$1,'active','backend','Chicago, IL','US','USD',$3,$3,now()-interval '30 minutes',now())`, id, companies[i%2], 100000+i*10000); err != nil {
			t.Fatal(err)
		}
	}
	for _, age := range []string{"2 hours", ""} {
		id := uuid.NewString()
		if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_jobs
		(id,company_id,external_id,title,apply_url,status,role_category,posted_at,first_seen_at)
		values ($1::uuid,$2::uuid,$1,'Older Backend Engineer','https://example.test/'||$1,'active','backend',case when $3='' then null else now()-$3::interval end,now())`, id, companies[0], age); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_job_sources
	(canonical_job_id,source_job_id,source,company_name,external_id,apply_url)
	values ($1::uuid,$2::uuid,'linkedin','Benchmark fixture',$2,'https://example.test/source')`, target, ids[1]); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	page, err := repo.ListJobs(ctx, JobFilter{Company: companies[0], Status: "active", PostedWithinHours: 1, Limit: 30})
	if err != nil || len(page.Jobs) != 3 || page.Total != 3 {
		t.Fatalf("one-hour filter must exclude old and unknown posting dates: rows=%d total=%d err=%v", len(page.Jobs), page.Total, err)
	}
	detail, err := repo.GetJob(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Sources) != 2 || !detail.Sources[0].IsDirectATS || detail.Sources[1].Source != "linkedin" {
		t.Fatalf("expected canonical direct board and public secondary source: %+v", detail.Sources)
	}
	// The detail route places the posting's pay with the comp page's own
	// benchmark; GetJob itself no longer computes it.
	h := &Handler{repo: repo}
	b := h.jobSalaryBenchmark(ctx, detail)
	if b == nil || b.SampleCount != 6 || b.Median == nil || *b.Median != 125000 || b.Currency != "USD" {
		t.Fatalf("expected real same-country/currency market cohort: %+v (role=%q country=%q currency=%q)", b, detail.RoleCategory, detail.Country, detail.SalaryCurrency)
	}
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_jobs set hidden=true where company_id=$1::uuid`, companies[1]); err != nil {
		t.Fatal(err)
	}
	detail, err = repo.GetJob(ctx, target)
	if err != nil || h.jobSalaryBenchmark(ctx, detail) != nil || len(detail.Sources) != 1 {
		t.Fatalf("hidden rows must not satisfy the minimum market sample: detail=%+v err=%v", detail, err)
	}
}
