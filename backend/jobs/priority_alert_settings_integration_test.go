package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

func TestPriorityAlertSettingsRespectAccountAndDelivery(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	owner := &profile.Profile{ID: uuid.NewString(), PlanID: "free"}
	if _, err := db.Pool().Exec(ctx, "insert into public.profiles(id) values($1)", owner.ID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := db.Pool().Exec(ctx, "delete from public.profiles where id=$1", owner.ID); err != nil {
			t.Error(err)
		}
	})
	ss, err := repo.CreateSavedSearch(ctx, SavedSearchInput{
		ProfileID: owner.ID, Name: "Backend roles", Cadence: "instant",
		Channels: []string{"inbox"}, Timezone: "UTC", DailyCap: 20, Active: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	handler := NewHandler(repo, fakeAuth{p: owner}, nil, nil, nil, nil)
	list := func(wantAvailable, wantOptIn bool) {
		t.Helper()
		rec := httptest.NewRecorder()
		handler.handleListSavedSearches(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/saved-searches", nil))
		var response struct {
			PriorityAlertsAvailable bool          `json:"priorityAlertsAvailable"`
			SavedSearches           []SavedSearch `json:"savedSearches"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		if rec.Code != http.StatusOK || response.PriorityAlertsAvailable != wantAvailable ||
			len(response.SavedSearches) != 1 || response.SavedSearches[0].PriorityAlerts != wantOptIn {
			t.Fatalf("list status or flags differ from availability=%v opt-in=%v: %d %s", wantAvailable, wantOptIn, rec.Code, rec.Body)
		}
	}
	patch := func(body string, want int) {
		t.Helper()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPatch, "/api/jobs/saved-searches/"+ss.ID, strings.NewReader(body))
		req.SetPathValue("id", ss.ID)
		handler.handleUpdateSavedSearch(rec, req)
		if rec.Code != want {
			t.Fatalf("PATCH %s returned %d, want %d: %s", body, rec.Code, want, rec.Body)
		}
	}
	optInTime := func() *SavedSearch {
		t.Helper()
		saved, err := repo.GetSavedSearch(ctx, ss.ID, owner.ID)
		if err != nil || saved == nil {
			t.Fatalf("read saved search: %v", err)
		}
		return saved
	}

	list(false, false)
	handler.SetPriorityAlertSources([]string{" greenhouse "})
	list(false, false)
	patch(`{"priorityAlerts":true}`, http.StatusForbidden)
	owner.PlanID, owner.SubscriptionStatus = "pro", "active"
	list(true, false)
	patch(`{"priorityAlerts":true,"cadence":"hourly"}`, http.StatusBadRequest)
	patch(`{"priorityAlerts":true,"channels":["inbox","email"]}`, http.StatusBadRequest)
	patch(`{"priorityAlerts":true}`, http.StatusOK)
	list(true, true)
	initial := optInTime().PriorityAlertsEnabledAt
	if initial == nil {
		t.Fatal("explicit opt-in did not store a start time")
	}
	patch(`{"name":"Backend openings"}`, http.StatusOK)
	patch(`{"priorityAlerts":true}`, http.StatusOK)
	if at := optInTime().PriorityAlertsEnabledAt; at == nil || !at.Equal(*initial) {
		t.Fatal("normal edits and repeated enable requests must preserve the opt-in time")
	}
	patch(`{"channels":["inbox","email"]}`, http.StatusOK)
	list(true, false)
	patch(`{"priorityAlerts":true,"channels":["inbox"]}`, http.StatusOK)
	_, found, err := repo.UpdateSavedSearchFeedSettings(ctx, ss.ID, owner.ID, "", "https://example.invalid/webhook", false)
	if err != nil || !found {
		t.Fatalf("store webhook preference: %v", err)
	}
	list(true, false)
	patch(`{"priorityAlerts":true}`, http.StatusBadRequest)
	owner.PlanID, owner.SubscriptionStatus = "free", ""
	handler.SetPriorityAlertSources(nil)
	list(false, false)
	patch(`{"priorityAlerts":false,"cadence":"daily","channels":["email"]}`, http.StatusOK)
	if got := optInTime(); got.Cadence != "daily" || len(got.Channels) != 2 || got.Channels[1] != "email" {
		t.Fatalf("standard settings must remain editable on Free: %+v", got)
	}
}
