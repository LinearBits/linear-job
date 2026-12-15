package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5/pgconn"
)

var errFK = &pgconn.PgError{Code: "23503"}

// mutesAndFKStore layers failure modes over fakeFeatureStore.
type mutesAndFKStore struct {
	*fakeFeatureStore
	listed    []JobFilter
	muteErr   error
	bookErr   error
	watchErr  error
	webhook   string
	feedSaved *string
}

func (s *mutesAndFKStore) ListJobs(_ context.Context, f JobFilter) (JobsPage, error) {
	s.listed = append(s.listed, f)
	return JobsPage{}, nil
}
func (s *mutesAndFKStore) UpsertJobMute(ctx context.Context, pid, kind, tid, tv, reason string) (JobMuteDTO, error) {
	if s.muteErr != nil {
		return JobMuteDTO{}, s.muteErr
	}
	return s.fakeFeatureStore.UpsertJobMute(ctx, pid, kind, tid, tv, reason)
}
func (s *mutesAndFKStore) UpsertJobBookmark(ctx context.Context, pid, jobID, coll, note string, prio int) (JobBookmarkDTO, error) {
	if s.bookErr != nil {
		return JobBookmarkDTO{}, s.bookErr
	}
	return s.fakeFeatureStore.UpsertJobBookmark(ctx, pid, jobID, coll, note, prio)
}
func (s *mutesAndFKStore) UpsertCompanyWatch(ctx context.Context, pid, cid string, cats []string, remote bool, kw string) (CompanyWatchDTO, error) {
	if s.watchErr != nil {
		return CompanyWatchDTO{}, s.watchErr
	}
	return s.fakeFeatureStore.UpsertCompanyWatch(ctx, pid, cid, cats, remote, kw)
}
func (s *mutesAndFKStore) GetSavedSearchWebhook(context.Context, string) (string, error) {
	return s.webhook, nil
}
func (s *mutesAndFKStore) UpdateSavedSearchFeedSettings(_ context.Context, id, _, token, webhook string, _ bool) (SavedSearchFeedConfig, bool, error) {
	s.feedSaved = &webhook
	return SavedSearchFeedConfig{ID: id, FeedToken: token, WebhookURL: webhook}, true, nil
}

func muxFor(store Store, p *profile.Profile) *http.ServeMux {
	h := newTestHandler(store, fakeAuth{p: p}, richResumeSource{ownedResumeSource{id: testResumeID}}, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

const unknownID = "99999999-9999-9999-9999-999999999999"

func TestBoardListAppliesSignedInViewerMutesOnly(t *testing.T) {
	store := &mutesAndFKStore{fakeFeatureStore: &fakeFeatureStore{}}
	if rec := doJSONReq(t, muxFor(store, proProfile()), http.MethodGet, "/api/jobs/jobs", ""); rec.Code != 200 {
		t.Fatalf("list: %d %s", rec.Code, rec.Body.String())
	}
	guest := &profile.Profile{ID: "77777777-7777-7777-7777-777777777777", IsAnonymous: true}
	if rec := doJSONReq(t, muxFor(store, guest), http.MethodGet, "/api/jobs/jobs", ""); rec.Code != 200 {
		t.Fatalf("guest list: %d %s", rec.Code, rec.Body.String())
	}
	if len(store.listed) != 2 || store.listed[0].MutedBy != testProfileID || store.listed[1].MutedBy != "" {
		t.Fatalf("MutedBy = %+v, want the signed-in viewer then none for a guest", store.listed)
	}
}

func TestMutedByParamOnlyPassesUUIDs(t *testing.T) {
	if got := mutedByParam(testProfileID); got != testProfileID {
		t.Fatalf("uuid viewer dropped: %q", got)
	}
	for _, bad := range []string{"", "local-123", "not-a-uuid"} {
		if got := mutedByParam(bad); got != "" {
			t.Fatalf("mutedByParam(%q) = %q, want empty (the SQL casts it)", bad, got)
		}
	}
}

func TestMissingTargetsAre404NotFKFailures(t *testing.T) {
	store := &mutesAndFKStore{
		fakeFeatureStore: &fakeFeatureStore{},
		muteErr:          errMuteTargetNotFound,
		bookErr:          errFK,
		watchErr:         errUnknownCompany,
	}
	mux := muxFor(store, proProfile())
	for _, tc := range []struct{ path, body string }{
		{"/api/jobs/mutes", `{"kind":"job","targetId":"` + unknownID + `"}`},
		{"/api/jobs/mutes", `{"kind":"company","targetId":"` + unknownID + `"}`},
		{"/api/jobs/bookmarks", `{"jobId":"` + unknownID + `"}`},
		{"/api/jobs/company-watches", `{"companyId":"` + unknownID + `"}`},
	} {
		if rec := doJSONReq(t, mux, http.MethodPost, tc.path, tc.body); rec.Code != http.StatusNotFound {
			t.Errorf("POST %s %s = %d %s, want 404", tc.path, tc.body, rec.Code, rec.Body.String())
		}
	}
	store.watchErr = errFK
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/company-watches", `{"companyId":"`+unknownID+`"}`); rec.Code != http.StatusNotFound {
		t.Errorf("watch FK race = %d, want 404", rec.Code)
	}
}

type fkContactStore struct{ fakeContactStore }

func (s *fkContactStore) CreateContact(context.Context, ContactInput) (Contact, error) {
	return Contact{}, errFK
}
func (s *fkContactStore) UpdateContact(context.Context, ContactInput) (*Contact, error) {
	return nil, errFK
}

func TestContactsRejectUnknownCompanyAndMalformedFilters(t *testing.T) {
	store := &fkContactStore{fakeContactStore{existing: &Contact{ID: unknownID, FullName: "Ada"}}}
	h := &Handler{repo: store, auth: fakeAuthAllowing(testProfileID)}

	rec := httptest.NewRecorder()
	h.handleCreateContact(rec, httptest.NewRequest("POST", "/api/jobs/contacts",
		strings.NewReader(`{"fullName":"Ada","companyId":"`+unknownID+`"}`)))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("create with unknown company = %d %s, want 400", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	req := httptest.NewRequest("PATCH", "/api/jobs/contacts/"+unknownID, strings.NewReader(`{"companyId":"`+unknownID+`"}`))
	req.SetPathValue("id", unknownID)
	h.handleUpdateContact(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("patch with unknown company = %d %s, want 400", rec.Code, rec.Body.String())
	}
	for _, q := range []string{"applicationId=abc", "companyId=abc"} {
		rec = httptest.NewRecorder()
		h.handleListContacts(rec, httptest.NewRequest("GET", "/api/jobs/contacts?"+q, nil))
		if rec.Code != http.StatusBadRequest {
			t.Errorf("list ?%s = %d, want 400 instead of an unfiltered list", q, rec.Code)
		}
	}
	rec = httptest.NewRecorder()
	h.handleListContacts(rec, httptest.NewRequest("GET", "/api/jobs/contacts?companyId="+unknownID, nil))
	if rec.Code != http.StatusOK {
		t.Errorf("list with a valid id = %d, want 200", rec.Code)
	}
}

func TestDeclinedOffsetAboveListCeilingIs400(t *testing.T) {
	h := &Handler{repo: &fakeFeatureStore{}, auth: fakeAuthAllowing(testProfileID)}
	for _, offset := range []string{"3000000000", "10001", "99999999999999999999"} {
		rec := httptest.NewRecorder()
		h.handleListDeclinedJobs(rec, httptest.NewRequest("GET", "/api/jobs/review/declined?offset="+offset, nil))
		if rec.Code != http.StatusBadRequest {
			t.Errorf("offset=%s = %d, want 400", offset, rec.Code)
		}
	}
	// In range, parsing passes and the request reaches the store check.
	rec := httptest.NewRecorder()
	h.handleListDeclinedJobs(rec, httptest.NewRequest("GET", "/api/jobs/review/declined?offset=10000", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Errorf("offset=10000 = %d, want to pass validation", rec.Code)
	}
}

func TestOffersRejectValuesTheTableConstraintsRefuse(t *testing.T) {
	mux := featureMux(&fakeFeatureStore{}, false)
	base := `"companyName":"Acme","roleTitle":"Staff","baseSalary":100000`
	for _, bad := range []string{
		`"signOnBonus":-1`, `"equityTotal":-5`, `"benefitsAnnual":-1`, `"signOnBonus":3000000000`,
		`"annualBonusPct":-0.5`, `"annualBonusPct":301`,
		`"equityVestYears":0`, `"equityVestYears":11`, `"ptoDays":-1`, `"ptoDays":366`,
	} {
		if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/offers", "{"+base+","+bad+"}"); rec.Code != http.StatusBadRequest {
			t.Errorf("create %s = %d %s, want 400", bad, rec.Code, rec.Body.String())
		}
		if rec := doJSONReq(t, mux, http.MethodPatch, "/api/jobs/offers/"+testAppID, "{"+bad+"}"); rec.Code != http.StatusBadRequest {
			t.Errorf("patch %s = %d %s, want 400", bad, rec.Code, rec.Body.String())
		}
	}
	rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/offers", "{"+base+`,"ptoDays":0}`)
	if rec.Code != http.StatusCreated || !strings.Contains(rec.Body.String(), `"equityVestYears":4`) || !strings.Contains(rec.Body.String(), `"ptoDays":0`) {
		t.Fatalf("create defaults: %d %s", rec.Code, rec.Body.String())
	}
}

func TestPrepPatchValidatesLikeCreateAndListRejectsBadFilter(t *testing.T) {
	mux := featureMux(&fakeFeatureStore{}, false)
	path := "/api/jobs/prep/" + testAppID
	for _, bad := range []string{
		`{"roundName":""}`, `{"roundName":"   "}`, `{"roundName":"` + strings.Repeat("x", 121) + `"}`,
		`{"notes":"` + strings.Repeat("n", 8001) + `"}`, `{"questionsAsked":"` + strings.Repeat("q", 8001) + `"}`,
	} {
		if rec := doJSONReq(t, mux, http.MethodPatch, path, bad); rec.Code != http.StatusBadRequest {
			t.Errorf("patch %.40s = %d, want 400", bad, rec.Code)
		}
	}
	rec := doJSONReq(t, mux, http.MethodPatch, path, `{"roundName":"  Onsite  "}`)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"roundName":"Onsite"`) {
		t.Fatalf("valid patch: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/prep?applicationId=abc", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("prep list with malformed applicationId = %d, want 400", rec.Code)
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/prep?applicationId="+testAppID, ""); rec.Code != 200 {
		t.Fatalf("prep list with valid applicationId = %d", rec.Code)
	}
}

func TestSavedSearchFeedKeepsWebhookUnlessSent(t *testing.T) {
	store := &mutesAndFKStore{fakeFeatureStore: &fakeFeatureStore{}, webhook: "https://hooks.example.com/kept"}
	mux := muxFor(store, proProfile())
	path := "/api/jobs/saved-searches/" + testAppID + "/feed"

	rec := doJSONReq(t, mux, http.MethodPut, path, `{"enableFeed":true}`)
	if rec.Code != 200 || store.feedSaved == nil || *store.feedSaved != "https://hooks.example.com/kept" {
		t.Fatalf("omitted webhookUrl must keep the stored one: %d %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `.rss"`) {
		t.Fatalf("feed URLs missing: %s", rec.Body.String())
	}
	rec = doJSONReq(t, mux, http.MethodPut, path, `{"enableFeed":true,"webhookUrl":""}`)
	if rec.Code != 200 || store.feedSaved == nil || *store.feedSaved != "" {
		t.Fatalf("explicit empty webhookUrl must clear it: %d %s", rec.Code, rec.Body.String())
	}
}

func TestSavedSearchFeedURLs(t *testing.T) {
	if j, r := savedSearchFeedURLs(""); j != "" || r != "" {
		t.Fatalf("feed off must have no URLs, got %q %q", j, r)
	}
	j, r := savedSearchFeedURLs("abc123")
	if j != "/api/jobs/feeds/abc123.json" || r != "/api/jobs/feeds/abc123.rss" {
		t.Fatalf("urls = %q %q", j, r)
	}
}

// autopilotPrefsStore persists apply preferences and the run's paused state.
type autopilotPrefsStore struct {
	Store
	prefs  ApplyPreferences
	paused []bool
}

func (s *autopilotPrefsStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return s.prefs, nil
}
func (s *autopilotPrefsStore) UpsertApplyPreferences(_ context.Context, _ string, in ApplyPreferences) (ApplyPreferences, error) {
	s.prefs = in
	return in, nil
}
func (s *autopilotPrefsStore) StartAutopilotRun(context.Context, string) error { return nil }
func (s *autopilotPrefsStore) UpdateAutopilotRunProgress(context.Context, string, int, int) error {
	return nil
}
func (s *autopilotPrefsStore) FinishAutopilotRun(context.Context, string, error) error { return nil }
func (s *autopilotPrefsStore) SetAutopilotRunPaused(_ context.Context, _ string, paused bool) error {
	s.paused = append(s.paused, paused)
	return nil
}
func (s *autopilotPrefsStore) GetAutopilotRun(context.Context, string) (AutopilotRun, error) {
	return AutopilotRun{}, nil
}

func TestPutPreferencesDisablingAutopilotPersistsPausedState(t *testing.T) {
	const pid = "88888888-8888-8888-8888-888888888888"
	store := &autopilotPrefsStore{prefs: ApplyPreferences{AutopilotEnabled: true, RemotePref: "any", MatchFloor: 60, DailyCap: 5}}
	h := &Handler{repo: store, auth: fakeAuthAllowing(pid)}
	put := func(body string) {
		t.Helper()
		rec := httptest.NewRecorder()
		h.handlePutApplyPreferences(rec, httptest.NewRequest("PUT", "/api/jobs/apply-preferences", strings.NewReader(body)))
		if rec.Code != 200 {
			t.Fatalf("put %s = %d %s", body, rec.Code, rec.Body.String())
		}
	}
	put(`{"autopilotEnabled":false,"remotePref":"any","matchFloor":60,"dailyCap":5}`)
	if len(store.paused) != 1 || !store.paused[0] {
		t.Fatalf("disabling must persist the paused run state, got %v", store.paused)
	}
	if !h.autopilotPausedPersisted(context.Background(), pid) {
		t.Fatal("disabling must also stop an in-flight pass")
	}
	// Saving with autopilot still off writes nothing, so "Off" never turns "Paused".
	put(`{"autopilotEnabled":false,"remotePref":"any","matchFloor":70,"dailyCap":5}`)
	if len(store.paused) != 1 {
		t.Fatalf("unchanged toggle rewrote the run state: %v", store.paused)
	}
}
