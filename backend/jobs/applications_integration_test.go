package jobs

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestApplicationHistory(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner, other, id := uuid.NewString(), uuid.NewString(), uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1), ($2)`, owner, other); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(ctx, db.Pool(), owner)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id in ($1,$2)`, owner, other)
	})
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applications
		(id,profile_id,status,job_title,pipeline_activity_at,next_follow_up_at)
		values ($1,$2,'saved','Old',now() - interval '61 days',null),
		(gen_random_uuid(),$2,'saved','Reminder',now() - interval '61 days',now() + interval '1 day'),
		(gen_random_uuid(),$2,'rejected','Rejected',now(),null),
		(gen_random_uuid(),$2,'interviewing','Interview',now() - interval '61 days',null)`, id, owner); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	counts, err := repo.ApplicationStats(ctx, owner)
	if err != nil || counts.Total != 4 || counts.History["saved"] != 1 || counts.History["rejected"] != 1 || counts.History["interviewing"] != 0 {
		t.Fatalf("history counts: %+v, %v", counts, err)
	}
	original, err := repo.GetApplication(ctx, id, owner)
	if err != nil || original.HistoryReason != "old" {
		t.Fatalf("old role: %+v, %v", original, err)
	}
	archive := true
	if app, err := repo.UpdateApplication(ctx, id, other, ApplicationUpdate{Archived: &archive}); err != nil || app != nil {
		t.Fatalf("cross-account archive: %+v, %v", app, err)
	}
	app, err := repo.UpdateApplication(ctx, id, owner, ApplicationUpdate{Archived: &archive, ExpectedUpdatedAt: &original.UpdatedAt})
	if err != nil || app.HistoryReason != "archived" || app.Status != "saved" {
		t.Fatalf("archive: %+v, %v", app, err)
	}
	restore := false
	app, err = repo.UpdateApplication(ctx, id, owner, ApplicationUpdate{Archived: &restore})
	if err != nil || app.HistoryReason != "" || !app.PipelineActivityAt.Equal(*original.PipelineActivityAt) {
		t.Fatalf("restore: %+v, %v", app, err)
	}
	if _, err := repo.UpdateApplication(ctx, id, owner, ApplicationUpdate{Archived: &archive}); err != nil {
		t.Fatal(err)
	}
	status := "applied"
	app, err = repo.UpdateApplication(ctx, id, owner, ApplicationUpdate{Status: &status})
	if err != nil || app.HistoryReason != "" || app.AppliedAt == nil {
		t.Fatalf("stage change: %+v, %v", app, err)
	}
}

func TestApplicationUpdateRejectsStaleVersion(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	profileID, applicationID := uuid.NewString(), uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	})
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applications
(id, profile_id, status, job_title, notes, updated_at) values ($1::uuid, $2::uuid, 'applied', 'Test role', 'Original note', now() - interval '1 minute')`, applicationID, profileID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	original, err := repo.GetApplication(ctx, applicationID, profileID)
	if err != nil || original == nil {
		t.Fatalf("read original application: %+v, %v", original, err)
	}
	newerNote := "Someone edited these notes"
	newer, err := repo.UpdateApplication(ctx, applicationID, profileID, ApplicationUpdate{Notes: &newerNote})
	if err != nil || newer == nil {
		t.Fatalf("save newer notes: %+v, %v", newer, err)
	}
	staleNote := "Original note\n\nGuest note"
	if _, err := repo.UpdateApplication(ctx, applicationID, profileID, ApplicationUpdate{Notes: &staleNote, ExpectedUpdatedAt: &original.UpdatedAt}); !errors.Is(err, errApplicationVersionConflict) {
		t.Fatalf("stale update error = %v, want version conflict", err)
	}
	mergedNote := newerNote + "\n\nGuest note"
	merged, err := repo.UpdateApplication(ctx, applicationID, profileID, ApplicationUpdate{Notes: &mergedNote, ExpectedUpdatedAt: &newer.UpdatedAt})
	if err != nil || merged == nil || merged.Notes != mergedNote {
		t.Fatalf("merge against current version: %+v, %v", merged, err)
	}
}

func TestMailApplicationOutcomesNeverRegressOrReopenPipeline(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner, other := uuid.NewString(), uuid.NewString()
	for _, id := range []string{owner, other} {
		if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner, other)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = any($1::uuid[])`, []string{owner, other})
	})
	repo := NewRepository(db)
	for _, tc := range []struct{ current, next, want string }{
		{"saved", "applied", "applied"},
		{"applied", "interviewing", "interviewing"},
		{"interviewing", "offer", "offer"},
		{"applied", "rejected", "rejected"},
		{"interviewing", "applied", "interviewing"},
		{"offer", "rejected", "offer"},
		{"rejected", "offer", "rejected"},
		{"withdrawn", "interviewing", "withdrawn"},
	} {
		id := uuid.NewString()
		if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applications (id, profile_id, status, job_title) values ($1::uuid, $2::uuid, $3, 'Mail outcome test')`, id, owner, tc.current); err != nil {
			t.Fatal(err)
		}
		if _, err := repo.AdvanceApplicationFromMail(ctx, id, other, tc.next); err != nil {
			t.Fatal(err)
		}
		before, err := repo.GetApplication(ctx, id, owner)
		if err != nil || before == nil || before.Status != tc.current {
			t.Fatalf("other owner changed application: %+v, %v", before, err)
		}
		if _, err := repo.AdvanceApplicationFromMail(ctx, id, owner, tc.next); err != nil {
			t.Fatal(err)
		}
		got, err := repo.GetApplication(ctx, id, owner)
		if err != nil || got == nil || got.Status != tc.want {
			t.Fatalf("%s -> %s: got %+v, err %v, want %s", tc.current, tc.next, got, err, tc.want)
		}
		// A move from mail lands on the timeline with the stage it left; a
		// refused move writes nothing.
		var from, note string
		err = db.Pool().QueryRow(ctx, `select from_status, note from jobs.jobtrace_application_events where application_id=$1::uuid and kind='stage_change'`, id).Scan(&from, &note)
		if moved := tc.want != tc.current; moved {
			if err != nil || from != tc.current || !strings.HasSuffix(note, "from mail") {
				t.Fatalf("%s -> %s: event from=%q note=%q err=%v", tc.current, tc.next, from, note, err)
			}
		} else if err == nil {
			t.Fatalf("%s -> %s: a refused move wrote an event", tc.current, tc.next)
		}
	}
}

func TestListApplicationsStatusFilterAcrossOlderPages(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}()
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, updated_at)
select $1::uuid, 'applied', 'Recent role ' || n, now() - n * interval '1 minute'
from generate_series(1, 100) n`, profileID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, updated_at)
select $1::uuid, 'interviewing', 'Interview role ' || n,
       now() - interval '1 day' - n * interval '1 minute'
from generate_series(1, 9) n`, profileID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
update jobs.jobtrace_applications
set notes = 'Relocation note for the candidate',
    canonical_url = 'https://careers.example.test/unique-opening',
    capture_payload = '{"location":"Portland, Oregon"}'::jsonb
where profile_id = $1::uuid and job_title = 'Interview role 9'`, profileID); err != nil {
		t.Fatal(err)
	}

	repo := NewRepository(db)
	page, err := repo.ListApplications(ctx, profileID, 8, 0, "interviewing", "")
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 9 || len(page.Applications) != 8 {
		t.Fatalf("filtered page: total=%d rows=%d", page.Total, len(page.Applications))
	}
	if page.Applications[0].JobTitle != "Interview role 1" {
		t.Fatalf("first filtered role = %q", page.Applications[0].JobTitle)
	}
	for _, app := range page.Applications {
		if app.Status != "interviewing" {
			t.Fatalf("filtered page contains status %q", app.Status)
		}
	}
	all, err := repo.ListApplications(ctx, profileID, 8, 0, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if all.Total != 109 || len(all.Applications) != 8 {
		t.Fatalf("unfiltered page: total=%d rows=%d", all.Total, len(all.Applications))
	}
	if all.Applications[0].Status != "applied" {
		t.Fatalf("first unfiltered status = %q", all.Applications[0].Status)
	}
	older, err := repo.ListApplications(ctx, profileID, 8, 0, "interviewing", "ROLE 9")
	if err != nil || older.Total != 1 || len(older.Applications) != 1 || older.Applications[0].JobTitle != "Interview role 9" {
		t.Fatalf("search across older pages: %+v %v", older, err)
	}
	for _, query := range []string{"relocation note", "careers.example.test/unique-opening", "PORTLAND"} {
		match, err := repo.ListApplications(ctx, profileID, 8, 0, "interviewing", query)
		if err != nil || match.Total != 1 || len(match.Applications) != 1 || match.Applications[0].JobTitle != "Interview role 9" {
			t.Fatalf("older %q search: %+v %v", query, match, err)
		}
	}

	exported, err := repo.ExportApplications(ctx, profileID, "", 10000)
	if err != nil || len(exported) != 109 || exported[0].JobTitle != "Recent role 1" || exported[108].JobTitle != "Interview role 9" {
		t.Fatalf("full export: %d rows, %v", len(exported), err)
	}
	filtered, err := repo.ExportApplications(ctx, profileID, "interviewing", 10000)
	if err != nil || len(filtered) != 9 || filtered[0].Status != "interviewing" {
		t.Fatalf("filtered export: %d rows, %v", len(filtered), err)
	}
	if capped, err := repo.ExportApplications(ctx, profileID, "", 5); err != nil || len(capped) != 5 {
		t.Fatalf("capped export: %d rows, %v", len(capped), err)
	}
}

func TestListApplicationsByJobIDsReadsOnlyTheCallersRows(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner, other, company := uuid.NewString(), uuid.NewString(), uuid.NewString()
	oldJob, newJob, otherJob, untracked := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	cleanup := func() {
		bg := context.Background()
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner, other)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id = any($1::uuid[])`, []string{owner, other})
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_jobs where company_id = $1::uuid`, company)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_companies where id = $1::uuid`, company)
	}
	cleanup()
	t.Cleanup(cleanup)
	for _, step := range []struct {
		sql  string
		args []any
	}{
		{`insert into identity.users (id) values ($1::uuid), ($2::uuid)`, []any{owner, other}},
		{`insert into jobs.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'By Job Co', 'by-job-' || $1, 'manual', '')`, []any{company}},
		{`insert into jobs.jobtrace_jobs (id, company_id, external_id, title)
values ($1::uuid, $5::uuid, 'old', 'Old role'), ($2::uuid, $5::uuid, 'new', 'New role'),
       ($3::uuid, $5::uuid, 'other', 'Other role'), ($4::uuid, $5::uuid, 'none', 'Untracked role')`,
			[]any{oldJob, newJob, otherJob, untracked, company}},
		// The caller's old application sits behind a full newest page of 100.
		{`insert into jobs.jobtrace_applications (profile_id, job_id, status, job_title, updated_at)
values ($1::uuid, $2::uuid, 'applied', 'Old role', now() - interval '30 days'),
       ($1::uuid, $3::uuid, 'saved', 'New role', now())`, []any{owner, oldJob, newJob}},
		{`insert into jobs.jobtrace_applications (profile_id, status, job_title, updated_at)
select $1::uuid, 'saved', 'Captured role ' || n, now() - n * interval '1 minute'
from generate_series(1, 100) n`, []any{owner}},
		// Another account tracks the same posting and one the caller does not.
		{`insert into jobs.jobtrace_applications (profile_id, job_id, status, job_title)
values ($1::uuid, $2::uuid, 'interviewing', 'Old role'), ($1::uuid, $3::uuid, 'saved', 'Other role')`,
			[]any{other, oldJob, otherJob}},
	} {
		if _, err := db.Pool().Exec(ctx, step.sql, step.args...); err != nil {
			t.Fatalf("%v\n%s", err, step.sql)
		}
	}

	repo := NewRepository(db)
	apps, err := repo.ListApplicationsByJobIDs(ctx, owner, []string{oldJob, newJob, otherJob, untracked, "local-123"})
	if err != nil {
		t.Fatal(err)
	}
	if len(apps) != 2 || apps[0].JobID != newJob || apps[1].JobID != oldJob {
		t.Fatalf("applications = %+v, want the caller's new then old role", apps)
	}
	if apps[1].Status != "applied" || apps[1].Job == nil || apps[1].Job.CompanyName != "By Job Co" ||
		apps[1].Job.Title != "Old role" {
		t.Fatalf("old application = %+v job = %+v", apps[1], apps[1].Job)
	}

	// The employer's original date wins over a fresh crawl. A batch can only
	// return this owner's applications, even when both owners saved the job.
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_jobs set posted_at = now() - interval '31 days', remote = true, work_mode = '' where id = $1`, oldJob); err != nil {
		t.Fatal(err)
	}
	others, err := repo.ListApplicationsByJobIDs(ctx, other, []string{oldJob})
	if err != nil || len(others) != 1 {
		t.Fatalf("other profile: %v, %v", others, err)
	}
	batch, err := repo.ListApplicationsByIDs(ctx, owner, []string{apps[1].ID, others[0].ID, uuid.NewString()})
	if err != nil || len(batch) != 1 || batch[0].ID != apps[1].ID {
		t.Fatalf("owner lookup: %v, %v", batch, err)
	}
	job := batch[0].Job
	if job == nil || job.PostedAt == nil || job.ApplicationEligibility == nil || job.ApplicationEligibility.CanApply || job.ApplicationEligibility.Category != "old" || batch[0].WorkMode != "remote" {
		t.Fatalf("tracker lost publication date or remote flag: %+v, job=%+v", batch[0], job)
	}
	none, err := repo.ListApplicationsByJobIDs(ctx, owner, []string{"local-123"})
	if err != nil || none == nil || len(none) != 0 {
		t.Fatalf("malformed-only lookup = %v, %v", none, err)
	}
}

func TestListInterviewLoopApplicationsReachesPastTheNewestPage(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}()
	var interviewing, referenced string
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, updated_at)
values ($1::uuid, 'interviewing', 'Old interview', now() - interval '60 days') returning id::text`, profileID).Scan(&interviewing); err != nil {
		t.Fatal(err)
	}
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, updated_at)
values ($1::uuid, 'rejected', 'Old round notes', now() - interval '90 days') returning id::text`, profileID).Scan(&referenced); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, updated_at)
select $1::uuid, 'saved', 'Newer save ' || n, now() - n * interval '1 minute'
from generate_series(1, 120) n`, profileID); err != nil {
		t.Fatal(err)
	}

	apps, err := NewRepository(db).ListInterviewLoopApplications(ctx, profileID, []string{referenced, "local-1"}, 500)
	if err != nil {
		t.Fatal(err)
	}
	if len(apps) != 2 || apps[0].ID != interviewing || apps[1].ID != referenced {
		t.Fatalf("loop applications = %+v, want the old interview then the referenced row", apps)
	}
}
