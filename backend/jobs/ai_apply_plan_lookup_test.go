package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-job/access/accesstest"
)

// planCodeEngine answers every plan check with code: 503 is a plan that could
// not be read, 402 one without the feature.
type planCodeEngine struct {
	jobcontract.EntitlementEngine
	code int
}

func (e planCodeEngine) Require(context.Context, jobcontract.ResolveOptions, string) (int, string) {
	return e.code, "plan"
}

func muxWithPlan(t *testing.T, store Store, code int) *http.ServeMux {
	t.Helper()
	invalidateAIApplyPacing()
	t.Cleanup(invalidateAIApplyPacing)
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	h.SetEntitlementEngine(planCodeEngine{EntitlementEngine: accesstest.Engine(), code: code})
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func TestDeferredEmailRunSurvivesAFailedPlanLookup(t *testing.T) {
	for code, wantCanceled := range map[int]bool{
		http.StatusServiceUnavailable: false, http.StatusPaymentRequired: true, http.StatusForbidden: true,
	} {
		store := &deferredEmailRunStore{}
		h := newTestHandler(store, nil, nil, aiApplyProfiles{p: proProfile()}, nil, nil)
		h.SetEntitlementEngine(planCodeEngine{EntitlementEngine: accesstest.Engine(), code: code})
		h.sendDeferredEmailRun(context.Background(), deferredEmailPacer{store: store}, store, dueEmailRun{
			ID: "run-1", ProfileID: testProfileID, ApplicationID: "app-1", Origin: "manual", ApplyURL: "mailto:jobs@acme.test",
		})
		canceled := len(store.reasons) == 1 && len(store.holds) == 0
		held := len(store.reasons) == 0 && len(store.holds) == 1
		if wantCanceled && !canceled || !wantCanceled && !held {
			t.Fatalf("%d: reasons=%v holds=%v, want canceled=%v", code, store.reasons, store.holds, wantCanceled)
		}
	}
}

func getRunnerStatus(mux *http.ServeMux, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/ai-apply/status", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestRunnerStatusFailsWhenThePlanCannotBeRead(t *testing.T) {
	const token = "ljx_status_plan"
	store := newReviewStore(token, true)
	if rec := getRunnerStatus(muxWithPlan(t, store, http.StatusServiceUnavailable), token); rec.Code != http.StatusServiceUnavailable || strings.Contains(rec.Body.String(), "entitled") {
		t.Fatalf("status = %d (%s), want 503", rec.Code, rec.Body.String())
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, lookupProfiles{err: errors.New("db down")}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	if rec := getRunnerStatus(mux, token); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status without a profile = %d, want 503", rec.Code)
	}
}

func TestFeatureAccessReportsAFailedCheckAsUnknown(t *testing.T) {
	if got := featureAccessFrom(http.StatusServiceUnavailable, "down"); got.Allowed || got.State != featureUnknown {
		t.Fatalf("access = %+v, want unknown", got)
	}
}

// A run claimed on Pro reports its result after Pro ends; it may not claim,
// log progress or ask for answers.
func TestRunnerFinishIsKeptAfterProEnds(t *testing.T) {
	const token = "ljx_finish_downgraded"
	store := newReviewStore(token, true)
	mux := muxWithPlan(t, store, http.StatusPaymentRequired)
	post := func(path, body string) int {
		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply"+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec.Code
	}
	run := "/runs/" + store.run.ID
	for _, path := range []string{"/claim", run + "/events", run + "/answers"} {
		if code := post(path, `{"runnerId":"runner-1","step":"fill","questions":[]}`); code != http.StatusPaymentRequired {
			t.Fatalf("%s = %d, want 402", path, code)
		}
	}
	if code := post(run+"/finish", `{"runnerId":"runner-2","outcome":"needs_user","reason":"captcha"}`); code != http.StatusConflict {
		t.Fatalf("another runner's finish = %d, want 409", code)
	}
	if code := post(run+"/finish", `{"runnerId":"runner-1","outcome":"needs_user","reason":"captcha"}`); code != http.StatusOK || strings.Join(store.finished, ",") != "needs_user captcha" {
		t.Fatalf("finish = %d finished=%v, want it kept", code, store.finished)
	}
	if code := post(run+"/proof", ``); code == http.StatusPaymentRequired {
		t.Fatal("proof is refused on the plan")
	}
}

type completeRunStore struct {
	*reviewStore
	completed int
}

func (s *completeRunStore) CompleteAIApplyRun(context.Context, string, string) (*AIApplyRun, error) {
	s.completed++
	cp := *s.run
	cp.Status = aiRunSubmitted
	return &cp, nil
}

func (s *completeRunStore) GrantMonthlyCredits(context.Context, string, int, string) (bool, error) {
	return false, nil
}

func TestDowngradedMemberCompletesOnlyAnUncertainSubmit(t *testing.T) {
	for reason, want := range map[string]int{"uncertain-submit": http.StatusOK, "captcha": http.StatusPaymentRequired} {
		store := &completeRunStore{reviewStore: newReviewStore("ljx_complete", true)}
		store.run.Status, store.run.Reason = aiRunNeedsUser, reason
		store.run.Steps = []AIApplyStep{{Step: "submit"}}
		rec := httptest.NewRecorder()
		muxWithPlan(t, store, http.StatusPaymentRequired).ServeHTTP(rec,
			httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/runs/"+store.run.ID+"/complete", nil))
		if rec.Code != want || (store.completed == 1) != (want == http.StatusOK) {
			t.Fatalf("%s: complete = %d (%s) completed=%d, want %d", reason, rec.Code, rec.Body.String(), store.completed, want)
		}
	}
}

type preferenceStore struct {
	*commercialTestStore
	saved *ApplyPreferences
}

func (s *preferenceStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return ApplyPreferences{}, nil
}

func (s *preferenceStore) UpsertApplyPreferences(_ context.Context, _ string, in ApplyPreferences) (ApplyPreferences, error) {
	s.saved = &in
	return in, nil
}

func (s *preferenceStore) PatchApplyPreferences(_ context.Context, _ string, in ApplyPreferences, _ []string) (ApplyPreferences, error) {
	s.saved = &in
	return in, nil
}

func TestFreeMemberSavesPreferencesWithAutopilotSent(t *testing.T) {
	store := &preferenceStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}}}
	rec := httptest.NewRecorder()
	muxWithPlan(t, store, http.StatusPaymentRequired).ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/jobs/apply-preferences",
		strings.NewReader(`{"titles":["SRE"],"remotePref":"remote","autopilotEnabled":true}`)))
	var out struct {
		Preferences ApplyPreferences `json:"preferences"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
		t.Fatalf("save = %d (%s)", rec.Code, rec.Body.String())
	}
	if store.saved == nil || store.saved.AutopilotEnabled || len(store.saved.Titles) != 1 {
		t.Fatalf("saved = %+v, want the titles with autopilot off", store.saved)
	}
}
