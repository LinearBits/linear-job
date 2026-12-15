//go:build integration

package jobs

import (
	"context"
	"strings"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestWeeklyReportUsesActualSubmissionMovesAndSolves(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	pool := db.Pool()
	owner := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into public.profiles(id,email) values($1::uuid,$2)`, owner, owner+"@example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, `delete from public.profiles where id = $1::uuid`, owner) })
	now := time.Now().UTC()
	var application, thread string
	if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_applications(profile_id,status,job_title,job_company,capture_payload)
		values($1,'tentative','Engineer','Fixture','{"source":"forwarded_email"}') returning id::text`, owner).Scan(&application); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_email_threads(profile_id,subject)
		values($1,'Application confirmation') returning id::text`, owner).Scan(&thread); err != nil {
		t.Fatal(err)
	}
	fixtures := []struct {
		query string
		args  []any
	}{
		{`insert into linear_job.jobtrace_ai_apply_runs(profile_id,application_id,status,created_at,queued_at,finished_at)
		  values($1,$2,'submitted',$3::timestamptz-interval '8 days',$3::timestamptz-interval '8 days',$3::timestamptz-interval '1 day')`, []any{owner, application, now}},
		{`insert into linear_job.jobtrace_application_events(application_id,profile_id,kind,from_status,to_status,created_at) values
		  ($1,$2,'stage_change','saved','applied',$3::timestamptz-interval '2 days'),
		  ($1,$2,'stage_change','applied','interviewing',$3::timestamptz-interval '1 day'),
		  ($1,$2,'stage_change','','saved',$3::timestamptz-interval '3 days')`, []any{application, owner, now}},
		{`insert into public.problem_progress(profile_id,problem_id,attempts,correct,run_passed,run_passed_version,run_passed_at,updated_at) values
		  ($1,'two-sum',1,1,true,'1',$2::timestamptz-interval '40 days',$2),
		  ($1,'two-sum-sorted',1,1,true,'1',$2::timestamptz-interval '2 days',$2)`, []any{owner, now}},
		{`insert into linear_job.jobtrace_email_messages(thread_id,profile_id,direction,label,subject,received_at) values
		  ($1,$2,'inbound','auto_reply','We received your application',$3::timestamptz-interval '1 day')`, []any{thread, owner, now}},
	}
	for _, fixture := range fixtures {
		if _, err := pool.Exec(ctx, fixture.query, fixture.args...); err != nil {
			t.Fatal(err)
		}
	}
	report, err := NewRepository(db).QueryWeeklyCareerReport(ctx, owner, now.Add(-7*24*time.Hour), now, 7)
	if err != nil {
		t.Fatal(err)
	}
	if report.Pipeline.AppliedInWin != 0 || len(report.Channels) != 0 || report.Pipeline.MovedInWin != 2 || report.AIApply.Submitted != 1 ||
		report.Inbox.InboundReplies != 0 || report.Learning.TotalSolved != 2 || report.Learning.ProblemsSolvedWin != 1 {
		t.Fatalf("weekly report did not use actual milestones: %+v", report)
	}
	if csv := formatWeeklyReportCSV(report); !strings.Contains(csv, "pipeline,applied_in_window,0") || !strings.Contains(csv, "pipeline,stage_moves_in_window,2") {
		t.Fatal("CSV totals disagree with the report")
	}
}

type weeklyReportTracer struct {
	refuseAI   bool
	resultRows int64
}

func (tr *weeklyReportTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	if tr.refuseAI && strings.Contains(data.SQL, "linear_job.jobtrace_ai_apply_runs") {
		canceled, cancel := context.WithCancel(ctx)
		cancel()
		return canceled
	}
	return ctx
}

func (tr *weeklyReportTracer) TraceQueryEnd(_ context.Context, _ *pgx.Conn, data pgx.TraceQueryEndData) {
	tr.resultRows += data.CommandTag.RowsAffected()
}

func TestWeeklyCareerReportAggregatesAndPropagatesReadFailure(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, "insert into public.profiles(id,email) values($1,$2)", owner, owner+"@example.invalid"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Pool().Exec(ctx, "delete from public.profiles where id=$1", owner) })
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_applications(profile_id,job_title,job_company,status,applied_at)
		select $1,'Engineer '||i,'Example','applied',now()-interval '1 day' from generate_series(1,500) i`, owner); err != nil {
		t.Fatal(err)
	}
	cfg := db.Pool().Config()
	tracer := new(weeklyReportTracer)
	cfg.ConnConfig.Tracer = tracer
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	repo := NewRepository(database.NewDB(pool))
	now := time.Now().UTC()
	since := now.AddDate(0, 0, -7)
	report, err := repo.QueryWeeklyCareerReport(ctx, owner, since, now, 7)
	if err != nil {
		t.Fatal(err)
	}
	if report.Pipeline.Applied != 500 || report.Pipeline.AppliedInWin != 500 || len(report.Channels) != 1 || report.Channels[0].Count != 500 {
		t.Fatalf("application totals: %+v %+v", report.Pipeline, report.Channels)
	}
	if tracer.resultRows >= 100 {
		t.Errorf("report transferred %d database rows for one channel", tracer.resultRows)
	}
	tracer.refuseAI = true
	if _, err := repo.QueryWeeklyCareerReport(ctx, owner, since, now, 7); err == nil {
		t.Error("an unavailable report section produced a successful report")
	}
}

func TestWeeklyCareerReportHonorsEventWindowAndAttendedStatus(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	pool := db.Pool()
	ctx := context.Background()
	owner := uuid.NewString()
	if _, err := pool.Exec(ctx, "insert into public.profiles(id,email) values($1,$2)", owner, owner+"@example.invalid"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "delete from public.profiles where id=$1", owner) })
	var thread string
	if err := pool.QueryRow(ctx, "insert into linear_job.jobtrace_email_threads(profile_id,subject) values($1,'Hiring') returning id::text", owner).Scan(&thread); err != nil {
		t.Fatal(err)
	}
	end := time.Now().UTC().AddDate(0, 0, -14).Truncate(time.Microsecond)
	start := end.AddDate(0, 0, -7)
	for _, item := range []struct {
		status string
		when   time.Time
	}{{"completed", end.Add(-time.Hour)}, {"dismissed", end.Add(-time.Hour)}, {"scheduled", end.Add(-time.Hour)}, {"completed", start.Add(-time.Hour)}, {"scheduled", end.Add(time.Hour)}} {
		var msg int64
		if err := pool.QueryRow(ctx, "insert into linear_job.jobtrace_email_messages(profile_id,thread_id,direction) values($1,$2,'inbound') returning id", owner, thread).Scan(&msg); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_interview_events(profile_id,thread_id,source_message_id,status,starts_at,created_at,updated_at)
			values($1,$2,$3,$4,$5,$5,$5)`, owner, thread, msg, item.status, item.when); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := pool.Exec(ctx, `insert into public.study_events(id,profile_id,kind,created_at) values($4,$1,'run',$2),($5,$1,'run',$3)`, owner, end.Add(-time.Hour), end.Add(time.Hour), uuid.NewString(), uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	var completedID string
	if err := pool.QueryRow(ctx, `select id::text from linear_job.jobtrace_interview_events
		where profile_id=$1 and status='completed' order by updated_at desc limit 1`, owner).Scan(&completedID); err != nil {
		t.Fatal(err)
	}
	if _, err := NewRepository(db).SetInterviewEventStatus(ctx, completedID, owner, "completed"); err != nil {
		t.Fatal(err)
	}
	report, err := NewRepository(db).QueryWeeklyCareerReport(ctx, owner, start, end, 7)
	if err != nil {
		t.Fatal(err)
	}
	if report.Interviews.CompletedCount != 1 || report.Inbox.InterviewSignals != 3 || report.Learning.StudyEventsCount != 1 {
		t.Fatalf("events outside the window or unattended interviews included: %+v %+v %+v", report.Interviews, report.Inbox, report.Learning)
	}
}
