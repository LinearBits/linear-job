package jobs

import (
	"context"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type sharedMemoryFailure struct {
	postgres.DBTX
	failed atomic.Bool
}

func (d *sharedMemoryFailure) Query(ctx context.Context, sql string, args ...interface{}) (pgx.Rows, error) {
	if strings.Contains(sql, "-- name: ListJobtraceJobs :many") && d.failed.CompareAndSwap(false, true) {
		return nil, &pgconn.PgError{Code: "53100", Message: "could not resize shared memory segment: No space left on device"}
	}
	return d.DBTX.Query(ctx, sql, args...)
}

func TestCatalogRecentFirstAndSharedMemoryRecovery(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	company := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_companies (id,name,slug,ats_provider,board_token)
values ($1::uuid,'Recent audit',$1,'greenhouse',$1)`, company); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_jobs where company_id=$1::uuid`, company)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1::uuid`, company)
	})
	const recentTitle = "Java Backend Engineer"
	for _, row := range []struct{ id, title, age string }{
		{"old", "Java Java Java Backend Engineer", "80 days"},
		{"recent", recentTitle, "1 day"},
		{"unknown", "Java Backend Developer", ""},
	} {
		if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_jobs
(company_id,external_id,title,apply_url,status,role_category,posted_at,first_seen_at)
values ($1::uuid,$2,$3,'https://example.test/'||$2,'active','backend',
case when $4='' then null else now()-$4::interval end,now()-interval '90 days')`, company, row.id, row.title, row.age); err != nil {
			t.Fatal(err)
		}
	}
	repo := NewRepository(db)
	filter := JobFilter{Company: company, Status: "active", Q: "Java", Sort: "relevance", Limit: 30}
	for _, sort := range []string{"relevance", "fresh", "posted", "salary", "company"} {
		filter.Sort = sort
		page, err := repo.ListJobs(ctx, filter)
		if err != nil || len(page.Jobs) != 3 || page.Jobs[0].Title != recentTitle {
			t.Fatalf("sort %s: recent role must lead: %+v, %v", sort, page, err)
		}
	}
	filter.PostedWithinDays = 14
	db.Q = postgres.New(&sharedMemoryFailure{DBTX: db.Pool()})
	page, err := repo.ListJobs(ctx, filter)
	if err != nil || page.Total != 1 || len(page.Jobs) != 1 || page.Jobs[0].Title != recentTitle || page.Facets == nil || page.RoleCounts["backend"] != 1 {
		t.Fatalf("recovery must return the filtered page and aggregates: %+v, %v", page, err)
	}
}
