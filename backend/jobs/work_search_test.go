package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// fakeWorkSearchStore keeps activities per profile in memory, newest first.
type fakeWorkSearchStore struct {
	Store
	rows      map[string]map[string]WorkSearchActivity
	full      bool
	putErr    error
	lastInput *WorkSearchActivityInput
	imported  [][]WorkSearchActivityInput
}

func newFakeWorkSearchStore() *fakeWorkSearchStore {
	return &fakeWorkSearchStore{rows: map[string]map[string]WorkSearchActivity{}}
}

func (s *fakeWorkSearchStore) toActivity(in WorkSearchActivityInput, created time.Time) WorkSearchActivity {
	return WorkSearchActivity{
		ID: in.ClientID, Date: in.Date.Format(time.DateOnly), Category: in.Category,
		Organization: in.Organization, RoleOrTopic: in.RoleOrTopic, ContactPerson: in.ContactPerson,
		Method: in.Method, Result: in.Result, Notes: in.Notes, CreatedAt: created, UpdatedAt: time.Now(),
	}
}

func (s *fakeWorkSearchStore) ListWorkSearchActivities(_ context.Context, profileID string, limit int) ([]WorkSearchActivity, error) {
	out := []WorkSearchActivity{}
	for _, a := range s.rows[profileID] {
		out = append(out, a)
	}
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (s *fakeWorkSearchStore) PutWorkSearchActivity(_ context.Context, profileID string, in WorkSearchActivityInput, _ int) (WorkSearchActivity, bool, error) {
	s.lastInput = &in
	if s.putErr != nil {
		return WorkSearchActivity{}, false, s.putErr
	}
	if s.rows[profileID] == nil {
		s.rows[profileID] = map[string]WorkSearchActivity{}
	}
	existing, ok := s.rows[profileID][in.ClientID]
	if !ok && s.full {
		return WorkSearchActivity{}, false, errWorkSearchFull
	}
	created := time.Now()
	if ok {
		created = existing.CreatedAt
	} else if in.CreatedAt != nil {
		created = *in.CreatedAt
	}
	a := s.toActivity(in, created)
	s.rows[profileID][in.ClientID] = a
	return a, !ok, nil
}

func (s *fakeWorkSearchStore) ImportWorkSearchActivities(_ context.Context, profileID string, in []WorkSearchActivityInput, _ int) (WorkSearchImportOutcome, error) {
	s.imported = append(s.imported, in)
	out := WorkSearchImportOutcome{Imported: []string{}, Existing: []string{}, Full: []string{}}
	if s.rows[profileID] == nil {
		s.rows[profileID] = map[string]WorkSearchActivity{}
	}
	for _, item := range in {
		if _, ok := s.rows[profileID][item.ClientID]; ok {
			out.Existing = append(out.Existing, item.ClientID)
			continue
		}
		if s.full {
			out.Full = append(out.Full, item.ClientID)
			continue
		}
		s.rows[profileID][item.ClientID] = s.toActivity(item, time.Now())
		out.Imported = append(out.Imported, item.ClientID)
	}
	return out, nil
}

func (s *fakeWorkSearchStore) DeleteWorkSearchActivity(_ context.Context, profileID, clientID string) (bool, error) {
	_, ok := s.rows[profileID][clientID]
	delete(s.rows[profileID], clientID)
	return ok, nil
}

type impersonatingWorkSearchAuth struct{ allowAuth }

func (impersonatingWorkSearchAuth) IsImpersonating(context.Context) bool { return true }

type guestWorkSearchAuth struct{}

func (guestWorkSearchAuth) ProfileFromRequest(context.Context, *http.Request) (*profile.Profile, int, string) {
	return &profile.Profile{ID: "guest", IsAnonymous: true}, 0, ""
}
func (guestWorkSearchAuth) SessionsEnabled() bool { return true }

func serveWorkSearch(h *Handler, method, path, body string) *httptest.ResponseRecorder {
	mux := http.NewServeMux()
	h.registerWorkSearchRoutes(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
	return rec
}

func errorOf(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var body struct {
		Error string `json:"error"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return body.Error
}

func workSearchToday() string { return time.Now().UTC().Format(time.DateOnly) }

func activityJSON(fields map[string]any) string {
	base := map[string]any{
		"date": workSearchToday(), "category": "job_fair", "organization": "City career expo",
		"roleOrTopic": "Hiring fair", "method": "In-person", "result": "Attended",
	}
	for k, v := range fields {
		base[k] = v
	}
	raw, _ := json.Marshal(base)
	return string(raw)
}

func TestParseWorkSearchActivityStrictRefusesWhatTheFormRefuses(t *testing.T) {
	now := time.Date(2026, 11, 18, 15, 0, 0, 0, time.UTC)
	valid := workSearchBody{Date: "2026-11-17", Category: "networking", Organization: "Rust meetup", RoleOrTopic: "Systems roles"}
	cases := []struct {
		name  string
		id    string
		edit  func(*workSearchBody)
		error string
	}{
		{"bad id", "evil'; drop", nil, "This activity has an id the work-search log does not use. Reload the page and log it again."},
		{"no date", "wsa_1", func(b *workSearchBody) { b.Date = "" }, "Pick the date you did this."},
		{"impossible date", "wsa_1", func(b *workSearchBody) { b.Date = "2026-02-30" }, "Pick the date you did this."},
		{"ancient date", "wsa_1", func(b *workSearchBody) { b.Date = "1980-01-01" }, "Pick the date you did this."},
		{"future date", "wsa_1", func(b *workSearchBody) { b.Date = "2026-11-21" }, "Log activities you have already done, not future ones."},
		{"bad category", "wsa_1", func(b *workSearchBody) { b.Category = "nap" }, "Pick the type of activity: application, interview, networking, job fair, workshop or other."},
		{"no employer", "wsa_1", func(b *workSearchBody) { b.Organization = "   " }, "Add the employer or organization."},
		{"no title", "wsa_1", func(b *workSearchBody) { b.RoleOrTopic = "" }, "Add the job title or what the event was about."},
		{"long employer", "wsa_1", func(b *workSearchBody) { b.Organization = strings.Repeat("é", 201) }, "Keep the employer or organization to 200 characters."},
		{"long notes", "wsa_1", func(b *workSearchBody) { b.Notes = strings.Repeat("n", 1001) }, "Keep the notes to 1,000 characters."},
		{"bad method", "wsa_1", func(b *workSearchBody) { b.Method = "Carrier pigeon" }, "Pick how you made contact: online, in person, phone, email or video."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			b := valid
			if tc.edit != nil {
				tc.edit(&b)
			}
			if _, problem := parseWorkSearchActivity(tc.id, b, now, false); problem != tc.error {
				t.Fatalf("problem = %q, want %q", problem, tc.error)
			}
		})
	}

	// A member a day ahead of UTC can log their own today.
	tomorrow := valid
	tomorrow.Date = "2026-11-19"
	if _, problem := parseWorkSearchActivity("wsa_1", tomorrow, now, false); problem != "" {
		t.Fatalf("tomorrow in UTC refused: %q", problem)
	}
	// 200 characters, counted as characters rather than bytes, fit.
	exact := valid
	exact.Organization = strings.Repeat("é", 200)
	if _, problem := parseWorkSearchActivity("wsa_1", exact, now, false); problem != "" {
		t.Fatalf("200 characters refused: %q", problem)
	}
}

func TestParseWorkSearchActivityCleansAndDefaults(t *testing.T) {
	now := time.Date(2026, 11, 18, 15, 0, 0, 0, time.UTC)
	in, problem := parseWorkSearchActivity(" wsa_1 ", workSearchBody{
		Date: "2026-11-17", Category: "interview", Organization: "  Acme\nHealth\x00 ",
		RoleOrTopic: "Staff\tengineer", Notes: "line one\nline two\x07", CreatedAt: "2026-11-01T10:00:00Z",
	}, now, false)
	if problem != "" {
		t.Fatal(problem)
	}
	if in.ClientID != "wsa_1" || in.Organization != "Acme Health" || in.RoleOrTopic != "Staff engineer" {
		t.Fatalf("text not cleaned: %+v", in)
	}
	if in.Notes != "line one\nline two" {
		t.Fatalf("notes = %q, want line breaks kept and control characters dropped", in.Notes)
	}
	if in.Result != "Interviewed" || in.Method != "Online" {
		t.Fatalf("defaults = result %q method %q", in.Result, in.Method)
	}
	if in.CreatedAt == nil || !in.CreatedAt.Equal(time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)) {
		t.Fatalf("createdAt = %v", in.CreatedAt)
	}
	for _, raw := range []string{"", "yesterday", "2027-01-01T00:00:00Z"} {
		in, _ := parseWorkSearchActivity("wsa_1", workSearchBody{
			Date: "2026-11-17", Category: "other", Organization: "x", RoleOrTopic: "y", CreatedAt: raw,
		}, now, false)
		if in.CreatedAt != nil {
			t.Fatalf("createdAt %q was kept as %v", raw, in.CreatedAt)
		}
	}
}

func TestParseWorkSearchActivityLenientKeepsADevicesLog(t *testing.T) {
	now := time.Date(2026, 11, 18, 15, 0, 0, 0, time.UTC)
	in, problem := parseWorkSearchActivity("wsa_old", workSearchBody{
		Date: "2026-10-01", Category: "other", Organization: "", RoleOrTopic: strings.Repeat("r", 250),
		Method: "Fax", Notes: strings.Repeat("n", 1200),
	}, now, true)
	if problem != "" {
		t.Fatalf("a device entry was refused: %q", problem)
	}
	if in.Organization != "" || len([]rune(in.RoleOrTopic)) != 200 || len(in.Notes) != 1000 || in.Method != "Online" {
		t.Fatalf("lenient parse = %+v", in)
	}
	// An entry with no real date cannot be placed in any benefit week.
	if _, problem := parseWorkSearchActivity("wsa_old", workSearchBody{Date: "2026-13-01", Category: "other"}, now, true); problem == "" {
		t.Fatal("an impossible date was accepted")
	}
}

func TestPutWorkSearchActivityCreatesThenReplaces(t *testing.T) {
	store := newFakeWorkSearchStore()
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}

	rec := serveWorkSearch(h, http.MethodPut, "/api/jobs/work-search/activities/wsa_1", activityJSON(nil))
	if rec.Code != http.StatusCreated {
		t.Fatalf("create = %d %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Activity WorkSearchActivity `json:"activity"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body.Activity.ID != "wsa_1" || body.Activity.Organization != "City career expo" {
		t.Fatalf("created = %+v (%v)", body.Activity, err)
	}

	// The same id again replaces it: a retried save never duplicates.
	rec = serveWorkSearch(h, http.MethodPut, "/api/jobs/work-search/activities/wsa_1", activityJSON(map[string]any{"result": "Got a referral"}))
	if rec.Code != http.StatusOK {
		t.Fatalf("replace = %d %s", rec.Code, rec.Body.String())
	}
	if len(store.rows["p1"]) != 1 || store.rows["p1"]["wsa_1"].Result != "Got a referral" {
		t.Fatalf("rows = %+v", store.rows["p1"])
	}

	rec = serveWorkSearch(h, http.MethodPut, "/api/jobs/work-search/activities/wsa_2", activityJSON(map[string]any{"organization": ""}))
	if rec.Code != http.StatusBadRequest || errorOf(t, rec) != "Add the employer or organization." {
		t.Fatalf("missing employer = %d %q", rec.Code, errorOf(t, rec))
	}
	rec = serveWorkSearch(h, http.MethodPut, "/api/jobs/work-search/activities/wsa_2", `{"date":`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("broken json = %d", rec.Code)
	}

	store.full = true
	rec = serveWorkSearch(h, http.MethodPut, "/api/jobs/work-search/activities/wsa_3", activityJSON(nil))
	if rec.Code != http.StatusConflict || !strings.Contains(errorOf(t, rec), "up to 2,000 activities") {
		t.Fatalf("full = %d %q", rec.Code, errorOf(t, rec))
	}
	// A full record still takes edits to what it holds.
	rec = serveWorkSearch(h, http.MethodPut, "/api/jobs/work-search/activities/wsa_1", activityJSON(nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("edit while full = %d", rec.Code)
	}

	store.putErr = errors.New("connection reset")
	rec = serveWorkSearch(h, http.MethodPut, "/api/jobs/work-search/activities/wsa_1", activityJSON(nil))
	if rec.Code != http.StatusInternalServerError || strings.Contains(rec.Body.String(), "connection reset") {
		t.Fatalf("store failure = %d %s", rec.Code, rec.Body.String())
	}
}

func TestWorkSearchRoutesNeedTheMembersOwnSession(t *testing.T) {
	store := newFakeWorkSearchStore()
	guest := &Handler{repo: store, auth: guestWorkSearchAuth{}}
	if rec := serveWorkSearch(guest, http.MethodGet, "/api/jobs/work-search/activities", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("guest list = %d", rec.Code)
	}
	if rec := serveWorkSearch(guest, http.MethodPut, "/api/jobs/work-search/activities/wsa_1", activityJSON(nil)); rec.Code != http.StatusUnauthorized {
		t.Fatalf("guest put = %d", rec.Code)
	}

	operator := &Handler{repo: store, auth: impersonatingWorkSearchAuth{allowAuth{id: "p1"}}}
	for _, req := range []struct{ method, path, body string }{
		{http.MethodPut, "/api/jobs/work-search/activities/wsa_1", activityJSON(nil)},
		{http.MethodDelete, "/api/jobs/work-search/activities/wsa_1", ""},
		{http.MethodPost, "/api/jobs/work-search/activities/import", `{"activities":[]}`},
	} {
		if rec := serveWorkSearch(operator, req.method, req.path, req.body); rec.Code != http.StatusForbidden {
			t.Fatalf("%s while impersonating = %d", req.method, rec.Code)
		}
	}
	if rec := serveWorkSearch(operator, http.MethodGet, "/api/jobs/work-search/activities", ""); rec.Code != http.StatusOK {
		t.Fatalf("reading while impersonating = %d", rec.Code)
	}
	if len(store.rows["p1"]) != 0 {
		t.Fatal("an impersonated write reached the store")
	}
}

func TestDeleteWorkSearchActivityIsIdempotent(t *testing.T) {
	store := newFakeWorkSearchStore()
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}
	serveWorkSearch(h, http.MethodPut, "/api/jobs/work-search/activities/wsa_1", activityJSON(nil))
	for i := 0; i < 2; i++ {
		if rec := serveWorkSearch(h, http.MethodDelete, "/api/jobs/work-search/activities/wsa_1", ""); rec.Code != http.StatusNoContent {
			t.Fatalf("delete #%d = %d", i+1, rec.Code)
		}
	}
	if len(store.rows["p1"]) != 0 {
		t.Fatalf("rows left = %+v", store.rows["p1"])
	}
	if rec := serveWorkSearch(h, http.MethodDelete, "/api/jobs/work-search/activities/not-ours", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad id = %d", rec.Code)
	}
}

func TestImportWorkSearchActivitiesReportsEveryEntry(t *testing.T) {
	store := newFakeWorkSearchStore()
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}
	serveWorkSearch(h, http.MethodPut, "/api/jobs/work-search/activities/wsa_have", activityJSON(nil))

	payload := `{"activities":[` +
		activityJSON(map[string]any{"id": "wsa_new", "organization": "", "createdAt": ""}) + `,` +
		activityJSON(map[string]any{"id": "wsa_have", "organization": "Stale copy"}) + `,` +
		activityJSON(map[string]any{"id": "wsa_bad", "date": "2026-02-30"}) + `]}`
	rec := serveWorkSearch(h, http.MethodPost, "/api/jobs/work-search/activities/import", payload)
	if rec.Code != http.StatusOK {
		t.Fatalf("import = %d %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Imported   []string              `json:"imported"`
		Existing   []string              `json:"existing"`
		Rejected   []workSearchRejection `json:"rejected"`
		Activities []WorkSearchActivity  `json:"activities"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if strings.Join(out.Imported, ",") != "wsa_new" || strings.Join(out.Existing, ",") != "wsa_have" {
		t.Fatalf("imported %v existing %v", out.Imported, out.Existing)
	}
	if len(out.Rejected) != 1 || out.Rejected[0].ID != "wsa_bad" || out.Rejected[0].Error != "Pick the date you did this." {
		t.Fatalf("rejected = %+v", out.Rejected)
	}
	if len(out.Activities) != 2 || store.rows["p1"]["wsa_have"].Organization != "City career expo" {
		t.Fatalf("an upload overwrote the account's copy: %+v", store.rows["p1"])
	}

	store.full = true
	rec = serveWorkSearch(h, http.MethodPost, "/api/jobs/work-search/activities/import",
		`{"activities":[`+activityJSON(map[string]any{"id": "wsa_late"})+`]}`)
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out.Rejected) != 1 ||
		out.Rejected[0].ID != "wsa_late" || !strings.Contains(out.Rejected[0].Error, "stayed on this device") {
		t.Fatalf("full import = %d %+v", rec.Code, out.Rejected)
	}

	many := make([]string, maxWorkSearchImportBatch+1)
	for i := range many {
		many[i] = activityJSON(nil)
	}
	rec = serveWorkSearch(h, http.MethodPost, "/api/jobs/work-search/activities/import", `{"activities":[`+strings.Join(many, ",")+`]}`)
	if rec.Code != http.StatusBadRequest || errorOf(t, rec) != "Upload at most 200 activities at a time." {
		t.Fatalf("oversized batch = %d %q", rec.Code, errorOf(t, rec))
	}
}
