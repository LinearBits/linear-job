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
	exec(`insert into public.profiles(id) values ($1)`, owner)
	defer func() {
		_, _ = db.Pool().Exec(ctx, `delete from public.profiles where id=$1`, owner)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_jobs where id=$1`, jobID)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1`, company)
	}()
	exec(`insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token) values ($1::uuid,'Date Test',$1::text,'manual','')`, company)
	exec(`insert into linear_job.jobtrace_jobs(id,company_id,external_id,title) values ($1,$2,'dated-test','Engineer')`, jobID, company)
	name := "test_application_date_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	exec(fmt.Sprintf(`create function public.%s() returns trigger language plpgsql as $$ begin
if NEW.profile_id='%s'::uuid then raise exception 'simulated date write failure'; end if;
return NEW; end $$`, name, owner))
	defer db.Pool().Exec(ctx, fmt.Sprintf(`drop function if exists public.%s() cascade`, name))
	exec(fmt.Sprintf(`create trigger %s before update of applied_at on linear_job.jobtrace_applications for each row execute function public.%s()`, name, name))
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
	if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_applications where profile_id=$1`, owner).Scan(&count); err != nil || count != 0 {
		t.Fatalf("partial rows=%d err=%v", count, err)
	}
	exec(fmt.Sprintf(`drop function public.%s() cascade`, name))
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
