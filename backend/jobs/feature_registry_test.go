package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestFeatureRegistryValidationAndDeterminism(t *testing.T) {
	t.Parallel()
	reg := NewFeatureRegistry()
	reg.Register(StaticFeatureModule{ID: "zeta-mod", Group: "apply", Description: "Z", Endpoints: []string{"GET /z"}})
	reg.Register(StaticFeatureModule{ID: "alpha-mod", Group: "pipeline", Description: "A", Endpoints: []string{"GET /a"}})

	got := reg.Names()
	if len(got) != 2 || got[0] != "alpha-mod" || got[1] != "zeta-mod" {
		t.Fatalf("expected sorted names [alpha-mod zeta-mod], got %v", got)
	}

	assertPanics := func(label string, fn func()) {
		t.Helper()
		defer func() {
			if recover() == nil {
				t.Fatalf("%s: expected panic", label)
			}
		}()
		fn()
	}
	assertPanics("nil module", func() { reg.Register(nil) })
	assertPanics("bad slug", func() { reg.Register(StaticFeatureModule{ID: "Bad Slug!"}) })
	assertPanics("duplicate", func() { reg.Register(StaticFeatureModule{ID: "alpha-mod"}) })
}

func TestCapabilitiesEndpointAndATSAdapters(t *testing.T) {
	t.Parallel()
	h := newTestHandler(&fakeStore{}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.registerElasticModules(mux)

	req := httptest.NewRequest(http.MethodGet, "/api/jobs/capabilities", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("capabilities status = %d body=%s", rec.Code, rec.Body.String())
	}
	var capResp CapabilitiesResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &capResp); err != nil {
		t.Fatalf("decode capabilities: %v", err)
	}
	if capResp.ModuleCount < 1 || capResp.ATSAdapterSize < 20 {
		t.Fatalf("unexpected capabilities summary: %+v", capResp)
	}

	req2 := httptest.NewRequest(http.MethodGet, "/api/jobs/ats/adapters?url=https://boards.greenhouse.io/acme/jobs/123", nil)
	rec2 := httptest.NewRecorder()
	mux.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("ats adapters status = %d body=%s", rec2.Code, rec2.Body.String())
	}
	var atsResp struct {
		Matched ATSAdapterSpec `json:"matched"`
		IsBoard bool           `json:"isBoard"`
	}
	if err := json.Unmarshal(rec2.Body.Bytes(), &atsResp); err != nil {
		t.Fatalf("decode ats adapter: %v", err)
	}
	if atsResp.Matched.ID != "greenhouse" || atsResp.Matched.AutomationTier != "full" || atsResp.IsBoard {
		t.Fatalf("unexpected greenhouse match: %+v", atsResp)
	}

	boardSpec := LookupATSAdapter("https://www.linkedin.com/jobs/view/12345", "")
	if boardSpec.ID != "job_board" || boardSpec.AutomationTier != "board_redirect" {
		t.Fatalf("expected board_redirect for LinkedIn, got %+v", boardSpec)
	}

	wdSpec := LookupATSAdapter("https://acme.wd5.myworkdayjobs.com/en-US/jobs/1", "")
	if wdSpec.ID != "workday" || !wdSpec.RequiresAccount {
		t.Fatalf("expected workday requiring account, got %+v", wdSpec)
	}

	if _, ok := storeCapability[aiApplyStore](h); ok {
		t.Log("fakeStore implements aiApplyStore")
	}
	_ = context.Background()
}
