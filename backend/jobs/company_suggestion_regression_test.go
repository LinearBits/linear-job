//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/jobs/ingest"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

type suggestionAuditTransport func(*http.Request) (*http.Response, error)

func (f suggestionAuditTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestCompanySuggestionReviewRegression(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	member := &profile.Profile{ID: uuid.NewString(), Email: uuid.NewString() + "@suggestion.example.test", PlanID: "free"}
	admin := &profile.Profile{ID: uuid.NewString(), Email: uuid.NewString() + "@suggestion.example.test", AdminRole: profile.RoleAdmin,
		AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage}}
	for _, p := range []*profile.Profile{member, admin} {
		if _, err := db.Pool().Exec(ctx, `insert into public.profiles(id,email) values($1,$2)`, p.ID, p.Email); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, "delete from public.profiles where id in ($1,$2)", member.ID, admin.ID)
	})
	newMux := func(p *profile.Profile) *http.ServeMux {
		mux := http.NewServeMux()
		NewHandler(repo, fakeAuth{p: p}, nil, nil, nil, nil).Register(mux)
		return mux
	}
	userMux, adminMux := newMux(member), newMux(admin)
	request := func(t *testing.T, mux *http.ServeMux, method, path, body string, want int) []byte {
		t.Helper()
		rec := httptest.NewRecorder()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		mux.ServeHTTP(rec, r)
		if rec.Code != want {
			t.Fatalf("%s %s got %d: %s", method, path, rec.Code, rec.Body)
		}
		return rec.Body.Bytes()
	}
	var verifiedRequests int
	prior := http.DefaultTransport
	http.DefaultTransport = suggestionAuditTransport(func(r *http.Request) (*http.Response, error) {
		status, body := 503, `{"message":"board temporarily unavailable"}`
		if r.URL.Host == "boards-api.greenhouse.io" && strings.Contains(r.URL.Path, "fixtureverifiedboard") {
			verifiedRequests++
			status, body = 200, `{"jobs":[{"id":1001,"title":"Backend Engineer","absolute_url":"https://jobs.example.test/1001"}]}`
		}
		return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
	})
	t.Cleanup(func() { http.DefaultTransport = prior })
	ingest.UseIntegrationTransport(t, http.DefaultTransport)
	// The fixture tests board registration and review. Suppress background polls and logo work.
	if _, err := db.Pool().Exec(ctx, `
       create function linear_job.audit_suggestion_board_fixture() returns trigger language plpgsql as $$
       begin
         if new.name='Fixture Member Board Failure' then
           raise exception 'fixture rejects board creation';
         end if;
         if new.name like 'Fixture %' then new.poll_enabled=false; end if;
         return new;
       end $$;
       create trigger audit_suggestion_board_fixture before insert or update on linear_job.jobtrace_companies
       for each row execute function linear_job.audit_suggestion_board_fixture();`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, `drop trigger audit_suggestion_board_fixture on linear_job.jobtrace_companies;
            drop function linear_job.audit_suggestion_board_fixture();
            delete from linear_job.jobtrace_companies where board_token in (
                'fixturestalereview','fixtureoccupantbase','fixtureoccupantprovider','fixtureoccupantnumbered',
                'fixturereviewfailure','fixturecorrectnewboard','fixturepausesource','fixtureverifiedboard-member');`)
	})
	suggest := func(t *testing.T, name, site string, verify bool) CompanySuggestionDTO {
		t.Helper()
		body, err := json.Marshal(map[string]any{"companyName": name, "careersUrl": site, "verifyLive": verify})
		if err != nil {
			t.Fatal(err)
		}
		data := request(t, userMux, http.MethodPost, "/api/jobs/companies/suggest", string(body), 201)
		var response struct{ Suggestion CompanySuggestionDTO }
		if err := json.Unmarshal(data, &response); err != nil {
			t.Fatal(err)
		}
		return response.Suggestion
	}
	read := func(t *testing.T, id string) CompanySuggestionDTO {
		t.Helper()
		list := request(t, userMux, http.MethodGet, "/api/jobs/companies/suggest", "", 200)
		var response struct{ Suggestions []CompanySuggestionDTO }
		if err := json.Unmarshal(list, &response); err != nil {
			t.Fatal(err)
		}
		for _, s := range response.Suggestions {
			if s.ID == id {
				return s
			}
		}
		t.Fatal("suggestion missing from member list")
		return CompanySuggestionDTO{}
	}
	addBoard := func(t *testing.T, slug, token string) string {
		t.Helper()
		var id string
		if err := db.Pool().QueryRow(ctx, `insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token,poll_enabled)
          values('Fixture Existing Board',$1,'greenhouse',$2,false) returning id::text`, slug, token).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	decision := func(t *testing.T, id, action string) []byte {
		t.Helper()
		return request(t, adminMux, http.MethodPost, "/api/jobs/admin/company-suggestions/"+id+"/"+action, `{}`, 200)
	}

	t.Run("repeated_submission_reuses_pending_review", func(t *testing.T) {
		first := suggest(t, "Fixture Repeated Board", "https://boards.greenhouse.io/fixturerepeat", false)
		second := suggest(t, "Fixture Repeated Board", "https://boards.greenhouse.io/fixturerepeat", false)
		if first.ID != second.ID || first.Status != "pending" || second.Status != "pending" {
			t.Fatalf("unexpected rows %+v %+v", first, second)
		}
	})
	t.Run("verification_error_and_zero_count_survive_submit", func(t *testing.T) {
		s := suggest(t, "Fixture Poll Failure", "https://boards.greenhouse.io/fixturependingfailure", true)
		if s.Status != "pending" || s.LiveJobCount == nil || *s.LiveJobCount != 0 || !strings.Contains(s.DiscoverySummary, "503") {
			t.Fatalf("fixture did not verify against a provider failure: %+v", s)
		}
		stored := read(t, s.ID)
		if !strings.Contains(stored.DiscoverySummary, "503") || stored.LiveJobCount == nil || *stored.LiveJobCount != 0 {
			t.Fatalf("diagnostics were lost: %+v", stored)
		}
	})
	t.Run("member_suggestion_stays_pending_when_board_write_fails", func(t *testing.T) {
		s := suggest(t, "Fixture Member Board Failure", "https://boards.greenhouse.io/fixtureverifiedboard-member", true)
		after := read(t, s.ID)
		if verifiedRequests == 0 || s.Status != "pending" || after.Status != "pending" || s.PromotedCompanyID != "" || after.PromotedCompanyID != "" {
			t.Fatalf("expected a pending suggestion when board creation fails: %+v %+v", s, after)
		}
	})
	t.Run("approval_and_board_creation_roll_back_together", func(t *testing.T) {
		s := suggest(t, "Fixture Review Write Failure", "https://boards.greenhouse.io/fixturereviewfailure", false)
		if _, err := db.Pool().Exec(ctx, `
           create function linear_job.audit_fail_suggestion_review() returns trigger language plpgsql as $$
           begin
             if new.company_name='Fixture Review Write Failure' and new.status='approved' then
               raise exception 'fixture rejects suggestion review write';
             end if;
             return new;
           end $$;
           create trigger audit_fail_suggestion_review before update on linear_job.jobtrace_company_suggestions
           for each row execute function linear_job.audit_fail_suggestion_review();`); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			_, _ = db.Pool().Exec(ctx, `drop trigger audit_fail_suggestion_review on linear_job.jobtrace_company_suggestions;
          drop function linear_job.audit_fail_suggestion_review()`)
		})
		request(t, adminMux, http.MethodPost, "/api/jobs/admin/company-suggestions/"+s.ID+"/approve", `{}`, 500)
		if got := read(t, s.ID); got.Status != "pending" || got.PromotedCompanyID != "" {
			t.Fatalf("review was partially applied: %+v", got)
		}
		var exists bool
		if err := db.Pool().QueryRow(ctx, `select exists(select 1 from linear_job.jobtrace_companies where board_token='fixturereviewfailure')`).Scan(&exists); err != nil || exists {
			t.Fatalf("board was partially persisted: %t, %v", exists, err)
		}
	})
	t.Run("stale_rejection_preserves_prior_approval", func(t *testing.T) {
		board := addBoard(t, "fixture-stale-review-board", "fixturestalereview")
		s := suggest(t, "Fixture Stale Review", "https://boards.greenhouse.io/fixturestalereview", false)
		decision(t, s.ID, "approve")
		if got := read(t, s.ID); got.Status != "approved" || got.PromotedCompanyID != board {
			t.Fatalf("approval wrong %+v", got)
		}
		request(t, adminMux, http.MethodPost, "/api/jobs/admin/company-suggestions/"+s.ID+"/reject", `{}`, 409)
		if got := read(t, s.ID); got.Status != "approved" || got.PromotedCompanyID != board {
			t.Fatalf("prior approval was not preserved %+v", got)
		}
	})
	t.Run("colliding_slug_preserves_unrelated_board", func(t *testing.T) {
		base := "fixture-three-collision"
		addBoard(t, base, "fixtureoccupantbase")
		addBoard(t, base+"-greenhouse", "fixtureoccupantprovider")
		displaced := addBoard(t, base+"-greenhouse-2", "fixtureoccupantnumbered")
		s := suggest(t, "Fixture Three Collision", "https://boards.greenhouse.io/fixturecorrectnewboard", false)
		decision(t, s.ID, "approve")
		got, err := repo.GetCompany(ctx, displaced)
		if err != nil || got == nil || got.BoardToken != "fixtureoccupantnumbered" {
			t.Fatalf("unrelated board was overwritten: %+v %v", got, err)
		}
		if after := read(t, s.ID); after.PromotedCompanyID == "" || after.PromotedCompanyID == displaced {
			t.Fatalf("approval did not allocate a separate board: %+v", after)
		}
	})
	t.Run("approval_reports_existing_board_paused", func(t *testing.T) {
		board := addBoard(t, "fixture-paused-board", "fixturepausesource")
		s := suggest(t, "Fixture Paused Source", "https://boards.greenhouse.io/fixturepausesource", false)
		raw := decision(t, s.ID, "approve")
		var response struct {
			Company       companyResponse
			Suggestion    CompanySuggestionDTO
			PollRequested bool
		}
		if err := json.Unmarshal(raw, &response); err != nil {
			t.Fatal(err)
		}
		if response.Company.ID != board || response.Company.PollEnabled || response.PollRequested || response.Suggestion.Status != "approved" {
			t.Fatalf("expected an approved but still paused board: %+v", response)
		}
		var neverAttempted bool
		if err := db.Pool().QueryRow(ctx, `select last_attempted_at is null from linear_job.jobtrace_companies where id=$1`, board).
			Scan(&neverAttempted); err != nil || !neverAttempted {
			t.Fatalf("paused board unexpectedly polled: %t %v", neverAttempted, err)
		}
	})
}
