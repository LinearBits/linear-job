//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func cleanApplyFixtureProfiles(t *testing.T, pool *pgxpool.Pool, ids ...string) {
	t.Helper()
	t.Cleanup(func() {
		bg := context.Background()
		if err := database.CleanProfileJobsData(bg, pool, ids...); err != nil {
			t.Errorf("clean AI Apply fixture jobs data: %v", err)
		}
		if _, err := pool.Exec(bg, `delete from identity.users where id = any($1::uuid[])`, ids); err != nil {
			t.Errorf("remove AI Apply fixture profiles: %v", err)
		}
	})
}

func TestAIApplyDegradedInboxRetainsHistoryAndCancellation(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	pool := db.Pool()
	owner := uuid.NewString()
	email := owner + "@example.test"
	cleanApplyFixtureProfiles(t, pool, owner)
	if _, err := pool.Exec(ctx, `insert into identity.users(id,email) values($1,$2)`, owner, email); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})
	if _, err := repo.EnableApplyInbox(ctx, owner, "careers.example.test"); err != nil {
		t.Fatal(err)
	}
	makeRuns := func() string {
		var runID string
		if err := pool.QueryRow(ctx, `
      with a as (insert into jobs.jobtrace_applications(profile_id,status,job_title,job_company)
          values($1,'saved','Existing Backend Engineer','Example') returning id)
      insert into jobs.jobtrace_ai_apply_runs(profile_id,application_id,status,apply_url,ats_provider,site_key)
      select $1,id,'queued','https://jobs.example.test/apply','generic','generic:jobs.example.test' from a returning id::text`, owner).Scan(&runID); err != nil {
			t.Fatal(err)
		}
		return runID
	}
	// NewService has no sender; both profiles and careers settings stay in the disposable fixture.
	for _, k := range []string{"APP_URL", "PUBLIC_APP_URL", "APP_BASE_URL", "CAREERS_MAIL_DOMAIN", "APPLY_MAIL_DOMAIN"} {
		t.Setenv(k, "")
	}
	unavailable := mail.NewService(nil, mail.ConfigFromEnv())
	if unavailable.ApplyMailDomain() != "" {
		t.Fatal("fixture career mail should be unavailable")
	}
	for _, plan := range []string{"pro", "free"} {
		t.Run(plan, func(t *testing.T) {
			p := &profile.Profile{ID: owner, Email: email, PlanID: plan, SubscriptionStatus: "active"}
			h := NewHandler(repo, fakeAuth{p: p}, kitResumes{}, aiApplyProfiles{p: p}, nil, unavailable)
			mux := http.NewServeMux()
			h.Register(mux)
			request := func(method, path string, want int) *httptest.ResponseRecorder {
				t.Helper()
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
				if rec.Code != want {
					t.Fatalf("%s %s: expected %d, received %d, %s", method, path, want, rec.Code, rec.Body)
				}
				return rec
			}
			runID := makeRuns()
			health := request(http.MethodGet, "/api/jobs/apply-inbox/health", 200)
			if !strings.Contains(health.Body.String(), `"active":false`) {
				t.Fatal("health failed to report inactive fixture")
			}
			overview := request(http.MethodGet, "/api/jobs/ai-apply", 200)
			var data struct {
				Runs     []AIApplyRun
				Identity aiApplyIdentity
			}
			if err := json.Unmarshal(overview.Body.Bytes(), &data); err != nil {
				t.Fatal(err)
			}
			if len(data.Runs) == 0 || data.Runs[0].ID != runID || data.Identity.InboxStatus == "active" || data.Identity.Email == "" {
				t.Fatal("degraded inbox hid stored identity or run data")
			}
			activity := request(http.MethodGet, "/api/jobs/ai-apply/activity", 200)
			var rows struct{ Runs []AIApplyRun }
			if err := json.Unmarshal(activity.Body.Bytes(), &rows); err != nil {
				t.Fatal(err)
			}
			found := false
			for _, r := range rows.Runs {
				if r.ID == runID && r.Status == "queued" {
					found = true
				}
			}
			if !found {
				t.Fatal("queued run missing from activity")
			}
			_ = request(http.MethodPost, "/api/jobs/ai-apply/runs/"+runID+"/cancel", 200)
			if saved, err := repo.GetAIApplyRun(ctx, owner, runID); err != nil || saved == nil || saved.Status != "canceled" {
				t.Fatalf("cancellation did not persist: %v", err)
			}
		})
	}
}

type auditProvisionWriteFailure struct {
	*Repository
	blocked  map[string]bool
	attempts int
}

func (r *auditProvisionWriteFailure) EnableApplyInbox(ctx context.Context, id, domain string) (ApplicantProfile, error) {
	if r.blocked[id] {
		r.attempts++
		return ApplicantProfile{}, errors.New("simulated alias write failure")
	}
	return r.Repository.EnableApplyInbox(ctx, id, domain)
}

func TestApplyIdentityFailuresDoNotStarveNewerProfiles(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	pool := db.Pool()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})
	older := make([]string, 500)
	blocked := make(map[string]bool, len(older))
	for i := range older {
		older[i] = uuid.NewString()
		blocked[older[i]] = true
	}
	recent := uuid.NewString()
	cleanApplyFixtureProfiles(t, pool, append(older, recent)...)
	if _, err := pool.Exec(ctx, `insert into identity.users(id,email,created_at)
    select id, id::text || '@example.test', '2000-01-01T00:00:00Z'::timestamptz + n * interval '1 second'
    from unnest($1::uuid[]) with ordinality as fixture(id, n)`, older); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into identity.users(id,email,created_at) values($1,$2,'2001-01-01T00:00:00Z')`, recent, recent+"@example.test"); err != nil {
		t.Fatal(err)
	}
	wrapped := &auditProvisionWriteFailure{Repository: repo, blocked: blocked}
	h := NewHandler(wrapped, nil, nil, nil, nil, nil)
	prior := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(io.Discard, nil)))
	defer slog.SetDefault(prior)
	a, b := h.provisionApplyIdentities(ctx), h.provisionApplyIdentities(ctx)
	if a != 0 || b == 0 || wrapped.attempts >= 1000 {
		t.Fatalf("finished %d and %d, attempts %d", a, b, wrapped.attempts)
	}
	after, err := repo.GetApplicantProfile(ctx, recent)
	if err != nil || after == nil || after.ApplyInboxAddress == "" {
		t.Fatalf("new member did not get an inbox: %v", err)
	}

}

type auditCreditReadFailure struct{ *Repository }

func (r *auditCreditReadFailure) GetCreditBalance(context.Context, string, int) (int, error) {
	return 0, errors.New("simulated credit read failure")
}

func (r *auditCreditReadFailure) readCreditSnapshot(context.Context, string, pgtype.UUID, int) (creditSnapshot, error) {
	return creditSnapshot{}, errors.New("simulated credit read failure")
}

func TestAIApplyReportsUnavailableCreditBalance(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner := uuid.NewString()
	email := owner + "@example.test"
	cleanApplyFixtureProfiles(t, db.Pool(), owner)
	if _, err := db.Pool().Exec(ctx, `insert into identity.users(id,email) values($1,$2)`, owner, email); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	p := &profile.Profile{ID: owner, Email: email, PlanID: "pro", SubscriptionStatus: "active"}
	actual := newTestHandler(repo, fakeAuth{p: p}, kitResumes{}, aiApplyProfiles{p: p}, nil, nil)
	initial := actual.monthlyApplyCredits(ctx, p)
	balance, err := actual.creditBalance(ctx, p, initial)
	if err != nil || balance <= 0 {
		t.Fatalf("need a positive starting balance: %d (%v)", balance, err)
	}
	h := newTestHandler(&auditCreditReadFailure{repo}, fakeAuth{p: p}, kitResumes{}, aiApplyProfiles{p: p}, nil, nil)
	rec := httptest.NewRecorder()
	h.handleAIApplyOverview(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply", nil))
	var out struct{ Credits struct{ Balance *int } }
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if rec.Code != 200 || out.Credits.Balance != nil {
		t.Fatalf("expected unavailable balance, got status %d and balance %v", rec.Code, out.Credits.Balance)
	}
	check, err := actual.creditBalance(ctx, p, initial)
	if err != nil || check != balance {
		t.Fatalf("expected fault without a ledger change: %d, %v", check, err)
	}
}
