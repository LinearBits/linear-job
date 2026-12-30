package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

type unavailableCreditActivityStore struct{ Store }

func (s unavailableCreditActivityStore) ListCreditLedger(context.Context, string) ([]CreditLedgerEntry, error) {
	return nil, errors.New("credit activity unavailable")
}

func TestCreditsSnapshotAccountsForOpenRuns(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	p := &profile.Profile{ID: uuid.NewString(), PlanID: "free"}
	if _, err := db.Pool().Exec(ctx, "insert into identity.users(id) values($1)", p.ID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), p.ID)
		if _, err := db.Pool().Exec(ctx, "delete from identity.users where id=$1", p.ID); err != nil {
			t.Error(err)
		}
	})

	read := func(store Store, query string) CreditsSummary {
		t.Helper()
		h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil)
		rec := httptest.NewRecorder()
		h.handleGetCredits(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/credits"+query, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("credits status %d: %s", rec.Code, rec.Body)
		}
		var out CreditsSummary
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}

	var appID string
	if err := db.Pool().QueryRow(ctx, `
		with app as (
		  insert into jobs.jobtrace_applications(profile_id,status,job_title,job_company)
		  values($1,'saved','Fixture role','Fixture company') returning id
		)
		insert into jobs.jobtrace_ai_apply_runs(profile_id,application_id,status,apply_url,ats_provider,site_key)
		select $1,id,'queued','https://jobs.example.test/role','generic','generic:jobs.example.test' from app
		returning application_id::text`, p.ID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	global := read(repo, "")
	if global.Balance != 5 || global.AvailableBalance != 4 || global.Reserved != 1 {
		t.Fatalf("global credits = %+v", global)
	}
	if len(global.Ledger) != 1 || global.Ledger[0].Delta != global.Balance {
		t.Fatalf("initial grant and balance disagree: %+v", global)
	}
	scoped := read(repo, "?applicationId="+appID)
	if scoped.Balance != 5 || scoped.AvailableBalance != 5 || scoped.Reserved != 0 {
		t.Fatalf("credits for application with its own queued run = %+v", scoped)
	}

	if _, err := db.Pool().Exec(ctx, `
with spent as (
  update jobs.jobtrace_apply_credits set balance = balance - 1 where profile_id = $1::uuid
)
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
values ($1::uuid, -1, 'assisted_apply', $2)`, p.ID, appID); err != nil {
		t.Fatalf("debit one credit: %v", err)
	}
	after := read(repo, "")
	if after.Balance != 4 || len(after.Ledger) != 2 || after.Ledger[0].Delta != -1 {
		t.Fatalf("debit and balance disagree: %+v", after)
	}
	fallback := read(unavailableCreditActivityStore{repo}, "")
	if fallback.Balance != 4 || !fallback.LedgerUnavailable || len(fallback.Ledger) != 0 {
		t.Fatalf("balance should remain available if activity fails: %+v", fallback)
	}
}
