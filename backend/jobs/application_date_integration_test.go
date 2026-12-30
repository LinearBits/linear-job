package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestDatedApplicationCreationIsAtomicAndIdempotent(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	owner, company, jobID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into identity.users(id) values ($1)`, owner)
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id=$1`, owner)
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_jobs where id=$1`, jobID)
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_companies where id=$1`, company)
	}()
	exec(`insert into jobs.jobtrace_companies(id,name,slug,ats_provider,board_token) values ($1::uuid,'Date Test',$1::text,'manual','')`, company)
	exec(`insert into jobs.jobtrace_jobs(id,company_id,external_id,title) values ($1,$2,'dated-test','Engineer')`, jobID, company)
	name := "test_application_date_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	exec(fmt.Sprintf(`create function jobs.%s() returns trigger language plpgsql as $$ begin
if NEW.profile_id='%s'::uuid then raise exception 'simulated date write failure'; end if;
return NEW; end $$`, name, owner))
	defer func() {
		_, _ = db.Pool().Exec(ctx, fmt.Sprintf(`drop function if exists jobs.%s() cascade`, name))
	}()
	exec(fmt.Sprintf(`create trigger %s before update of applied_at on jobs.jobtrace_applications for each row execute function jobs.%s()`, name, name))
	repo := NewRepository(db)
	at := time.Date(2020, 3, 4, 12, 0, 0, 0, time.UTC)
	profile := proProfile()
	profile.ID = owner
	h := newTestHandler(repo, fakeAuth{p: profile}, nil, nil, nil, nil)
	create := func() (*Application, bool, int) {
		req := httptest.NewRequest("POST", "/applications", strings.NewReader(fmt.Sprintf(`{"jobId":%q,"status":"applied","appliedAt":%q}`, jobID, at.Format(time.RFC3339))))
		rec := httptest.NewRecorder()
		h.handleCreateApplication(rec, req)
		var response struct {
			Application *Application `json:"application"`
			Created     bool         `json:"created"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		return response.Application, response.Created, rec.Code
	}
	if app, created, code := create(); code != 500 || created || app != nil {
		t.Fatalf("failed date write: app=%+v created=%v status=%d", app, created, code)
	}
	var count int
	if err := db.Pool().QueryRow(ctx, `select count(*) from jobs.jobtrace_applications where profile_id=$1`, owner).Scan(&count); err != nil || count != 0 {
		t.Fatalf("partial rows=%d err=%v", count, err)
	}
	exec(fmt.Sprintf(`drop function jobs.%s() cascade`, name))
	app, created, code := create()
	if code != 201 || !created || app == nil || app.AppliedAt == nil || !app.AppliedAt.Equal(at) {
		t.Fatalf("dated creation: app=%+v created=%v status=%d", app, created, code)
	}
	originalDate := at
	at = at.AddDate(0, 1, 0)
	again, created, code := create()
	if code != 200 || created || again == nil || again.ID != app.ID || again.AppliedAt == nil || !again.AppliedAt.Equal(originalDate) {
		t.Fatalf("replay: app=%+v created=%v status=%d", again, created, code)
	}
}

func TestManualApplicationPreservesHistoricalClosedStageDate(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, "insert into identity.users(id) values ($1)", owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner)
		if _, err := db.Pool().Exec(ctx, "delete from identity.users where id=$1", owner); err != nil {
			t.Error(err)
		}
	})
	repo := NewRepository(db)
	at := time.Date(2017, 12, 18, 9, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		status   string
		wantDate bool
	}{
		{status: "applied", wantDate: true},
		{status: "interviewing", wantDate: true},
		{status: "offer", wantDate: true},
		{status: "accepted", wantDate: true},
		{status: "rejected", wantDate: true},
		{status: "withdrawn", wantDate: true},
		{status: "no_response", wantDate: true},
		{status: "saved"},
		{status: "in_progress"},
	} {
		t.Run(tc.status, func(t *testing.T) {
			app, err := repo.CreateManualApplication(ctx, owner, ManualApplicationInput{
				Title:     "Historical role",
				Company:   "History test",
				Status:    tc.status,
				AppliedAt: &at,
			})
			if err != nil || app == nil || app.Status != tc.status {
				t.Fatalf("creation: app=%+v err=%v", app, err)
			}
			if tc.wantDate {
				if app.AppliedAt == nil || !app.AppliedAt.Equal(at) {
					t.Fatalf("application date=%v, want %v", app.AppliedAt, at)
				}
			} else if app.AppliedAt != nil {
				t.Fatalf("application date=%v, want no submission date", app.AppliedAt)
			}
		})
	}
	t.Run("undated rejection", func(t *testing.T) {
		app, err := repo.CreateManualApplication(ctx, owner, ManualApplicationInput{
			Title: "Undated role", Company: "History test", Status: "rejected",
		})
		if err != nil || app == nil || app.AppliedAt != nil {
			t.Fatalf("undated rejection: app=%+v err=%v", app, err)
		}
	})
}
