//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/jobs/ingest"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

func TestTrackingMergedPostingReusesApplication(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	p := &profile.Profile{ID: uuid.NewString(), Email: uuid.NewString() + "@dedupe.example.test", PlanID: "free"}
	if _, err := db.Pool().Exec(ctx, `insert into public.profiles(id,email) values($1,$2)`, p.ID, p.Email); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Pool().Exec(ctx, "delete from public.profiles where id=$1", p.ID) })
	add := func(provider string) string {
		t.Helper()
		slug := uuid.NewString()
		var id string
		if err := db.Pool().QueryRow(ctx, `
          with c as (insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token) values('Fixture Co',$1,$2,$1) returning id)
          insert into linear_job.jobtrace_jobs(company_id,title,external_id,role_category,status)
          select c.id,'Platform Engineer','ext1','backend','active' from c returning id::text`, slug, provider).Scan(&id); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = db.Pool().Exec(ctx, "delete from linear_job.jobtrace_companies where slug=$1", slug) })
		return id
	}
	winner, child := add("greenhouse"), add("lever")
	mux := http.NewServeMux()
	NewHandler(repo, fakeAuth{p: p}, nil, nil, nil, nil).Register(mux)
	request := func(method, path, body string, want int) []byte {
		t.Helper()
		rec := httptest.NewRecorder()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		mux.ServeHTTP(rec, r)
		if rec.Code != want {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, rec.Code, want, rec.Body)
		}
		return rec.Body.Bytes()
	}
	save := func(id, status string, code int) Application {
		t.Helper()
		body := request(http.MethodPost, "/api/jobs/applications", `{"jobId":"`+id+`","status":"`+status+`"}`, code)
		var output struct{ Application Application }
		if err := json.Unmarshal(body, &output); err != nil {
			t.Fatal(err)
		}
		return output.Application
	}
	get := func() []Application {
		t.Helper()
		body := request(http.MethodGet, "/api/jobs/applications?jobIds="+winner, "", 200)
		var output ApplicationsPage
		if err := json.Unmarshal(body, &output); err != nil {
			t.Fatal(err)
		}
		return output.Applications
	}
	original := save(child, "interviewing", http.StatusCreated)
	if err := ingest.MergeJobsManual(ctx, db, winner, child); err != nil {
		t.Fatal(err)
	}
	before := get()
	if len(before) != 1 || before[0].ID != original.ID {
		t.Fatal("the canonical lookup did not find the existing application")
	}
	existing := save(winner, "saved", http.StatusOK)
	if existing.ID != original.ID || existing.Status != "interviewing" || len(get()) != 1 {
		t.Fatal("tracking a new primary duplicated or changed the existing application")
	}
}
