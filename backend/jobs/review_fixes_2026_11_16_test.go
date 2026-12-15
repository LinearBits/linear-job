package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Re-tracking a job (CSV import, second save) may only move it forward and
// never reopens an ended application.
func TestStageAdvancesOnlyMovesForward(t *testing.T) {
	cases := []struct {
		current, next string
		want          bool
	}{
		{"saved", "applied", true},
		{"applied", "interviewing", true},
		{"interviewing", "offer", true},
		{"saved", "offer", true},
		{"interviewing", "rejected", true},
		{"offer", "withdrawn", true},
		{"interviewing", "applied", false},
		{"offer", "saved", false},
		{"applied", "saved", false},
		{"applied", "applied", false},
		{"rejected", "applied", false},
		{"rejected", "offer", false},
		{"withdrawn", "saved", false},
		{"rejected", "withdrawn", false},
	}
	for _, tc := range cases {
		if got := stageAdvances(tc.current, tc.next); got != tc.want {
			t.Errorf("stageAdvances(%q, %q) = %v, want %v", tc.current, tc.next, got, tc.want)
		}
	}
}

// A location whose country cannot be resolved must not pull every remote job
// in the catalog into the results.
func TestIncludeRemoteForNeedsAResolvedLocationCountry(t *testing.T) {
	no := false
	cases := []struct {
		name    string
		filter  JobFilter
		country string
		want    bool
	}{
		{"no location keeps remote", JobFilter{}, "", true},
		{"Remote keeps remote", JobFilter{Location: "Remote"}, "", true},
		{"lower-case remote keeps remote", JobFilter{Location: "remote"}, "", true},
		{"Remote, US keeps remote", JobFilter{Location: "Remote, US"}, "United States", true},
		{"Anywhere keeps remote", JobFilter{Location: "Anywhere"}, "", true},
		{"Worldwide keeps remote", JobFilter{Location: "Worldwide"}, "", true},
		{"a city containing remote letters is not remote", JobFilter{Location: "Remoteville"}, "", false},
		{"resolved city keeps remote", JobFilter{Location: "Austin, TX"}, "United States", true},
		{"bare unresolved city drops remote", JobFilter{Location: "London"}, "", false},
		{"explicit opt-out wins", JobFilter{Location: "Austin, TX", IncludeRemote: &no}, "United States", false},
		{"on-site filter drops remote", JobFilter{Location: "Austin, TX", WorkMode: "on_site"}, "United States", false},
	}
	for _, tc := range cases {
		if got := tc.filter.includeRemoteFor(tc.country); got != tc.want {
			t.Errorf("%s: includeRemoteFor = %v, want %v", tc.name, got, tc.want)
		}
	}
	if _, country, _ := locationFilterContext("London"); country != "" {
		t.Fatalf("bare London resolved to %q; the guard above no longer covers it", country)
	}
}

// An operator impersonating a member may not reveal their site passwords or
// spend their credits through AI Apply.
func TestAIApplyWritesRefusedWhileImpersonating(t *testing.T) {
	h := newTestHandler(nil, impersonatingApplyInboxAuth{fakeAuth{p: proProfile()}}, nil, nil, nil, nil)
	cases := []struct {
		name    string
		method  string
		path    string
		body    string
		pathID  string
		handler http.HandlerFunc
	}{
		{"reveal password", http.MethodGet, "/api/jobs/ai-apply/accounts/x/password", "", "11111111-1111-4111-8111-111111111111", h.handleRevealSiteAccountPassword},
		{"update site account", http.MethodPatch, "/api/jobs/ai-apply/accounts/x", `{}`, "11111111-1111-4111-8111-111111111111", h.handleUpdateSiteAccount},
		{"delete site account", http.MethodDelete, "/api/jobs/ai-apply/accounts/x", "", "11111111-1111-4111-8111-111111111111", h.handleDeleteSiteAccount},
		{"settings", http.MethodPut, "/api/jobs/ai-apply/settings", `{"enabled":true}`, "", h.handlePutAIApplySettings},
		{"queue", http.MethodPost, "/api/jobs/ai-apply/runs", `{"jobIds":["11111111-1111-4111-8111-111111111111"]}`, "", h.handleQueueAIApply},
		{"autopick", http.MethodPost, "/api/jobs/ai-apply/autopick", `{}`, "", h.handleAIApplyAutopick},
		{"approve from review deck", http.MethodPost, "/api/jobs/review/decision",
			`{"jobId":"11111111-1111-4111-8111-111111111111","decision":"apply","queueAiApply":true}`, "", h.handleReviewDecision},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
		req.Header.Set("Content-Type", "application/json")
		if tc.pathID != "" {
			req.SetPathValue("id", tc.pathID)
		}
		res := httptest.NewRecorder()
		tc.handler(res, req)
		if res.Code != http.StatusForbidden {
			t.Errorf("%s while impersonating = %d (%s), want 403", tc.name, res.Code, res.Body.String())
		}
	}

	// Control: the member's own session gets past the guard (the nil store
	// then answers 503), so the 403s above come from impersonation alone.
	own := newTestHandler(nil, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	for _, tc := range []struct {
		name    string
		handler http.HandlerFunc
	}{
		{"reveal password", own.handleRevealSiteAccountPassword},
		{"settings", own.handlePutAIApplySettings},
		{"queue", own.handleQueueAIApply},
		{"autopick", own.handleAIApplyAutopick},
	} {
		req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{}`))
		req.SetPathValue("id", "11111111-1111-4111-8111-111111111111")
		res := httptest.NewRecorder()
		tc.handler(res, req)
		if res.Code == http.StatusForbidden {
			t.Errorf("%s on the member's own session = 403 (%s)", tc.name, res.Body.String())
		}
	}
}

type feedSettingsStore struct {
	Store
	featureDiscoveryStore
	updates int
}

func (s *feedSettingsStore) GetSavedSearchWebhook(context.Context, string) (string, error) {
	return "", nil
}

func (s *feedSettingsStore) UpdateSavedSearchFeedSettings(_ context.Context, searchID, _, token, webhook string, _ bool) (SavedSearchFeedConfig, bool, error) {
	s.updates++
	return SavedSearchFeedConfig{ID: searchID, FeedToken: token, WebhookURL: webhook}, true, nil
}

// Credentials that outlive an impersonation session (the extension bearer
// token the AI Apply runner trusts, a saved-search feed URL or webhook) are
// never minted for the operator. Turning a feed off stays allowed.
func TestLongLivedCredentialsRefusedWhileImpersonating(t *testing.T) {
	const searchID = "11111111-1111-4111-8111-111111111111"
	post := func(h *Handler, handler func(*Handler) http.HandlerFunc, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
		req.SetPathValue("id", searchID)
		res := httptest.NewRecorder()
		handler(h)(res, req)
		return res
	}
	token := func(h *Handler) http.HandlerFunc { return h.handleCreateExtensionToken }
	feed := func(h *Handler) http.HandlerFunc { return h.handleUpdateSavedSearchFeed }

	store := &feedSettingsStore{}
	acting := newTestHandler(store, impersonatingApplyInboxAuth{fakeAuth{p: proProfile()}}, nil, nil, nil, nil)
	for _, tc := range []struct {
		name    string
		handler func(*Handler) http.HandlerFunc
		body    string
	}{
		{"extension token", token, `{"name":"Chrome"}`},
		{"enable feed", feed, `{"enableFeed":true}`},
		{"rotate feed", feed, `{"enableFeed":true,"rotateToken":true}`},
		{"set webhook", feed, `{"webhookUrl":"https://hooks.example.com/x"}`},
	} {
		if res := post(acting, tc.handler, tc.body); res.Code != http.StatusForbidden {
			t.Errorf("%s while impersonating = %d (%s), want 403", tc.name, res.Code, res.Body.String())
		}
	}
	if store.updates != 0 {
		t.Fatalf("feed settings written %d times while impersonating", store.updates)
	}
	if res := post(acting, feed, `{"enableFeed":false,"webhookUrl":""}`); res.Code != http.StatusOK {
		t.Fatalf("turning a feed off while impersonating = %d (%s), want 200", res.Code, res.Body.String())
	}

	// Control: the member's own session mints both.
	own := newTestHandler(&feedSettingsStore{}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	if res := post(own, feed, `{"enableFeed":true}`); res.Code != http.StatusOK {
		t.Fatalf("member enabling a feed = %d (%s), want 200", res.Code, res.Body.String())
	}
	if res := post(own, token, `{"name":"Chrome"}`); res.Code == http.StatusForbidden {
		t.Fatalf("member creating an extension token = 403 (%s)", res.Body.String())
	}
}
