package jobhub

import (
	"context"
	"testing"
)

func TestLinkOwnershipReadsTheJobsPipeline(t *testing.T) {
	env := newHubEnv(t)
	const (
		owner       = "e1000000-0000-4000-8000-000000000001"
		stranger    = "e1000000-0000-4000-8000-000000000002"
		company     = "e1000000-0000-4000-8000-0000000000c1"
		job         = "e1000000-0000-4000-8000-0000000000f1"
		application = "e1000000-0000-4000-8000-0000000000a1"
	)
	env.member(t, owner, "")
	env.member(t, stranger, "")
	cleanup := func() {
		ctx := context.Background()
		_, _ = env.db.Pool().Exec(ctx, `delete from linear_job.jobtrace_applications where id = $1::uuid`, application)
		_, _ = env.db.Pool().Exec(ctx, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
		_, _ = env.db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
	}
	cleanup()
	t.Cleanup(cleanup)
	for _, sql := range []string{
		`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values ('` + company + `', 'Link Co', 'link-co-test', 'manual', '')`,
		`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title) values ('` + job + `', '` + company + `', 'link-job', 'Backend Engineer')`,
		`insert into linear_job.jobtrace_applications (id, profile_id, job_id, status) values ('` + application + `', '` + owner + `', '` + job + `', 'applied')`,
	} {
		if _, err := env.db.Pool().Exec(env.ctx, sql); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	links := LinkOwnership{DB: env.db}
	for _, tc := range []struct {
		name     string
		check    func(string, string) (bool, error)
		owner    string
		resource string
		want     bool
	}{
		{"own application", func(o, r string) (bool, error) { return links.OwnsApplication(env.ctx, o, r) }, owner, application, true},
		{"someone else's application", func(o, r string) (bool, error) { return links.OwnsApplication(env.ctx, o, r) }, stranger, application, false},
		{"tracked job", func(o, r string) (bool, error) { return links.OwnsJob(env.ctx, o, r) }, owner, job, true},
		{"untracked job", func(o, r string) (bool, error) { return links.OwnsJob(env.ctx, o, r) }, stranger, job, false},
		{"malformed id", func(o, r string) (bool, error) { return links.OwnsJob(env.ctx, o, r) }, owner, "not-a-uuid", false},
	} {
		got, err := tc.check(tc.owner, tc.resource)
		if err != nil || got != tc.want {
			t.Errorf("%s = %v, %v; want %v", tc.name, got, err, tc.want)
		}
	}
}
