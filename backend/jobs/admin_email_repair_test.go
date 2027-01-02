package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type fakeEmailApplyRepairStore struct {
	Store
	dryCount    int
	repairCount int
	countCalls  int
	repairCalls int
}

func (f *fakeEmailApplyRepairStore) CountCanceledRetryingEmailApplies(context.Context) (int, error) {
	f.countCalls++
	return f.dryCount, nil
}

func (f *fakeEmailApplyRepairStore) RepairCanceledRetryingEmailApplies(context.Context) (int, error) {
	f.repairCalls++
	return f.repairCount, nil
}

func TestAdminRepairCanceledEmailAppliesDryRunAndExecute(t *testing.T) {
	store := &fakeEmailApplyRepairStore{dryCount: 4, repairCount: 4}
	admin := &profile.Profile{
		ID:           "77777777-7777-7777-7777-777777777777",
		AdminRole:    profile.RoleAdmin,
		AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage},
	}
	h := newTestHandler(store, fakeAuth{p: admin}, nil, nil, nil, nil)

	// Read-only dry-run reports candidate rows without calling Repair.
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/admin/outbox/email_apply/repair-canceled-retrying?dryRun=true", nil)
	rec := httptest.NewRecorder()
	h.handleAdminRepairCanceledEmailApplies(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("dryRun status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	var dryBody struct {
		DryRun      bool `json:"dryRun"`
		WouldRepair int  `json:"wouldRepair"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &dryBody); err != nil {
		t.Fatalf("decode dryRun body: %v", err)
	}
	if !dryBody.DryRun || dryBody.WouldRepair != 4 || store.countCalls != 1 || store.repairCalls != 0 {
		t.Fatalf("dryRun = %+v calls(count=%d repair=%d)", dryBody, store.countCalls, store.repairCalls)
	}

	// Executing without dryRun performs repair once.
	req = httptest.NewRequest(http.MethodPost, "/api/jobs/admin/outbox/email_apply/repair-canceled-retrying", nil)
	rec = httptest.NewRecorder()
	h.handleAdminRepairCanceledEmailApplies(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("repair status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	var execBody struct {
		Repaired int `json:"repaired"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &execBody); err != nil {
		t.Fatalf("decode repair body: %v", err)
	}
	if execBody.Repaired != 4 || store.repairCalls != 1 {
		t.Fatalf("exec = %+v repairCalls=%d", execBody, store.repairCalls)
	}

	// Non-admin caller is rejected cleanly.
	member := &profile.Profile{ID: testProfileID}
	memberHandler := newTestHandler(store, fakeAuth{p: member}, nil, nil, nil, nil)
	req = httptest.NewRequest(http.MethodPost, "/api/jobs/admin/outbox/email_apply/repair-canceled-retrying?dryRun=true", nil)
	rec = httptest.NewRecorder()
	memberHandler.handleAdminRepairCanceledEmailApplies(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("non-admin status = %d, want 403", rec.Code)
	}
}
