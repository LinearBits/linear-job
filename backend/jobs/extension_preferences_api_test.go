package jobs

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

func TestPatchedCompanies(t *testing.T) {
	stored := []string{"Initech", "Acme, Inc."}
	for _, tc := range []struct {
		name        string
		add, remove []string
		want        []string
		changed     bool
	}{
		{"nothing asked", nil, nil, stored, false},
		{"already there", []string{" initech "}, nil, stored, false},
		{"added once", []string{"Umbrella", "umbrella", " "}, nil, []string{"Initech", "Acme, Inc.", "Umbrella"}, true},
		{"removed in any case", nil, []string{"ACME, INC."}, []string{"Initech"}, true},
		{"moved by removing and adding", []string{"Initech"}, []string{"Initech"}, []string{"Acme, Inc.", "Initech"}, true},
	} {
		got, changed := patchedCompanies(stored, tc.add, tc.remove)
		if !reflect.DeepEqual(got, tc.want) || changed != tc.changed {
			t.Errorf("%s: %v changed=%v, want %v changed=%v", tc.name, got, changed, tc.want, tc.changed)
		}
	}
}

func TestExtensionExcludedCompaniesWritesOnlyThatList(t *testing.T) {
	const token = "ljx_excluded-companies"
	store := &profilePatchRecorder{extensionTestStore: &extensionTestStore{authTokenHash: extensionTokenHash(token)}}
	mux := extensionTestMux(store)
	patch := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPatch, "/api/extension/v1/excluded-companies", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}
	rec := patch(`{"add":["Acme"],"remove":[]}`)
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"excludedCompanies":["Acme"]}` {
		t.Fatalf("add: status %d body %s", rec.Code, rec.Body.String())
	}
	before, _ := store.GetApplyPreferences(t.Context(), "")
	before.ExcludedCompanies = []string{"Acme"}
	if store.prefEdits != 1 || !reflect.DeepEqual(store.prefIn, before) {
		t.Fatalf("%d writes, last %+v", store.prefEdits, store.prefIn)
	}
	if rec = patch(`{"remove":["Nobody"]}`); rec.Code != http.StatusOK || store.prefEdits != 1 {
		t.Fatalf("no change: status %d after %d writes", rec.Code, store.prefEdits)
	}
	if strings.TrimSpace(rec.Body.String()) != `{"excludedCompanies":[]}` {
		t.Fatalf("an empty list must be [], got %s", rec.Body.String())
	}

	names := make([]string, maxPrefArrayItems+1)
	for i := range names {
		names[i] = "Company " + strconv.Itoa(i)
	}
	full, _ := json.Marshal(map[string]any{"add": names})
	if rec = patch(string(full)); rec.Code != http.StatusConflict || store.prefEdits != 1 {
		t.Fatalf("over the limit: status %d after %d writes, want 409 and no write", rec.Code, store.prefEdits)
	}
}

func TestExtensionBootstrapReportsThePlan(t *testing.T) {
	const token = "ljx_bootstrap-features"
	for _, tc := range []struct {
		code int
		want string
	}{
		{0, featureGranted}, {http.StatusPaymentRequired, featureUpgrade}, {http.StatusForbidden, featureUnavailable},
	} {
		store := &extensionTestStore{authTokenHash: extensionTokenHash(token)}
		req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		muxWithPlan(t, store, tc.code).ServeHTTP(rec, req)
		var body struct {
			Capabilities []string                 `json:"capabilities"`
			Features     map[string]FeatureAccess `json:"features"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if rec.Code != http.StatusOK || body.Features["auto_apply"].State != tc.want {
			t.Fatalf("plan code %d: status %d features %+v", tc.code, rec.Code, body.Features)
		}
		if joined := strings.Join(body.Capabilities, " "); !strings.Contains(joined, "feature-access") || !strings.Contains(joined, "excluded-companies") {
			t.Fatalf("capabilities = %v", body.Capabilities)
		}
	}
}
