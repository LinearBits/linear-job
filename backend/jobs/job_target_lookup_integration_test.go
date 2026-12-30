package jobs

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestListJobTargetsAgreesWithGetJob(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	owner, other, company := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec(`insert into identity.users(id) values ($1),($2)`, owner, other)
	exec(`insert into jobs.jobtrace_companies(id,name,slug,ats_provider,board_token) values ($1,'Target Co',$2,'greenhouse',$2)`, company, company)
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_companies where id=$1`, company)
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner, other)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id in ($1,$2)`, owner, other)
	})
	add := func(title, email string, hidden bool, canonical, ownedBy any) string {
		t.Helper()
		id := uuid.NewString()
		exec(`insert into jobs.jobtrace_jobs(id,company_id,external_id,title,apply_url,apply_email,hidden,canonical_job_id,owner_profile_id,posted_at,role_category)
values ($1,$2,$8,$3,'mailto:jobs@target.example',$4,$5,$6,$7,now()-interval '3 days','backend')`, id, company, title, email, hidden, canonical, ownedBy, id)
		return id
	}
	plain := add("Plain", "", false, nil, nil)
	duplicate := add("Duplicate", "dup@target.example", false, plain, nil)
	hidden := add("Hidden", "", true, nil, nil)
	ids := []string{
		plain, duplicate, hidden,
		add("Copy of hidden", "", false, hidden, nil),
		add("Own clip", "", false, nil, owner),
		add("Foreign clip", "", false, nil, other),
		strings.ToUpper(plain), uuid.NewString(), "local-1", "",
	}
	targets, err := repo.ListJobTargets(ctx, ids, owner)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range ids {
		job, err := repo.GetJob(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		target, found := targets[id]
		if want := job != nil && (job.OwnerProfileID == "" || job.OwnerProfileID == owner); found != want {
			t.Fatalf("%q: found=%v, GetJob says %v", id, found, want)
		}
		if !found {
			continue
		}
		a, b := target.Job, job.JobSummary
		if a.ID != b.ID || a.CompanyName != b.CompanyName || a.Source != b.Source || a.Title != b.Title || a.ApplyURL != b.ApplyURL ||
			a.ApplyEmail != b.ApplyEmail || a.Status != b.Status || !a.PostedAt.Equal(*b.PostedAt) || !a.FirstSeenAt.Equal(b.FirstSeenAt) || !a.LastSeenAt.Equal(b.LastSeenAt) {
			t.Fatalf("%q: batch %+v, single %+v", id, a, b)
		}
		email, url, err := repo.GetJobApplyEmail(ctx, id)
		if err != nil || target.StoredApplyEmail != email || target.StoredApplyURL != url {
			t.Fatalf("%q: stored contact %q %q, want %q %q (%v)", id, target.StoredApplyEmail, target.StoredApplyURL, email, url, err)
		}
		visible, err := repo.JobVisibleTo(ctx, id, owner)
		if err != nil || target.VisibleToViewer != visible {
			t.Fatalf("%q: visible %v, want %v (%v)", id, target.VisibleToViewer, visible, err)
		}
	}
	if targets[duplicate].Job.ID != plain || targets[duplicate].StoredApplyEmail != "dup@target.example" {
		t.Fatalf("a duplicate must resolve to its canonical job and keep its own stored contact: %+v", targets[duplicate])
	}
}

func TestFollowUpCandidatesRankBeforeTheRowLimit(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	owner, other := uuid.NewString(), uuid.NewString()
	exec(`insert into identity.users(id) values ($1),($2)`, owner, other)
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner, other)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id in ($1,$2)`, owner, other)
	})
	exec(`insert into jobs.jobtrace_applications(profile_id,status,job_title,pipeline_activity_at)
select $1,'applied','filler '||n, now()-interval '30 days'+n*interval '1 minute' from generate_series(1,210) n`, owner)
	add := func(title, status, priority string) string {
		t.Helper()
		id := uuid.NewString()
		exec(`insert into jobs.jobtrace_applications(id,profile_id,status,job_title,priority,pipeline_activity_at) values ($1,$2,$3,$4,$5,now())`, id, owner, status, title, priority)
		return id
	}
	reminder := add("reminder due", "applied", "medium")
	add("offer", "offer", "medium")
	add("high priority", "applied", "high")
	snoozed := add("snoozed", "offer", "high")
	exec(`update jobs.jobtrace_applications set snoozed_until=now()+interval '1 day' where id=$1`, snoozed)
	add("rejected", "rejected", "high")
	exec(`insert into jobs.jobtrace_application_events(application_id,profile_id,kind,note,due_at,completed_at) values
($1,$2,'reminder','call back',now()-interval '1 hour',null),
($1,$2,'reminder','later',now()+interval '9 days',null),
($1,$2,'reminder','done',now()-interval '9 days',now())`, reminder, owner)

	rows, err := repo.ListFollowUpCandidates(ctx, owner)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 200 {
		t.Fatalf("got %d rows, want the 200 row limit", len(rows))
	}
	for i, want := range []string{"reminder due", "offer", "high priority", "filler 1", "filler 2"} {
		if rows[i].Title != want {
			t.Fatalf("row %d is %q, want %q", i, rows[i].Title, want)
		}
	}
	if rows[0].NextAction != "call back" || rows[0].NextFollowUpAt == nil || rows[0].NextFollowUpAt.After(time.Now()) || rows[0].LastCompletedAt == nil {
		t.Fatalf("reminder details lost: %+v", rows[0])
	}
	if rows, err = repo.ListFollowUpCandidates(ctx, other); err != nil || len(rows) != 0 {
		t.Fatalf("another member sees %d rows (%v)", len(rows), err)
	}
}
