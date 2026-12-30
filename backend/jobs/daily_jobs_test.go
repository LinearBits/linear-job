package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access/accesstest"
)

type failingEngine struct{ jobcontract.EntitlementEngine }

func (failingEngine) SpendAllowance(context.Context, jobcontract.ResolveOptions, string, int, string, string, time.Time) (jobcontract.Allowance, bool, bool, error) {
	return jobcontract.Allowance{}, false, false, errors.New("ledger down")
}

func dailyJobHandler(limit int) (*Handler, *jobcontract.Profile) {
	engine := accesstest.Engine()
	engine.SetTrackedJobsLimit("free", limit)
	h := NewHandler(&fakeStore{}, fakeAuth{}, nil, nil, nil, nil)
	h.SetEntitlementEngine(engine)
	return h, &jobcontract.Profile{ID: testProfileID, PlanID: "free"}
}

func isDailyLimit(err error) bool {
	var limit *dailyJobLimitError
	return errors.As(err, &limit)
}

func TestDailyJobsStopAtTheLimit(t *testing.T) {
	ctx := context.Background()
	h, p := dailyJobHandler(2)
	undo, err := h.takeDailyJob(ctx, p, "a")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.takeDailyJob(ctx, p, "b"); err != nil {
		t.Fatal(err)
	}
	if _, err := h.takeDailyJob(ctx, p, "b"); err != nil {
		t.Fatalf("a counted job must stay free that day: %v", err)
	}
	if _, err := h.takeDailyJob(ctx, p, "c"); !isDailyLimit(err) {
		t.Fatalf("third job = %v, want the daily limit", err)
	}
	undo()
	if _, err := h.takeDailyJob(ctx, p, "c"); err != nil {
		t.Fatalf("a job given back must free its place: %v", err)
	}

	pro := &jobcontract.Profile{ID: "pro", PlanID: "pro", SubscriptionStatus: "active"}
	for i := range 30 {
		if _, err := h.takeDailyJob(ctx, pro, string(rune('a'+i))); err != nil {
			t.Fatalf("Pro job %d: %v", i, err)
		}
	}
}

func TestDailyJobsAllowWhenTheLedgerFails(t *testing.T) {
	h, p := dailyJobHandler(0)
	h.SetEntitlementEngine(failingEngine{accesstest.Engine()})
	if _, err := h.takeDailyJob(context.Background(), p, "a"); err != nil {
		t.Fatalf("a ledger failure must not block saving a job: %v", err)
	}
}

func TestApplyingCountsAJobAddedOnAnEarlierDay(t *testing.T) {
	ctx := context.Background()
	h, p := dailyJobHandler(1)
	if err := h.takeDailyApply(ctx, p, &Application{ID: "today", CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-72 * time.Hour)
	for range 2 {
		if err := h.takeDailyApply(ctx, p, &Application{ID: "old", CreatedAt: old}); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.takeDailyApply(ctx, p, &Application{ID: "older", CreatedAt: old}); !isDailyLimit(err) {
		t.Fatalf("second earlier job = %v, want the daily limit", err)
	}
}

func TestStartsApplying(t *testing.T) {
	for _, tc := range []struct {
		from, to string
		want     bool
	}{
		{"saved", "applied", true}, {"in_progress", "applied", true}, {"saved", "interviewing", true},
		{"tentative", "applied", true}, {"saved", "in_progress", false}, {"saved", "rejected", false},
		{"applied", "interviewing", false}, {"rejected", "applied", false}, {"applied", "saved", false},
	} {
		if got := startsApplying(tc.from, tc.to); got != tc.want {
			t.Errorf("startsApplying(%s, %s) = %v", tc.from, tc.to, got)
		}
	}
}

func TestDailyJobLimitResponse(t *testing.T) {
	h, p := dailyJobHandler(1)
	if _, err := h.takeDailyJob(context.Background(), p, "a"); err != nil {
		t.Fatal(err)
	}
	_, err := h.takeDailyJob(context.Background(), p, "b")
	rec := httptest.NewRecorder()
	if !writeDailyJobLimit(rec, err) || rec.Code != http.StatusPaymentRequired {
		t.Fatalf("refusal = %d %v", rec.Code, err)
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if message, _ := body["error"].(string); !strings.Contains(message, "1 job today") {
		t.Fatalf("message = %q", message)
	}
	if writeDailyJobLimit(httptest.NewRecorder(), errors.New("other")) {
		t.Fatal("only the daily limit is a 402")
	}
}
