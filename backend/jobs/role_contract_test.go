package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/access/accesstest"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestHandleListJobsParsesTheRoleFilter(t *testing.T) {
	store := &filterCaptureStore{}
	res := httptest.NewRecorder()
	listJobsHandler(store).ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/jobs?role=Backend,%20ai,backend", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", res.Code)
	}
	if !reflect.DeepEqual(store.filter.Roles, []string{"backend", "ai"}) {
		t.Fatalf("roles = %v, want [backend ai]", store.filter.Roles)
	}

	res = httptest.NewRecorder()
	listJobsHandler(&filterCaptureStore{}).ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/jobs?role=backend,other", nil))
	if res.Code != http.StatusBadRequest || !strings.Contains(res.Body.String(), "invalid role: other") {
		t.Fatalf("status = %d body = %s, want 400 naming the role", res.Code, res.Body.String())
	}
}

func TestServedRoleCategoryNeverServesOther(t *testing.T) {
	cases := []struct {
		stored, title, want string
	}{
		{"backend", "Anything", "backend"},
		{"", "Senior iOS Engineer", "mobile"},
		{"other", "Software Engineer", ""},
		{"", "Registered Nurse", ""},
	}
	for _, tc := range cases {
		if got := servedRoleCategory(tc.stored, tc.title, ""); got != tc.want {
			t.Errorf("servedRoleCategory(%q, %q) = %q, want %q", tc.stored, tc.title, got, tc.want)
		}
	}
}

func TestSavedFilterKeepsOnlyKnownRoles(t *testing.T) {
	raw, filter, err := normalizeSavedFilter(json.RawMessage(`{"roles":["Backend","other","backend","ai"]}`))
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(filter.Roles, []string{"backend", "ai"}) {
		t.Fatalf("roles = %v", filter.Roles)
	}
	if !strings.Contains(string(raw), `"roles":["backend","ai"]`) {
		t.Fatalf("stored filter = %s", raw)
	}
	if jf := filter.toJobFilter("", 0, 10); !reflect.DeepEqual(jf.Roles, []string{"backend", "ai"}) {
		t.Fatalf("job filter roles = %v", jf.Roles)
	}
}

func TestDigestLinksOpenTheSearchPage(t *testing.T) {
	data := buildSavedSearchDigest("https://app.test", SavedSearch{ID: "s 1", Name: "Go"}, []JobSummary{{ID: "j1", Title: "Go Engineer"}}, 0)
	if data.ActionURL != "https://app.test/jobs/search?savedSearch=s+1" ||
		data.UnsubscribeURL != "https://app.test/jobs/search?savedSearch=s+1&unsubscribe=1" ||
		data.Jobs[0].ActionURL != "https://app.test/jobs/search?savedSearch=s+1&job=j1" {
		t.Fatalf("digest links = %q %q %q", data.ActionURL, data.UnsubscribeURL, data.Jobs[0].ActionURL)
	}
}

func TestCreditsResponseMarksUnlimitedAccounts(t *testing.T) {
	got := creditsResponse(3, 5, []CreditLedgerEntry{})
	if got.Unlimited || got.MonthlyAllowance == nil || *got.MonthlyAllowance != 5 || got.Balance != 3 {
		t.Fatalf("member credits = %+v", got)
	}
	uncapped := creditsResponse(999990, unlimitedApplyAllowance, []CreditLedgerEntry{})
	if !uncapped.Unlimited || uncapped.MonthlyAllowance != nil {
		t.Fatalf("uncapped plan credits = %+v", uncapped)
	}
	raw, _ := json.Marshal(uncapped)
	if !strings.Contains(string(raw), `"monthlyAllowance":null`) || !strings.Contains(string(raw), `"ledger":[]`) {
		t.Fatalf("credits json = %s", raw)
	}
	// Staff see the real allowance they are granted, not "Unlimited".
	staff := &profile.Profile{ID: "p2", IsAdmin: true}
	allowance := access.MonthlyApplyCredits(context.Background(), nil, staff)
	if staffCredits := creditsResponse(7, allowance, []CreditLedgerEntry{}); staffCredits.Unlimited || staffCredits.MonthlyAllowance == nil || *staffCredits.MonthlyAllowance != 200 {
		t.Fatalf("staff credits = %+v", staffCredits)
	}
}

func TestMarketEndpointsValidateTheirQuery(t *testing.T) {
	mux := http.NewServeMux()
	(&Handler{repo: &marketCaptureStore{}}).Register(mux)
	for _, target := range []string{
		"/api/jobs/companies/directory?sort=random",
		"/api/jobs/companies/directory?role=nurse",
		"/api/jobs/companies/directory?limit=0",
		"/api/jobs/companies/directory?offset=-1",
		"/api/jobs/market/pulse?window=1y",
	} {
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, target, nil))
		if res.Code != http.StatusBadRequest {
			t.Errorf("%s status = %d, want 400", target, res.Code)
		}
	}

	store := &marketCaptureStore{}
	mux = http.NewServeMux()
	(&Handler{repo: store}).Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/companies/directory?q=%20acme%20&role=ai,data&sort=new&limit=500&offset=20", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("directory status = %d", res.Code)
	}
	want := CompanyDirectoryFilter{Q: "acme", Roles: []string{"ai", "data"}, Sort: "new", Limit: maxDirectoryLimit, Offset: 20}
	if !reflect.DeepEqual(store.directory, want) {
		t.Fatalf("directory filter = %+v, want %+v", store.directory, want)
	}
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/market/pulse?window=30d", nil))
	if res.Code != http.StatusOK || store.windowDays != 30 || !strings.Contains(res.Body.String(), `"window":"30d"`) {
		t.Fatalf("pulse status = %d window = %d body = %s", res.Code, store.windowDays, res.Body.String())
	}
}

type marketCaptureStore struct {
	filterCaptureStore
	directory  CompanyDirectoryFilter
	windowDays int
	country    string
}

func (s *marketCaptureStore) CompanyDirectory(_ context.Context, f CompanyDirectoryFilter) (CompanyDirectory, error) {
	s.directory = f
	return CompanyDirectory{Companies: []DirectoryCompany{}}, nil
}

func (s *marketCaptureStore) MarketPulse(_ context.Context, windowDays int, country string) (MarketPulse, error) {
	s.windowDays, s.country = windowDays, country
	return MarketPulse{}, nil
}

// "us" and "united states" read the stored "United States" market instead
// of an empty one.
func TestMarketPulseNormalizesTheCountry(t *testing.T) {
	for _, raw := range []string{"us", "united%20states", "United%20States"} {
		store := &marketCaptureStore{}
		mux := http.NewServeMux()
		(&Handler{repo: store}).Register(mux)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/market/pulse?country="+raw, nil))
		if rec.Code != http.StatusOK || store.country != "United States" {
			t.Fatalf("country=%s → %d, store asked for %q", raw, rec.Code, store.country)
		}
	}
}

func TestFeatureAccessExplainsTheAIResumeLock(t *testing.T) {
	serve := func(h *Handler) map[string]FeatureAccess {
		t.Helper()
		mux := http.NewServeMux()
		h.Register(mux)
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/access", nil))
		if res.Code != http.StatusOK {
			t.Fatalf("status = %d", res.Code)
		}
		var body struct {
			Features map[string]FeatureAccess `json:"features"`
		}
		if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body.Features
	}
	member := &profile.Profile{ID: "11111111-1111-4111-8111-111111111111", PlanID: "pro", SubscriptionStatus: "active"}

	shipped := NewHandler(nil, fakeAuth{p: member}, nil, nil, nil, nil)
	shipped.SetEntitlementEngine(accesstest.EngineWithoutAIResume())
	got := serve(shipped)
	if ai := got["ai_resume"]; ai.Allowed || ai.State != "unavailable" || !strings.Contains(ai.Message, "not included in any plan") {
		t.Fatalf("ai_resume = %+v, want unavailable (no plan grants it)", ai)
	}
	if apply := got["auto_apply"]; !apply.Allowed || apply.State != "granted" {
		t.Fatalf("auto_apply = %+v", apply)
	}

	granted := newTestHandler(nil, fakeAuth{p: member}, nil, nil, nil, nil)
	if ai := serve(granted)["ai_resume"]; !ai.Allowed {
		t.Fatalf("ai_resume with a granting plan = %+v", ai)
	}
	free := newTestHandler(nil, fakeAuth{p: &profile.Profile{ID: member.ID, PlanID: "free"}}, nil, nil, nil, nil)
	if ai := serve(free)["ai_resume"]; ai.Allowed || ai.State != "upgrade" {
		t.Fatalf("ai_resume on free with a paid plan granting it = %+v, want upgrade", ai)
	}
	freeWithBYOK := newTestHandler(nil, fakeAuth{p: &profile.Profile{ID: member.ID, PlanID: "free"}}, nil, fakeAIKeys{key: "sk-free-byok", ok: true}, nil, nil)
	if ai := serve(freeWithBYOK)["ai_resume"]; !ai.Allowed || ai.State != "granted" {
		t.Fatalf("ai_resume on free with BYOK key = %+v, want granted", ai)
	}
	guest := newTestHandler(nil, fakeAuth{}, nil, nil, nil, nil)
	if ai := serve(guest)["ai_resume"]; ai.Allowed || ai.State != "signin" {
		t.Fatalf("guest ai_resume = %+v", ai)
	}
}

// A free-text board filter past the cap is refused, not run as a pattern.
func TestBoardRefusesOversizedTextFilters(t *testing.T) {
	mux := http.NewServeMux()
	(&Handler{repo: &marketCaptureStore{}}).Register(mux)
	for _, name := range boardTextParams {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/jobs?"+name+"="+strings.Repeat("a", maxBoardTextRunes+1), nil))
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), name) {
			t.Errorf("%s over the cap = %d %s", name, rec.Code, rec.Body.String())
		}
	}
}
