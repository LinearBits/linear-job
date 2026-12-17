package jobs

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

type prefsOnlyStore struct {
	Store
	prefs ApplyPreferences
}

func (s *prefsOnlyStore) GetApplyPreferences(_ context.Context, _ string) (ApplyPreferences, error) {
	return s.prefs, nil
}

func (s *prefsOnlyStore) UpsertApplyPreferences(_ context.Context, _ string, in ApplyPreferences) (ApplyPreferences, error) {
	s.prefs = in
	return in, nil
}

func TestPutPreferencesKeepsFieldsItDidNotSend(t *testing.T) {
	const pid = "88888888-8888-8888-8888-888888888888"
	minSalary := 150000
	store := &prefsOnlyStore{prefs: ApplyPreferences{
		Titles: []string{"Staff Engineer"}, RemotePref: "remote", MatchFloor: 75, DailyCap: 5,
		Sources: []string{"greenhouse"}, MinSalary: &minSalary, SalaryCurrency: "EUR", WeeklyGoal: 20,
		LocationPrefs: []LocationPref{{Name: "Berlin"}}, Locations: []string{"Berlin"},
	}}
	h := &Handler{repo: store, auth: fakeAuthAllowing(pid)}
	rec := httptest.NewRecorder()
	h.handlePutApplyPreferences(rec, httptest.NewRequest("PUT", "/api/jobs/apply-preferences", strings.NewReader(`{"dailyCap":7}`)))
	if rec.Code != 200 {
		t.Fatalf("put = %d %s", rec.Code, rec.Body.String())
	}
	got := store.prefs
	if got.DailyCap != 7 {
		t.Fatalf("dailyCap = %d, want the sent 7", got.DailyCap)
	}
	if !slices.Equal(got.Titles, []string{"Staff Engineer"}) || got.RemotePref != "remote" || got.MatchFloor != 75 ||
		!slices.Equal(got.Sources, []string{"greenhouse"}) || got.MinSalary == nil || *got.MinSalary != 150000 ||
		got.SalaryCurrency != "EUR" || got.WeeklyGoal != 20 || !slices.Equal(got.Locations, []string{"Berlin"}) {
		t.Fatalf("a field the request did not send changed: %+v", got)
	}
}

func TestPreferenceWriteFieldsCoupleLocations(t *testing.T) {
	sent := map[string]json.RawMessage{"locationPrefs": nil, "dailyCap": nil, "updatedAt": nil}
	fields := preferenceWriteFields(sent)
	slices.Sort(fields)
	if !slices.Equal(fields, []string{"dailyCap", "locationPrefs", "locations"}) {
		t.Fatalf("fields = %v", fields)
	}
	if shared := sharedPreferenceWriteFields([]string{"titles", "dailyCap", "weeklyGoal"}); !slices.Equal(shared, []string{"dailyCap", "weeklyGoal"}) {
		t.Fatalf("shared = %v", shared)
	}
}
