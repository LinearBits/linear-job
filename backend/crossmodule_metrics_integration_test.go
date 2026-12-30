package jobhub

import (
	"context"
	"errors"
	"testing"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestCrossModuleFiguresNeedADatabase(t *testing.T) {
	hub := New(Deps{}, Config{})
	if _, err := hub.CareerValue(context.Background(), "40000000-0000-4000-8000-00000000c001"); !errors.Is(err, errNoDatabase) {
		t.Fatalf("CareerValue without a database: %v", err)
	}
	if _, err := hub.DashboardMetrics(context.Background()); !errors.Is(err, errNoDatabase) {
		t.Fatalf("DashboardMetrics without a database: %v", err)
	}
}

// Billing's value prompts count the member's own pipeline and live résumés.
func TestCareerValueCountsOnlyTheMembersLivePipeline(t *testing.T) {
	e := newHubEnv(t)
	const member, other = "40000000-0000-4000-8000-00000000c001", "40000000-0000-4000-8000-00000000c002"
	e.member(t, member, "")
	e.member(t, other, "")
	cleanup := func() {
		for _, id := range []string{member, other} {
			_, _ = e.db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_applications where profile_id = $1::uuid`, id)
			_, _ = e.db.Pool().Exec(context.Background(), `delete from jobs.resumes where owner_profile_id = $1::uuid`, id)
		}
	}
	cleanup()
	t.Cleanup(cleanup)
	for _, row := range []struct{ id, status string }{
		{member, "applied"}, {member, "interviewing"}, {member, "offer"}, {member, "accepted"}, {member, "rejected"},
		{other, "interviewing"},
	} {
		if _, err := e.db.Pool().Exec(e.ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, $2, 'Engineer', 'Metrics Co')`, row.id, row.status); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := e.db.Pool().Exec(e.ctx, `
insert into jobs.resumes (owner_profile_id, title, deleted_at) values
  ($1::uuid, 'Live', null), ($1::uuid, 'Deleted', now()), ($2::uuid, 'Other', null)`, member, other); err != nil {
		t.Fatal(err)
	}
	got, err := e.hub().CareerValue(e.ctx, member)
	if err != nil {
		t.Fatal(err)
	}
	if got.TrackedApplications != 5 || got.Interviewing != 1 || got.Offers != 2 || got.Resumes != 1 {
		t.Fatalf("career value = %+v, want 5 tracked, 1 interviewing, 2 offers, 1 live résumé", got)
	}
}

// The admin dashboard counts tracked boards and visible active jobs.
func TestDashboardMetricsCountDirectEmployersAndPublishedRoles(t *testing.T) {
	e := newHubEnv(t)
	const company = "f2000000-0000-4000-8000-0000000000c1"
	const owner = "f2000000-0000-4000-8000-0000000000c2"
	cleanup := func() {
		_, _ = e.db.Pool().Exec(context.Background(), `delete from jobs.employer_job_postings where organization_id = $1::uuid`, company)
		_, _ = e.db.Pool().Exec(context.Background(), `delete from jobs.employer_organizations where id = $1::uuid`, company)
		_, _ = e.db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_jobs where company_id = $1::uuid`, company)
		_, _ = e.db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_companies where id = $1::uuid`, company)
		_ = jobdb.CleanProfileJobsData(context.Background(), e.db.Pool(), owner)
		_, _ = e.db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, owner)
	}
	cleanup()
	t.Cleanup(cleanup)
	hub := e.hub()
	before, err := hub.DashboardMetrics(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Pool().Exec(e.ctx, `insert into jobs.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'Metrics Co', 'metrics-co-test', 'manual', '')`, company); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Pool().Exec(e.ctx, `insert into identity.users (id) values ($1::uuid)`, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Pool().Exec(e.ctx, `insert into jobs.jobtrace_jobs (company_id, external_id, title, hidden, is_canonical, owner_profile_id) values
  ($1::uuid, 'visible', 'Backend Engineer', false, true, null),
  ($1::uuid, 'hidden', 'Registered Nurse', true, true, null),
  ($1::uuid, 'duplicate', 'Backend Engineer', false, false, null),
  ($1::uuid, 'private', 'Captured role', false, true, $2::uuid)`, company, owner); err != nil {
		t.Fatal(err)
	}
	if legacy, err := hub.DashboardMetrics(e.ctx); err != nil || legacy.Companies != before.Companies || legacy.ActiveJobs != before.ActiveJobs {
		t.Fatalf("retired catalog affected employer metrics: %+v (%v)", legacy, err)
	}
	if _, err := e.db.Exec(e.ctx, `insert into jobs.employer_organizations(id,created_by_profile_id,name,slug) values ($1,$2,'Test Employer','metrics-test-direct')`, company, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Exec(e.ctx, `insert into jobs.employer_job_postings(organization_id,created_by_profile_id,status)
        select $1,$2,s from unnest(array['published','draft','paused','closed']) s`, company, owner); err != nil {
		t.Fatal(err)
	}
	after, err := hub.DashboardMetrics(e.ctx)
	if err != nil || after.Companies != before.Companies+1 || after.ActiveJobs != before.ActiveJobs+1 {
		t.Fatalf("metrics before %+v after %+v (%v), want one more employer and one published job", before, after, err)
	}
}
