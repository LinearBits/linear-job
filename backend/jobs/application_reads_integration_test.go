package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type queryCounter struct{ n atomic.Int64 }

func (c *queryCounter) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	c.n.Add(1)
	return ctx
}

func (*queryCounter) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

const seededApplications = 230

// newBusyMember seeds a member with a full pipeline: 230 applications on live
// jobs, each with a captured posting, some with reminders, contacts and notes.
func newBusyMember(t *testing.T) (*Handler, string, *queryCounter) {
	t.Helper()
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner := uuid.NewString()
	company := uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_ = database.CleanProfileJobsData(context.Background(), db.Pool(), owner)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id=$1`, owner)
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_companies where id=$1`, company)
	})
	exec(`insert into identity.users(id, email) values ($1::uuid, $1::uuid::text || '@example.invalid')`, owner)
	exec(`insert into jobs.jobtrace_companies(id, slug, name, domain, ats_provider, board_token) values ($1::uuid, 'reads-' || $1::uuid::text, 'Reads Inc', 'reads.example', 'greenhouse', $1::uuid::text)`, company)
	exec(`insert into jobs.jobtrace_jobs(company_id, external_id, title, location, apply_url, description, status, employment_type, work_mode, posted_at)
select $1::uuid, 'reads-' || i, 'Engineer ' || i, 'Berlin', 'https://reads.example/jobs/' || i, repeat('Build services in Go and Kubernetes. ', 60), 'active', 'full_time', 'hybrid', now() - interval '9 days'
from generate_series(1, $2::int) i`, company, seededApplications)
	exec(`insert into jobs.jobtrace_applications(profile_id, job_id, job_title, job_company, status, applied_at, updated_at, created_at, pipeline_activity_at, priority, lead_source, tags, answers_snapshot, capture_payload)
select $1::uuid, j.id, j.title, 'Reads Inc',
  (array['saved','applied','interviewing','applied','rejected'])[1 + n % 5],
  case when n % 5 <> 0 then now() - make_interval(days => n, hours => 1) end,
  now() - make_interval(hours => n), now() - make_interval(days => n + 1), now() - make_interval(days => n % 30, hours => 1),
  'high', 'referral', array['remote'], jsonb_build_object('q', repeat('answer ', 40)),
  jsonb_build_object('source', 'extension', 'location', 'Berlin', 'description', repeat('Build services in Go and Kubernetes. ', 120))
from (select id, title, substr(external_id, 7)::int as n from jobs.jobtrace_jobs where company_id = $2::uuid) j`, owner, company)
	exec(`insert into jobs.jobtrace_application_events(application_id, profile_id, kind, note, due_at)
select id, profile_id, 'reminder', 'Check in', now() - interval '1 day' from jobs.jobtrace_applications where profile_id = $1 order by id limit 7`, owner)
	exec(`insert into jobs.jobtrace_application_events(application_id, profile_id, kind, note, created_at)
select id, profile_id, 'outreach', 'Wrote to them', now() - interval '2 days' from jobs.jobtrace_applications where profile_id = $1 order by id desc limit 9`, owner)
	exec(`insert into jobs.jobtrace_interview_prep_notes(application_id, profile_id, round_name, scheduled_at)
select id, profile_id, 'Phone screen', now() - interval '3 days' from jobs.jobtrace_applications where profile_id = $1 and status = 'interviewing' order by id limit 5`, owner)
	exec(`insert into jobs.jobtrace_contacts(profile_id, full_name, email, next_follow_up_at)
select $1::uuid, 'Contact ' || i, 'c' || i || '@example.invalid', now() + make_interval(hours => i * 6 - 13) from generate_series(1, 8) i`, owner)
	exec(`insert into jobs.jobtrace_contacts(profile_id, full_name, email) values ($1, 'Touched', 'touched@example.invalid')`, owner)
	exec(`insert into jobs.jobtrace_contact_touches(profile_id, contact_id, follow_up_at)
select profile_id, id, now() - interval '1 day' from jobs.jobtrace_contacts where profile_id = $1 and full_name = 'Touched'`, owner)

	cfg := db.Pool().Config()
	counter := new(queryCounter)
	cfg.ConnConfig.Tracer = counter
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	p := proProfile()
	p.ID = owner
	h := newTestHandler(NewRepository(database.NewDB(pool)), fakeAuth{p: p}, savedResumeSource{&fakeResumeSource{mapping: fitTestMapping(t)}}, nil, nil, nil)
	return h, owner, counter
}

// readCost answers one GET, with what it cost.
func readCost(t *testing.T, counter *queryCounter, handle http.HandlerFunc, target string) (*httptest.ResponseRecorder, int64) {
	t.Helper()
	handle(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, target, nil))
	before := counter.n.Load()
	rec := httptest.NewRecorder()
	started := time.Now()
	handle(rec, httptest.NewRequest(http.MethodGet, target, nil))
	queries := counter.n.Load() - before
	if rec.Code != http.StatusOK {
		t.Fatalf("GET %s: %d %s", target, rec.Code, rec.Body.String())
	}
	t.Logf("GET %s: %d queries, %d bytes, %s", target, queries, rec.Body.Len(), time.Since(started).Round(100*time.Microsecond))
	return rec, queries
}

func decodeApplications(t *testing.T, rec *httptest.ResponseRecorder) applicationsResponse {
	t.Helper()
	var out applicationsResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestApplicationListCost(t *testing.T) {
	h, _, counter := newBusyMember(t)
	rec, queries := readCost(t, counter, h.handleListApplications, "/api/jobs/applications?limit=100")
	if page := decodeApplications(t, rec); len(page.Applications) != 100 || page.Total != seededApplications || page.Counts.Total != seededApplications {
		t.Fatalf("page: %d rows, total %d, counts %+v", len(page.Applications), page.Total, page.Counts)
	}
	if queries > 3 {
		t.Errorf("a full page took %d queries, want the rows, the counts and the résumé in use", queries)
	}
	rec, queries = readCost(t, counter, h.handleListApplications, "/api/jobs/applications?limit=100&offset=200")
	if page := decodeApplications(t, rec); len(page.Applications) != 30 || page.Total != seededApplications {
		t.Fatalf("last page: %d rows, total %d", len(page.Applications), page.Total)
	}
	if queries > 3 {
		t.Errorf("the last page took %d queries, want the rows, the counts and the résumé in use", queries)
	}
	rec, queries = readCost(t, counter, h.handleListApplications, "/api/jobs/applications?limit=100&offset=300")
	if queries > 2 {
		t.Errorf("past the end took %d queries, want only rows and counts", queries)
	}
	if page := decodeApplications(t, rec); len(page.Applications) != 0 || page.Total != seededApplications {
		t.Fatalf("past the end: %d rows, total %d", len(page.Applications), page.Total)
	}
	rec, queries = readCost(t, counter, h.handleListApplications, "/api/jobs/applications?limit=20&status=saved")
	if queries > 3 {
		t.Errorf("filtered page took %d queries, want rows, counts and résumé", queries)
	}
	if page := decodeApplications(t, rec); len(page.Applications) != 20 || page.Total != seededApplications/5 {
		t.Fatalf("saved: %d rows, total %d", len(page.Applications), page.Total)
	}
	rec, _ = readCost(t, counter, h.handleListApplications, "/api/jobs/applications?limit=2&status=saved&q=Engineer%201")
	if page := decodeApplications(t, rec); page.Total != 22 || page.Counts.Total != seededApplications {
		t.Fatalf("search: total %d, counts %+v", page.Total, page.Counts)
	}
}

func TestApplicationListViews(t *testing.T) {
	h, _, counter := newBusyMember(t)
	full, _ := readCost(t, counter, h.handleListApplications, "/api/jobs/applications?limit=100")
	summary, _ := readCost(t, counter, h.handleListApplications, "/api/jobs/applications?limit=100&view=summary")
	if summary.Body.Len()*3 > full.Body.Len() {
		t.Errorf("summary is %d bytes of %d", summary.Body.Len(), full.Body.Len())
	}
	complete, short := decodeApplications(t, full).Applications, decodeApplications(t, summary).Applications
	if len(short) != len(complete) {
		t.Fatalf("summary has %d rows, want %d", len(short), len(complete))
	}
	for i, app := range short {
		if app.CapturedDescription != "" || app.AnswersSnapshot != nil || !app.DetailOmitted {
			t.Fatalf("summary row kept its long texts: %+v", app)
		}
		if complete[i].CapturedDescription == "" || complete[i].DetailOmitted {
			t.Fatal("the default view must keep the captured posting")
		}
		if app.ID != complete[i].ID || app.Fit == nil || app.Fit.Score != complete[i].Fit.Score {
			t.Fatalf("summary fit differs: %+v, want %+v", app.Fit, complete[i].Fit)
		}
	}
	changed, _ := readCost(t, counter, h.handleListApplications, "/api/jobs/applications?view=summary&applicationIds="+complete[3].ID)
	var byID struct {
		ByID map[string]*Application `json:"byId"`
	}
	if err := json.Unmarshal(changed.Body.Bytes(), &byID); err != nil {
		t.Fatal(err)
	}
	if app := byID.ByID[complete[3].ID]; app == nil || app.CapturedDescription != "" || !app.DetailOmitted {
		t.Fatalf("changed row in a summary = %+v", app)
	}

	byJob, _ := readCost(t, counter, h.handleListApplications, "/api/jobs/applications?view=summary&jobIds="+complete[3].JobID)
	if rows := decodeApplications(t, byJob).Applications; len(rows) != 1 || rows[0].CapturedDescription != "" || !rows[0].DetailOmitted {
		t.Fatalf("rows by job in a summary = %+v", rows)
	}

	counts, queries := readCost(t, counter, h.handleListApplications, "/api/jobs/applications?view=counts")
	if page := decodeApplications(t, counts); page.Applications == nil || len(page.Applications) != 0 || !reflect.DeepEqual(page.Counts, decodeApplications(t, full).Counts) || page.Total != seededApplications {
		t.Fatalf("counts view = %s", counts.Body)
	}
	if queries != 1 {
		t.Errorf("counts took %d queries", queries)
	}

	rec := httptest.NewRecorder()
	h.handleListApplications(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/applications?view=everything", nil))
	if rec.Code != http.StatusBadRequest {
		t.Errorf("an unknown view answered %d", rec.Code)
	}
}

func TestSentDatesAreInstantsInTheWindow(t *testing.T) {
	h, _, counter := newBusyMember(t)
	since := time.Now().Add(-84 * 24 * time.Hour)
	target := "/api/jobs/applications/sent-dates?since=" + url.QueryEscape(since.Format(time.RFC3339))
	rec, queries := readCost(t, counter, h.handleListSentDates, target)
	var out sentDatesResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	// Days 1 to 83, less the one in five that was only saved.
	if len(out.SentDates) != 67 || queries != 1 {
		t.Fatalf("%d dates in %d queries", len(out.SentDates), queries)
	}
	for i, sent := range out.SentDates {
		if sent.Before(since.Truncate(time.Second)) || (i > 0 && sent.After(out.SentDates[i-1])) {
			t.Fatalf("date %d = %s", i, sent)
		}
	}
	for _, bad := range []string{"", "?since=yesterday", "?since=2026-12-01"} {
		rec := httptest.NewRecorder()
		h.handleListSentDates(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/applications/sent-dates"+bad, nil))
		if rec.Code != http.StatusBadRequest {
			t.Errorf("since %q answered %d", bad, rec.Code)
		}
	}
}

func TestHomeFollowUpReadCosts(t *testing.T) {
	h, owner, counter := newBusyMember(t)
	read := func(target string) (FollowUpHistoryResponse, int64) {
		t.Helper()
		rec, queries := readCost(t, counter, h.handleListFollowUpHistory, target)
		var out FollowUpHistoryResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out, queries
	}
	complete, all := read("/api/jobs/pipeline/follow-ups/history?limit=10")
	home, without := read("/api/jobs/pipeline/follow-ups/history?limit=10&history=0")
	if len(complete.History) == 0 || complete.Counts.History != len(complete.History) {
		t.Fatalf("the default answer lost its history: %+v", complete.Counts)
	}
	if home.History == nil || len(home.History) != 0 || len(home.Due) != len(complete.Due) || len(home.Upcoming) != len(complete.Upcoming) {
		t.Fatalf("home follow-ups %+v, full %+v", home.Counts, complete.Counts)
	}
	if all > 6 || without != all-1 {
		t.Errorf("history took %d queries, %d without the past", all, without)
	}

	rec, queries := readCost(t, counter, h.handleDailyBattlePlan, "/api/jobs/fast-track/daily-plan")
	var plan DailyBattlePlan
	if err := json.Unmarshal(rec.Body.Bytes(), &plan); err != nil {
		t.Fatal(err)
	}
	if queries > 5 {
		t.Errorf("the daily plan took %d queries", queries)
	}
	due, err := h.buildFollowUpQueueForProfile(context.Background(), owner, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(due) == 0 || plan.FollowUpsDueCount != len(due) {
		t.Errorf("the plan counts %d follow-ups, the queue lists %d", plan.FollowUpsDueCount, len(due))
	}
}
