//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestAnswerLibraryQueueFiltersBeforeLimitAndKeepsDistinctLongPrompts(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	pool := db.Pool()
	owner := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users(id,email) values($1::uuid,$2)`, owner, owner+"@example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, owner)
		_, _ = pool.Exec(ctx, `delete from identity.users where id = $1::uuid`, owner)
	})
	if _, err := pool.Exec(ctx, `insert into jobs.jobtrace_answer_requests(profile_id, question_norm, label, seen_count)
		select $1::uuid,'interview prompt '||n,'Interview prompt '||n,2 from generate_series(1,50)n`, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into jobs.jobtrace_answers(profile_id,category,question,answer)
		select $1::uuid,'general','Interview prompt '||n,'Prepared response '||n from generate_series(1,50)n`, owner); err != nil {
		t.Fatal(err)
	}
	var application, run string
	if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_applications(profile_id,status,job_title,job_company)
		values($1::uuid,'saved','Engineer','Fixture') returning id::text`, owner).Scan(&application); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_ai_apply_runs(profile_id,application_id)
		values ($1::uuid,$2::uuid) returning id::text`, owner, application).Scan(&run); err != nil {
		t.Fatal(err)
	}
	intro := strings.Repeat("Please review the project details and describe your relevant qualifications. ", 8)
	first, second := intro+"Which databases have you maintained?", intro+"Which frontend frameworks have you used?"
	repo := NewRepository(db)
	if err := repo.RecordAnswerRequests(ctx, owner, run, "Engineer", "Fixture", []aiQuestion{{Label: first}, {Label: second}}); err != nil {
		t.Fatal(err)
	}
	h := &Handler{repo: repo, auth: fakeAuthAllowing(owner)}
	queue := func() []AnswerRequest {
		t.Helper()
		res := httptest.NewRecorder()
		h.handleListAnswerRequests(res, httptest.NewRequest(http.MethodGet, "/api/jobs/answers/requests", nil))
		var out struct{ Requests []AnswerRequest }
		if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &out) != nil {
			t.Fatalf("queue status %d, body %s", res.Code, res.Body)
		}
		return out.Requests
	}
	if requests := queue(); len(requests) != 2 || requests[0].Key == requests[1].Key {
		t.Fatalf("expected two distinct unanswered prompts, found %d", len(requests))
	}
	if _, err := repo.CreateAnswer(ctx, owner, "general", first, "I have maintained PostgreSQL regularly.", false); err != nil {
		t.Fatal(err)
	}
	if requests := queue(); len(requests) != 1 || requests[0].Label != second {
		t.Fatalf("expected only the unanswered prompt, found %d", len(requests))
	}
}

func TestApplicantProfileKeepsLongLinksAndRoundsFractionalPay(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users(id,email) values($1::uuid,$2)`, owner, owner+"@example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id = $1::uuid`, owner)
	})
	repo := NewRepository(db)
	h := &Handler{repo: repo, auth: fakeAuthAllowing(owner)}
	link := "https://portfolio.example.test/projects/" + strings.Repeat("portfolio/", 18) + "systems"
	payload, err := json.Marshal(map[string]any{
		"portfolioUrl": link, "currentSalary": 120000.5, "expectedBonus": 4500.1,
		"createdAt": "", "updatedAt": "",
	})
	if err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	h.handlePutApplicantProfile(res, httptest.NewRequest(http.MethodPut, "/api/jobs/applicant-profile", strings.NewReader(string(payload))))
	if res.Code != http.StatusOK {
		t.Fatalf("save status %d, body %s", res.Code, res.Body)
	}
	saved, err := repo.GetApplicantProfile(ctx, owner)
	if err != nil || saved == nil || saved.PortfolioURL != link || saved.CurrentSalary == nil || *saved.CurrentSalary != 120001 || saved.ExpectedBonus == nil || *saved.ExpectedBonus != 4500 {
		t.Fatalf("profile did not retain link and whole-unit pay: %v", err)
	}
}
