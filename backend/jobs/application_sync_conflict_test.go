package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestApplicationVersionAcceptsMissingBlankAndISOValues(t *testing.T) {
	for _, tc := range []struct {
		body string
		want string
		ok   bool
	}{
		{`{}`, "", true},
		{`{"v":null}`, "", true},
		{`{"v":"  "}`, "", true},
		{`{"v":"2026-12-14T10:00:00.123Z"}`, "2026-12-14T10:00:00.123Z", true},
		{`{"v":"2026-12-14T11:00:00.123456+01:00"}`, "2026-12-14T10:00:00.123456Z", true},
		{`{"v":"yesterday"}`, "", false},
		{`{"v":42}`, "", false},
	} {
		var got struct {
			V applicationVersion `json:"v"`
		}
		err := json.Unmarshal([]byte(tc.body), &got)
		if (err == nil) != tc.ok {
			t.Fatalf("%s: err = %v, want ok %v", tc.body, err, tc.ok)
		}
		if !tc.ok {
			continue
		}
		if tc.want == "" {
			if got.V.at != nil {
				t.Fatalf("%s: version = %v, want none", tc.body, got.V.at)
			}
			continue
		}
		if got.V.at == nil || got.V.at.UTC().Format(time.RFC3339Nano) != tc.want {
			t.Fatalf("%s: version = %v, want %s", tc.body, got.V.at, tc.want)
		}
	}
}

func patchApplication(t *testing.T, store *applicationMutationStore, body string, extension bool) *httptest.ResponseRecorder {
	t.Helper()
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	req := httptest.NewRequest(http.MethodPatch, "/applications/"+testAppID, strings.NewReader(body))
	req.SetPathValue("id", testAppID)
	req.Header.Set("Authorization", "Bearer ljx_mutation-test")
	req.Pattern = "PATCH /api/extension/v1/applications/{id}"
	rec := httptest.NewRecorder()
	if extension {
		h.handleExtensionPatchApplication(rec, req)
	} else {
		h.handleUpdateApplication(rec, req)
	}
	return rec
}

func patchApplicationOnBothClients(t *testing.T, store *applicationMutationStore, body string) map[bool]*httptest.ResponseRecorder {
	t.Helper()
	return map[bool]*httptest.ResponseRecorder{
		false: patchApplication(t, store, body, false),
		true:  patchApplication(t, store, body, true),
	}
}

func newApplicationMutationStore(current *Application) *applicationMutationStore {
	return &applicationMutationStore{
		extensionCompanionTestStore: &extensionCompanionTestStore{
			extensionTestStore: extensionTestStore{authTokenHash: extensionTokenHash("ljx_mutation-test"), application: current},
		},
	}
}

func TestApplicationPatchConflictReturnsCurrentRowOnBothClients(t *testing.T) {
	current := &Application{ID: testAppID, Status: "interviewing", Notes: "Edited on the web", Tags: []string{"remote"}}
	store := newApplicationMutationStore(current)
	store.updateErr = errApplicationVersionConflict
	for extension, rec := range patchApplicationOnBothClients(t, store, `{"notes":"From the popup","expectedUpdatedAt":"2026-12-14T10:00:00.123Z"}`) {
		if rec.Code != http.StatusConflict {
			t.Fatalf("extension=%v status = %d: %s", extension, rec.Code, rec.Body.String())
		}
		var body struct {
			Error  string `json:"error"`
			Code   string `json:"code"`
			Fields struct {
				Application Application `json:"application"`
			} `json:"fields"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body.Error != "This application changed somewhere else. Review the latest version and try again." || body.Code != "conflict" {
			t.Fatalf("extension=%v conflict body = %s", extension, rec.Body.String())
		}
		if body.Fields.Application.ID != testAppID || body.Fields.Application.Notes != "Edited on the web" || body.Fields.Application.Status != "interviewing" || len(body.Fields.Application.Tags) != 1 {
			t.Fatalf("extension=%v conflict application = %+v", extension, body.Fields.Application)
		}
	}
}

func TestApplicationPatchPassesExpectedVersionOnlyWhenSent(t *testing.T) {
	want := time.Date(2026, 12, 14, 10, 0, 0, 123_000_000, time.UTC)
	for _, tc := range []struct {
		body   string
		status int
		want   *time.Time
	}{
		{`{"notes":"x","expectedUpdatedAt":"2026-12-14T10:00:00.123Z"}`, http.StatusOK, &want},
		{`{"notes":"x"}`, http.StatusOK, nil},
		{`{"notes":"x","expectedUpdatedAt":""}`, http.StatusOK, nil},
		{`{"notes":"x","expectedUpdatedAt":"not a time"}`, http.StatusBadRequest, nil},
	} {
		for _, extension := range []bool{false, true} {
			store := newApplicationMutationStore(&Application{ID: testAppID, Status: "saved"})
			rec := patchApplication(t, store, tc.body, extension)
			if rec.Code != tc.status {
				t.Fatalf("extension=%v %s: status %d: %s", extension, tc.body, rec.Code, rec.Body.String())
			}
			got := store.lastUpdate.ExpectedUpdatedAt
			if (got == nil) != (tc.want == nil) || (got != nil && !got.Equal(*tc.want)) {
				t.Fatalf("extension=%v %s: expected version = %v, want %v", extension, tc.body, got, tc.want)
			}
		}
	}
}

func TestExtensionPatchAcceptsEveryWebStage(t *testing.T) {
	for _, stage := range []string{"saved", "applied", "interviewing", "offer", "accepted", "rejected", "withdrawn", "no_response"} {
		store := newApplicationMutationStore(&Application{ID: testAppID, Status: "applied"})
		for extension, rec := range patchApplicationOnBothClients(t, store, `{"status":"`+stage+`"}`) {
			if rec.Code != http.StatusOK {
				t.Fatalf("extension=%v stage %s: status %d: %s", extension, stage, rec.Code, rec.Body.String())
			}
		}
		if store.writes != 2 || store.lastUpdate.Status == nil || *store.lastUpdate.Status != stage {
			t.Fatalf("stage %s: writes=%d last=%+v", stage, store.writes, store.lastUpdate)
		}
	}
}

func TestKeptApplicationFieldsListsOnlyDifferingSentFields(t *testing.T) {
	notes, priority, action := "popup notes", "high", "Call back"
	follow := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	upd := ApplicationUpdate{Notes: &notes, SetTags: true, Tags: []string{"remote"}, Priority: &priority, NextAction: &action, SetNextFollowUpAt: true, NextFollowUpAt: &follow}
	app := &Application{Notes: "web notes", Tags: []string{"remote"}, Priority: "high", NextAction: "Email"}
	got := keptApplicationFields(upd, app)
	if want := []string{"notes", "nextAction", "nextFollowUpAt"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("kept = %v, want %v", got, want)
	}
	empty := ApplicationUpdate{SetTags: true, Tags: []string{}}
	if got := keptApplicationFields(empty, &Application{}); len(got) != 0 {
		t.Fatalf("empty tags against no tags = %v", got)
	}
}

type captureEditStore struct {
	*extensionCompanionTestStore
	result      extensionEditResult
	calls       int
	gotUpd      ApplicationUpdate
	gotEvent    string
	gotObserved *time.Time
}

func (s *captureEditStore) ApplyExtensionCaptureEdits(_ context.Context, _, _ string, upd ApplicationUpdate, clientEventID string, observed *time.Time) (extensionEditResult, error) {
	s.calls++
	s.gotUpd, s.gotEvent, s.gotObserved = upd, clientEventID, observed
	return s.result, nil
}

func putCapture(t *testing.T, store Store, token, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(rec, req)
	return rec
}

func TestExtensionCaptureKeepsNewerServerNotesAndReportsConflicts(t *testing.T) {
	const token = "ljx_capture-conflict"
	server := &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "saved", Notes: "Edited on the web", Tags: []string{"web"}, Priority: "high"}
	store := &captureEditStore{
		extensionCompanionTestStore: &extensionCompanionTestStore{extensionTestStore: extensionTestStore{
			authTokenHash: extensionTokenHash(token),
			captureRecord: &ExtensionCaptureRecord{ApplicationID: server.ID, MatchedBy: "canonicalUrl"},
			application:   server,
		}},
		result: extensionEditsKept,
	}
	rec := putCapture(t, store, token, `{"url":"https://jobs.example.com/1","clientEventId":"evt-2","observedUpdatedAt":"2026-12-14T10:00:00.123Z","notes":"Stale popup notes","tags":["popup"],"priority":"high"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Conflicts   []string    `json:"conflicts"`
		Application Application `json:"application"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(body.Conflicts, []string{"notes", "tags"}) || body.Application.Notes != "Edited on the web" {
		t.Fatalf("response = %s", rec.Body.String())
	}
	if store.calls != 1 || store.gotEvent != "evt-2" || store.gotObserved == nil || !store.gotObserved.Equal(time.Date(2026, 12, 14, 10, 0, 0, 123_000_000, time.UTC)) {
		t.Fatalf("guarded write call: calls=%d event=%q observed=%v", store.calls, store.gotEvent, store.gotObserved)
	}
	if store.gotUpd.Notes == nil || *store.gotUpd.Notes != "Stale popup notes" || !store.gotUpd.SetTags {
		t.Fatalf("guarded write update = %+v", store.gotUpd)
	}
	if store.lastUpdate.Notes != nil || store.lastUpdate.SetTags {
		t.Fatalf("kept fields were written after the capture: %+v", store.lastUpdate)
	}
}

func TestExtensionCaptureWritesEditsOnceWhenAppliedOrNew(t *testing.T) {
	const token = "ljx_capture-applied"
	app := &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "saved", Notes: "Popup notes"}
	for _, tc := range []struct {
		name          string
		existing      *ExtensionCaptureRecord
		result        extensionEditResult
		guardedCalls  int
		writtenAfter  bool
		wantConflicts bool
	}{
		{"existing row, edits applied", &ExtensionCaptureRecord{ApplicationID: app.ID}, extensionEditsApplied, 1, false, false},
		{"row vanished before the lock", &ExtensionCaptureRecord{ApplicationID: app.ID}, extensionEditsMissing, 1, true, false},
		{"new row", nil, extensionEditsApplied, 0, true, false},
	} {
		store := &captureEditStore{
			extensionCompanionTestStore: &extensionCompanionTestStore{extensionTestStore: extensionTestStore{
				authTokenHash: extensionTokenHash(token), captureRecord: tc.existing, application: app,
			}},
			result: tc.result,
		}
		rec := putCapture(t, store, token, `{"url":"https://jobs.example.com/2","notes":"Popup notes"}`)
		if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), `"conflicts"`) {
			t.Fatalf("%s: status %d: %s", tc.name, rec.Code, rec.Body.String())
		}
		if store.calls != tc.guardedCalls || (store.lastUpdate.Notes != nil) != tc.writtenAfter {
			t.Fatalf("%s: guarded=%d writtenAfter=%v", tc.name, store.calls, store.lastUpdate.Notes != nil)
		}
	}
}

func TestExtensionCaptureBodyLimitAndAppliedAt(t *testing.T) {
	const token = "ljx_capture-limits"
	store := &extensionTestStore{authTokenHash: extensionTokenHash(token), application: &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "applied"}}

	cjk := strings.Repeat("職務内容と応募資格", 7000)
	if rec := putCapture(t, store, token, `{"url":"https://jobs.example.com/cjk","description":"`+cjk+`"}`); rec.Code != http.StatusOK {
		t.Fatalf("CJK capture of %d bytes: status %d: %s", len(cjk), rec.Code, rec.Body.String())
	}

	huge := strings.Repeat("a", maxExtensionUpsertBytes)
	rec := putCapture(t, store, token, `{"url":"https://jobs.example.com/huge","description":"`+huge+`"}`)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized capture status = %d", rec.Code)
	}
	var tooLarge map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &tooLarge); err != nil || tooLarge["error"] != "payload too large" || tooLarge["code"] != "payload_too_large" {
		t.Fatalf("oversized capture body = %s", rec.Body.String())
	}

	recent := time.Now().Add(-2 * time.Hour).UTC().Format(time.RFC3339)
	for appliedAt, want := range map[string]int{
		recent:                 http.StatusOK,
		"2099-01-01T00:00:00Z": http.StatusBadRequest,
		"1999-12-31T00:00:00Z": http.StatusBadRequest,
	} {
		rec := putCapture(t, store, token, `{"url":"https://jobs.example.com/dated","status":"applied","appliedAt":"`+appliedAt+`"}`)
		if rec.Code != want {
			t.Fatalf("appliedAt %s: status %d, want %d: %s", appliedAt, rec.Code, want, rec.Body.String())
		}
	}
}

func TestExtensionStatusAndBatchStatusReturnNotesTagsAndVersion(t *testing.T) {
	const token = "ljx_status-notes"
	updatedAt := time.Date(2026, 12, 14, 10, 0, 0, 123_456_000, time.UTC)
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		captureRecord: &ExtensionCaptureRecord{ApplicationID: "33333333-3333-3333-3333-333333333333"},
		application:   &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "applied", Notes: "Web notes", UpdatedAt: updatedAt},
	}
	call := func(path, body string) map[string]any {
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		extensionTestMux(store).ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: status %d: %s", path, rec.Code, rec.Body.String())
		}
		var out map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	check := func(where string, got map[string]any) {
		t.Helper()
		if got["notes"] != "Web notes" || got["updatedAt"] != "2026-12-14T10:00:00.123456Z" {
			t.Fatalf("%s: %v", where, got)
		}
		if tags, ok := got["tags"].([]any); !ok || len(tags) != 0 {
			t.Fatalf("%s: tags = %#v, want []", where, got["tags"])
		}
	}
	check("status", call("/api/extension/v1/applications/status", `{"url":"https://jobs.example.com/1"}`))
	batch := call("/api/extension/v1/applications/batch-status", `{"items":[{"key":"card","url":"https://jobs.example.com/1"}]}`)
	match, _ := batch["matches"].(map[string]any)["card"].(map[string]any)
	check("batch-status", match)
	if match["applicationId"] != "33333333-3333-3333-3333-333333333333" || match["tracked"] != true || match["status"] != "applied" {
		t.Fatalf("batch match = %v", match)
	}
}

type profilePatchRecorder struct {
	*extensionTestStore
	profileFields []string
	profileIn     ApplicantProfile
	prefFields    []string
	prefIn        ApplyPreferences
	prefEdits     int
	extraSet      map[string]string
	extraRemove   []string
}

func (s *profilePatchRecorder) PatchApplicantProfile(_ context.Context, _ string, in ApplicantProfile, fields []string) (ApplicantProfile, error) {
	s.profileIn, s.profileFields = in, fields
	return in, nil
}

func (s *profilePatchRecorder) PatchApplyPreferences(_ context.Context, _ string, in ApplyPreferences, fields []string) (ApplyPreferences, error) {
	s.prefIn, s.prefFields = in, fields
	return in, nil
}

func (s *profilePatchRecorder) EditApplyPreferences(ctx context.Context, profileID string, edit func(*ApplyPreferences) (bool, error)) (ApplyPreferences, error) {
	stored, err := s.GetApplyPreferences(ctx, profileID)
	if err != nil {
		return ApplyPreferences{}, err
	}
	changed, err := edit(&stored)
	if err == nil && changed {
		s.prefIn, s.prefEdits = stored, s.prefEdits+1
	}
	return stored, err
}

func (s *profilePatchRecorder) SetApplicantProfileExtra(_ context.Context, _ string, set map[string]string, remove []string) error {
	s.extraSet, s.extraRemove = set, remove
	return nil
}

func TestProfileAndPreferenceWritesSendOnlyTheirFields(t *testing.T) {
	const token = "ljx_targeted-writes"
	store := &profilePatchRecorder{extensionTestStore: &extensionTestStore{authTokenHash: extensionTokenHash(token)}}
	mux := extensionTestMux(store)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/jobs/applicant-profile", strings.NewReader(`{"phone":" 555 0100 ","startMode":"asap","gpa":3.5,"updatedAt":"2026-01-01T00:00:00Z"}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("profile PUT status %d: %s", rec.Code, rec.Body.String())
	}
	fields := append([]string(nil), store.profileFields...)
	if !sameStringSet(fields, []string{"phone", "startMode", "startDate", "gpa", "gpaScale"}) || store.profileIn.Phone != "555 0100" || store.profileIn.GPAScale == nil {
		t.Fatalf("profile patch fields = %v, in = %+v", fields, store.profileIn)
	}

	req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/goal", strings.NewReader(`{"weeklyGoal":7}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !reflect.DeepEqual(store.prefFields, []string{"weeklyGoal"}) || store.prefIn.WeeklyGoal != 7 {
		t.Fatalf("weekly goal: status %d fields %v in %+v", rec.Code, store.prefFields, store.prefIn)
	}

	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	if err := h.setApplicantProfileExtra(context.Background(), proProfile().ID, map[string]string{"activeResumeId": "r1"}, []string{"activeResumeVariantId"}); err != nil {
		t.Fatal(err)
	}
	if store.extraSet["activeResumeId"] != "r1" || !reflect.DeepEqual(store.extraRemove, []string{"activeResumeVariantId"}) {
		t.Fatalf("extra write: set %v remove %v", store.extraSet, store.extraRemove)
	}
}

func TestCopyJSONFieldsCopiesOnlyNamedFields(t *testing.T) {
	stored := ApplyPreferences{WeeklyGoal: 10, DailyCap: 5, AutopilotEnabled: true, Titles: []string{"SRE"}}
	copyJSONFields(&stored, ApplyPreferences{WeeklyGoal: 7, DailyCap: 0}, []string{"weeklyGoal"})
	if stored.WeeklyGoal != 7 || stored.DailyCap != 5 || !stored.AutopilotEnabled || len(stored.Titles) != 1 {
		t.Fatalf("copied = %+v", stored)
	}
}

func sameStringSet(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	seen := map[string]int{}
	for _, v := range a {
		seen[v]++
	}
	for _, v := range b {
		seen[v]--
	}
	for _, n := range seen {
		if n != 0 {
			return false
		}
	}
	return true
}

func TestExtensionBootstrapHidesVaultWithoutVaultScope(t *testing.T) {
	const token = "ljx_bootstrap-no-vault"
	vault := ApplicantProfile{ProfileID: proProfile().ID, FullName: "Ada Lovelace", Phone: "555 0100", ApplyInboxAddress: "u_ada@careers.example.com", ApplyInboxEnabled: true}
	for _, tc := range []struct {
		name      string
		scopes    []string
		wantVault bool
	}{
		{"without vault:read", []string{scopeApplicationsRead, scopeApplicationsWrite}, false},
		{"with vault:read", []string{scopeApplicationsRead, scopeVaultRead}, true},
	} {
		store := &extensionTestStore{authTokenHash: extensionTokenHash(token), authScopes: tc.scopes, applicantProfile: vault}
		req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		extensionTestMux(store).ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: status %d: %s", tc.name, rec.Code, rec.Body.String())
		}
		var body map[string]json.RawMessage
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		hidden := string(body["profile"]) == "null" && string(body["answers"]) == "[]" && string(body["applyInboxAddress"]) == `""`
		if hidden == tc.wantVault || strings.Contains(rec.Body.String(), "Ada Lovelace") != tc.wantVault {
			t.Fatalf("%s: vault fields = profile %s answers %s inbox %s", tc.name, body["profile"], body["answers"], body["applyInboxAddress"])
		}
		if (store.enableInboxCalls > 0) != tc.wantVault {
			t.Fatalf("%s: apply inbox provisioned %d times", tc.name, store.enableInboxCalls)
		}
		for _, key := range []string{"apiVersion", "connected", "scopes", "preferences", "weeklyGoal", "applicationCounts"} {
			if _, ok := body[key]; !ok {
				t.Fatalf("%s: bootstrap lost %q: %s", tc.name, key, rec.Body.String())
			}
		}
	}
}
