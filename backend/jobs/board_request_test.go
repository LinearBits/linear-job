package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// eligibilityBoardStore is a board store whose viewer has a vault saying they
// need sponsorship outside Canada and hold no clearance.
type eligibilityBoardStore struct {
	*mutesAndFKStore
	vault    vaultEligibility
	coverage MatchCoverage
	rates    []FxRate
	reasons  []string
}

func (s *eligibilityBoardStore) VaultEligibility(context.Context, string) (vaultEligibility, error) {
	return s.vault, nil
}

func (s *eligibilityBoardStore) MatchCoverage(_ context.Context, resumeID, _ string) (MatchCoverage, error) {
	c := s.coverage
	c.ResumeID = resumeID
	return c, nil
}

func (s *eligibilityBoardStore) SetJobMuteReasonCode(_ context.Context, _, _, code string) error {
	s.reasons = append(s.reasons, code)
	return nil
}

func (s *eligibilityBoardStore) ListFxRates(context.Context) ([]FxRate, error) { return s.rates, nil }

func (s *eligibilityBoardStore) UpsertFxRate(_ context.Context, currency string, rate float64, source string) error {
	s.rates = append(s.rates, FxRate{Currency: currency, USDPerUnit: rate, Source: source})
	return nil
}

func newEligibilityBoardStore() *eligibilityBoardStore {
	return &eligibilityBoardStore{
		mutesAndFKStore: &mutesAndFKStore{fakeFeatureStore: &fakeFeatureStore{}},
		vault:           vaultEligibility{Sponsorship: sponsorshipNotFalse, OKCountries: []string{"Canada"}, ExcludeClearance: true},
		coverage:        MatchCoverage{Scored: 1200, Total: 4800},
	}
}

func TestBoardDefaultsEligibilityFromVault(t *testing.T) {
	store := newEligibilityBoardStore()
	rec := doJSONReq(t, muxFor(store, proProfile()), http.MethodGet, "/api/jobs/jobs", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list: %d %s", rec.Code, rec.Body.String())
	}
	f := store.listed[0]
	if f.Sponsorship != sponsorshipNotFalse || !f.ExcludeClearance || len(f.SponsorshipOKCountries) != 1 {
		t.Fatalf("filter = %+v", f)
	}
	var page JobsPage
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if page.Eligibility == nil || !page.Eligibility.Applied || !page.Eligibility.FromVault {
		t.Fatalf("eligibility = %+v", page.Eligibility)
	}
}

// Explicit off values win over the vault, and the page still reports what the
// vault implies so the controls can show it.
func TestBoardExplicitOffValuesOverrideVault(t *testing.T) {
	store := newEligibilityBoardStore()
	rec := doJSONReq(t, muxFor(store, proProfile()), http.MethodGet, "/api/jobs/jobs?sponsorship=any&excludeClearance=false", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list: %d %s", rec.Code, rec.Body.String())
	}
	if f := store.listed[0]; f.Sponsorship != "" || f.ExcludeClearance {
		t.Fatalf("filter = %+v", f)
	}
	var page JobsPage
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	e := page.Eligibility
	if e == nil || e.Applied || e.VaultSponsorship != sponsorshipNotFalse || !e.VaultExcludeClearance {
		t.Fatalf("eligibility = %+v", e)
	}
}

func TestBoardEligibleOnlyFalseAndGuestsSkipVault(t *testing.T) {
	store := newEligibilityBoardStore()
	if rec := doJSONReq(t, muxFor(store, proProfile()), http.MethodGet, "/api/jobs/jobs?eligibleOnly=false", ""); rec.Code != http.StatusOK {
		t.Fatalf("opt out: %d %s", rec.Code, rec.Body.String())
	}
	if f := store.listed[0]; f.Sponsorship != "" || f.ExcludeClearance {
		t.Fatalf("opted-out filter = %+v", f)
	}
	if rec := doJSONReq(t, muxFor(store, nil), http.MethodGet, "/api/jobs/jobs?sponsorship=not_false&excludeClearance=true&payTransparency=disclosed", ""); rec.Code != http.StatusOK {
		t.Fatalf("guest: %d %s", rec.Code, rec.Body.String())
	}
	if f := store.listed[1]; f.Sponsorship != sponsorshipNotFalse || !f.ExcludeClearance || !f.PayDisclosed || len(f.SponsorshipOKCountries) != 0 {
		t.Fatalf("guest filter = %+v", f)
	}
}

func TestBoardRejectsBadExtrasParams(t *testing.T) {
	store := newEligibilityBoardStore()
	mux := muxFor(store, proProfile())
	for _, q := range []string{"eligibleOnly=maybe", "sponsorship=perhaps", "excludeClearance=yes", "excludeCitizenship=yes", "payTransparency=hidden", "cursor=bogus"} {
		if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs?"+q, ""); rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: status = %d", q, rec.Code)
		}
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs?excludeCitizenship=true", ""); rec.Code != http.StatusOK {
		t.Fatalf("explicit excludeCitizenship=true: %d", rec.Code)
	} else if f := store.listed[len(store.listed)-1]; !f.ExcludeCitizenship || len(f.CitizenshipBarred) == 0 {
		t.Fatalf("expected ExcludeCitizenship filter applied, got %+v", f)
	}
}

func TestBoardCursorSetsKeysetAndDropsOffset(t *testing.T) {
	store := newEligibilityBoardStore()
	mux := muxFor(store, proProfile())
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs?sort=fresh&limit=20", ""); rec.Code != http.StatusOK {
		t.Fatalf("first page: %d", rec.Code)
	}
	cursor := nextBoardCursor(store.listed[0], 20, testSortKey)
	if cursor == "" {
		t.Fatal("no cursor")
	}
	rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs?sort=fresh&limit=20&offset=60&cursor="+cursor, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("cursor page: %d %s", rec.Code, rec.Body.String())
	}
	if f := store.listed[1]; len(f.AfterKey) != boardSortKeyLen || f.Offset != 0 {
		t.Fatalf("cursor filter = %+v", f)
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs?sort=salary&limit=20&cursor="+cursor, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("cursor replayed on another sort: %d", rec.Code)
	}
}

// The repository mints nextCursor from its remote-adjusted filter; page 2
// decodes it against the request's own, so both must fingerprint alike.
func TestBoardCursorSurvivesRemoteScopeAdjustment(t *testing.T) {
	for name, tc := range map[string]struct {
		query  string
		minted func(*JobFilter)
	}{
		"remote-only location": {"location=Remote%2C+US", func(f *JobFilter) { f.Remote, f.WorkMode = "true", "remote" }},
		"includeRemote=false":  {"location=Austin&includeRemote=false", func(f *JobFilter) { f.Remote = "false" }},
	} {
		t.Run(name, func(t *testing.T) {
			store := newEligibilityBoardStore()
			mux := muxFor(store, proProfile())
			if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs?sort=fresh&limit=20&"+tc.query, ""); rec.Code != http.StatusOK {
				t.Fatalf("first page: %d %s", rec.Code, rec.Body.String())
			}
			// What ListJobs hands nextBoardCursor after adjusting the scope.
			repoFilter := store.listed[0]
			tc.minted(&repoFilter)
			cursor := nextBoardCursor(repoFilter, 20, testSortKey)
			rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs?sort=fresh&limit=20&"+tc.query+"&cursor="+cursor, "")
			if rec.Code != http.StatusOK {
				t.Fatalf("page 2: %d %s", rec.Code, rec.Body.String())
			}
			if f := store.listed[1]; len(f.AfterKey) != boardSortKeyLen {
				t.Fatalf("page 2 filter = %+v", f)
			}
			// Another location is still another search.
			if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/jobs?sort=fresh&limit=20&location=Paris&cursor="+cursor, ""); rec.Code != http.StatusBadRequest {
				t.Fatalf("cursor replayed on another location: %d", rec.Code)
			}
		})
	}
}

func TestBoardFirstPageWithResumeCarriesCoverage(t *testing.T) {
	store := newEligibilityBoardStore()
	rec := doJSONReq(t, muxFor(store, proProfile()), http.MethodGet, "/api/jobs/jobs?resumeId="+testResumeID+"&sort=match", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list: %d %s", rec.Code, rec.Body.String())
	}
	var page JobsPage
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if page.MatchCoverage == nil || page.MatchCoverage.Scored != 1200 || page.MatchCoverage.Total != 4800 || page.MatchCoverage.ResumeID != testResumeID {
		t.Fatalf("coverage = %+v", page.MatchCoverage)
	}
}

func TestMuteStoresStructuredReason(t *testing.T) {
	store := newEligibilityBoardStore()
	mux := muxFor(store, proProfile())
	rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/mutes", `{"kind":"job","targetId":"`+testJobID+`","reasonCode":"Seniority"}`)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"reasonCode":"seniority"`) {
		t.Fatalf("mute: %d %s", rec.Code, rec.Body.String())
	}
	if len(store.reasons) != 1 || store.reasons[0] != "seniority" {
		t.Fatalf("reasons = %v", store.reasons)
	}
	for _, body := range []string{
		`{"kind":"job","targetId":"` + testJobID + `","reasonCode":"vibes"}`,
		`{"kind":"keyword","targetValue":"crypto","reasonCode":"pay"}`,
	} {
		if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/mutes", body); rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: status = %d", body, rec.Code)
		}
	}
}

func TestFxRatesAdminOnly(t *testing.T) {
	store := newEligibilityBoardStore()
	body := `{"rates":[{"currency":"eur","usdPerUnit":1.1}]}`
	if rec := doJSONReq(t, muxFor(store, proProfile()), http.MethodPut, "/api/jobs/admin/fx-rates", body); rec.Code != http.StatusForbidden {
		t.Fatalf("member PUT: %d", rec.Code)
	}
	if rec := doJSONReq(t, muxFor(store, proProfile()), http.MethodGet, "/api/jobs/admin/fx-rates", ""); rec.Code != http.StatusForbidden {
		t.Fatalf("member GET: %d", rec.Code)
	}
	if len(store.rates) != 0 {
		t.Fatalf("member wrote rates: %+v", store.rates)
	}
	admin := &profile.Profile{ID: "77777777-7777-7777-7777-777777777777", AdminRole: profile.RoleOwner}
	mux := muxFor(store, admin)
	if rec := doJSONReq(t, mux, http.MethodPut, "/api/jobs/admin/fx-rates", `{"rates":[{"currency":"EUR","usdPerUnit":-1}]}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad rate: %d", rec.Code)
	}
	if rec := doJSONReq(t, mux, http.MethodPut, "/api/jobs/admin/fx-rates", body); rec.Code != http.StatusOK {
		t.Fatalf("admin PUT: %d %s", rec.Code, rec.Body.String())
	}
	if len(store.rates) != 1 || store.rates[0].Currency != "EUR" || store.rates[0].Source != "admin" {
		t.Fatalf("rates = %+v", store.rates)
	}
}
