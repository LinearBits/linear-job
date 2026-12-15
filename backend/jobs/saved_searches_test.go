package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// A stored filter JSON parses back into the same JobFilter the board sent;
// unknown keys are dropped and out-of-range values are clamped.
func TestNormalizeSavedFilterRoundTrip(t *testing.T) {
	raw := json.RawMessage(`{
		"q": "  staff go  ",
		"company": "acme",
		"remote": "true",
		"ghostRisk": "stale",
		"changedWithinDays": 7,
		"matchFloor": 150,
		"sort": "posted",
		"skills": ["Golang", "golang", "", "Kubernetes"],
		"lat": 52.5,
		"lng": 13.4,
		"radiusKm": 40,
		"bogusUnknownKey": "should be dropped",
		"status": "gone"
	}`)

	out, f, err := normalizeSavedFilter(raw)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}

	// Unknown keys are dropped from the canonical serialization.
	if strings.Contains(string(out), "bogusUnknownKey") {
		t.Errorf("unknown key survived: %s", out)
	}
	// status is not part of the stored filter (dispatcher owns it).
	if strings.Contains(string(out), `"status"`) {
		t.Errorf("status must not be storable in a saved filter: %s", out)
	}

	if f.Q != "staff go" {
		t.Errorf("q not trimmed: %q", f.Q)
	}
	if f.MatchFloor != 100 {
		t.Errorf("matchFloor not clamped to 100: %d", f.MatchFloor)
	}
	if f.ChangedWithinDays != 7 {
		t.Errorf("changedWithinDays = %d, want 7", f.ChangedWithinDays)
	}
	// Skills canonicalized + deduped (golang -> go).
	if len(f.Skills) != 2 || f.Skills[0] != "go" || f.Skills[1] != "kubernetes" {
		t.Errorf("skills not canonicalized/deduped: %v", f.Skills)
	}

	jf := f.toJobFilter("", 0, 30)
	if jf.Status != "active" {
		t.Errorf("toJobFilter status = %q, want active", jf.Status)
	}
	if jf.GhostRisk != "stale" {
		t.Errorf("ghostRisk not carried into JobFilter: %q", jf.GhostRisk)
	}
	if jf.Remote != "true" {
		t.Errorf("remote not carried: %q", jf.Remote)
	}
	if jf.Limit != 30 {
		t.Errorf("limit = %d, want 30", jf.Limit)
	}
}

// The board filter keys the frontend saves (country, work mode, salary band,
// exclusions, ...) survive normalization and land in the JobFilter.
func TestNormalizeSavedFilterBoardKeysRoundTrip(t *testing.T) {
	raw := json.RawMessage(`{
		"country": " DE ",
		"workMode": "hybrid",
		"employmentType": "full_time",
		"seniority": " senior ",
		"salaryMin": 50000,
		"salaryMax": 90000,
		"salaryCurrency": "eur",
		"sponsorship": "true",
		"benefits": ["Equity", "equity", " Remote Budget "],
		"industry": "fintech",
		"companySize": "51-200",
		"applicationChannel": "internal",
		"postedWithinDays": 14,
		"excludedCompanies": ["Acme", "acme"],
		"excludedSkills": ["Golang", ""],
		"sort": "salary"
	}`)

	out, f, err := normalizeSavedFilter(raw)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if f.Country != "DE" {
		t.Errorf("country not trimmed: %q", f.Country)
	}
	if f.WorkMode != "hybrid" || f.EmploymentType != "full_time" || f.ApplicationChannel != "internal" {
		t.Errorf("enum fields not kept: %q %q %q", f.WorkMode, f.EmploymentType, f.ApplicationChannel)
	}
	if f.Seniority != "senior" {
		t.Errorf("seniority not trimmed: %q", f.Seniority)
	}
	if f.SalaryMin != 50000 || f.SalaryMax != 90000 {
		t.Errorf("salary band not kept: %d..%d", f.SalaryMin, f.SalaryMax)
	}
	if f.SalaryCurrency != "EUR" {
		t.Errorf("salaryCurrency not uppercased: %q", f.SalaryCurrency)
	}
	if f.Sponsorship != "true" {
		t.Errorf("sponsorship not kept: %q", f.Sponsorship)
	}
	if len(f.Benefits) != 2 || f.Benefits[0] != "equity" || f.Benefits[1] != "remote budget" {
		t.Errorf("benefits not normalized/deduped: %v", f.Benefits)
	}
	if f.Industry != "fintech" || f.CompanySize != "51-200" {
		t.Errorf("industry/companySize not kept: %q %q", f.Industry, f.CompanySize)
	}
	if f.PostedWithinDays != 14 {
		t.Errorf("postedWithinDays = %d, want 14", f.PostedWithinDays)
	}
	if len(f.ExcludedCompanies) != 1 || f.ExcludedCompanies[0] != "acme" {
		t.Errorf("excludedCompanies not normalized/deduped: %v", f.ExcludedCompanies)
	}
	// golang canonicalizes to go, empty tokens dropped.
	if len(f.ExcludedSkills) != 1 || f.ExcludedSkills[0] != "go" {
		t.Errorf("excludedSkills not canonicalized: %v", f.ExcludedSkills)
	}
	if f.Sort != "salary" {
		t.Errorf("sort = %q, want salary", f.Sort)
	}

	// The canonical serialization keeps the keys so a re-normalize is stable.
	_, again, err := normalizeSavedFilter(out)
	if err != nil {
		t.Fatalf("re-normalize: %v", err)
	}
	if again.Country != "DE" || again.SalaryMin != 50000 || again.PostedWithinDays != 14 {
		t.Errorf("canonical output lost fields: %+v", again)
	}

	jf := f.toJobFilter("", 0, 30)
	if jf.Country != "DE" || jf.WorkMode != "hybrid" || jf.EmploymentType != "full_time" ||
		jf.Seniority != "senior" || jf.SalaryMin != 50000 || jf.SalaryMax != 90000 ||
		jf.SalaryCurrency != "EUR" || jf.Sponsorship != "true" || jf.Industry != "fintech" ||
		jf.CompanySize != "51-200" || jf.ApplicationChannel != "internal" ||
		jf.PostedWithinDays != 14 || jf.Sort != "salary" {
		t.Errorf("board keys not carried into JobFilter: %+v", jf)
	}
	if len(jf.Benefits) != 2 || len(jf.ExcludedCompanies) != 1 || len(jf.ExcludedSkills) != 1 {
		t.Errorf("list fields not carried into JobFilter: %+v", jf)
	}
}

// A name longer than the 120-rune cap with a multi-byte rune at the byte
// boundary must clamp to valid UTF-8 (a raw name[:120] byte slice would split
// the rune and Postgres would reject the insert).
func TestSavedSearchNameClampKeepsValidUTF8(t *testing.T) {
	name := strings.Repeat("a", 119) + "é" // 121 bytes, 120 runes
	if got := clampLen(name, 120); got != name {
		t.Errorf("120-rune name should be untouched, got %q", got)
	}

	long := strings.Repeat("a", 119) + "日本" // 121 runes
	got := clampLen(long, 120)
	if !utf8.ValidString(got) {
		t.Errorf("clamped name is not valid UTF-8: %q", got)
	}
	if want := strings.Repeat("a", 119) + "日"; got != want {
		t.Errorf("clamp = %q, want %q", got, want)
	}
}

func TestNormalizeSavedFilterInvalidValuesDropped(t *testing.T) {
	raw := json.RawMessage(`{"remote":"maybe","ghostRisk":"haunted","sort":"random","changedWithinDays":5,"radiusKm":9999,"lat":52.5,"lng":13.4,"workMode":"onsite","employmentType":"gig","applicationChannel":"fax","sponsorship":"maybe","postedWithinDays":5,"salaryMin":90000,"salaryMax":50000}`)
	_, f, err := normalizeSavedFilter(raw)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if f.Remote != "" {
		t.Errorf("invalid remote kept: %q", f.Remote)
	}
	if f.GhostRisk != "" {
		t.Errorf("invalid ghostRisk kept: %q", f.GhostRisk)
	}
	if f.Sort != "" {
		t.Errorf("invalid sort kept: %q", f.Sort)
	}
	if f.ChangedWithinDays != 0 {
		t.Errorf("invalid changedWithinDays kept: %d", f.ChangedWithinDays)
	}
	// Radius over 500 disables the whole geo trio.
	if f.Lat != 0 || f.Lng != 0 || f.RadiusKm != 0 {
		t.Errorf("out-of-range geo not disabled: %+v", f)
	}
	if f.WorkMode != "" || f.EmploymentType != "" || f.ApplicationChannel != "" || f.Sponsorship != "" {
		t.Errorf("invalid enum values kept: %q %q %q %q", f.WorkMode, f.EmploymentType, f.ApplicationChannel, f.Sponsorship)
	}
	if f.PostedWithinDays != 0 {
		t.Errorf("invalid postedWithinDays kept: %d", f.PostedWithinDays)
	}
	// Inverted salary range drops the pair.
	if f.SalaryMin != 0 || f.SalaryMax != 0 {
		t.Errorf("inverted salary range kept: %d..%d", f.SalaryMin, f.SalaryMax)
	}
}

// matchFloor only reaches the JobFilter when a résumé is attached.
func TestToJobFilterMatchFloorRequiresResume(t *testing.T) {
	f := savedFilter{}
	if jf := f.toJobFilter("", 75, 30); jf.MatchFloor != 0 {
		t.Errorf("matchFloor applied without résumé: %d", jf.MatchFloor)
	}
	if jf := f.toJobFilter("resume-1", 75, 30); jf.MatchFloor != 75 || jf.ResumeID != "resume-1" {
		t.Errorf("matchFloor/résumé not applied: floor=%d resume=%q", jf.MatchFloor, jf.ResumeID)
	}
}

func TestSavedSearchDue(t *testing.T) {
	now := time.Date(2026, 7, 24, 12, 0, 0, 0, time.UTC)
	hourAgo := now.Add(-time.Hour - time.Minute)
	recent := now.Add(-10 * time.Minute)
	// Marked by the database a few seconds after the previous tick's now.
	lastTickHour := now.Add(-time.Hour + 3*time.Second)
	lastTickDay := now.Add(-24*time.Hour + 3*time.Second)

	cases := []struct {
		cadence string
		last    *time.Time
		want    bool
	}{
		{"off", nil, false},
		{"instant", nil, true},
		{"instant", &recent, true},
		{"hourly", nil, true},
		{"hourly", &recent, false},
		{"hourly", &hourAgo, true},
		{"daily", &recent, false},
		{"hourly", &lastTickHour, true},
		{"daily", &lastTickDay, true},
	}
	for _, c := range cases {
		ss := SavedSearch{Cadence: c.cadence, LastAlertAt: c.last}
		if got := savedSearchDue(ss, now); got != c.want {
			t.Errorf("savedSearchDue(%s, last=%v) = %v, want %v", c.cadence, c.last, got, c.want)
		}
	}
}

func TestInQuietHours(t *testing.T) {
	at := func(h int) time.Time { return time.Date(2026, 7, 24, h, 0, 0, 0, time.UTC) }
	qs, qe := 22, 6
	ss := SavedSearch{QuietStart: &qs, QuietEnd: &qe, Timezone: "UTC"}
	// Window wraps midnight 22..6.
	if !inQuietHours(ss, at(23)) {
		t.Error("23:00 should be inside 22..6")
	}
	if !inQuietHours(ss, at(3)) {
		t.Error("03:00 should be inside 22..6")
	}
	if inQuietHours(ss, at(12)) {
		t.Error("12:00 should be outside 22..6")
	}
	// No quiet window when unset.
	if inQuietHours(SavedSearch{Timezone: "UTC"}, at(3)) {
		t.Error("unset quiet hours should never mute")
	}
}

// PATCH semantics: an omitted key keeps the stored value, an explicit null
// clears it, and quiet hours stay both-or-neither.
func TestSavedSearchBodyNullClears(t *testing.T) {
	qs, qe := 22, 7
	base := SavedSearchInput{ResumeID: "11111111-1111-1111-1111-111111111111", QuietStart: &qs, QuietEnd: &qe, Timezone: "UTC"}
	h := &Handler{}
	decode := func(raw string) savedSearchBody {
		t.Helper()
		var b savedSearchBody
		if err := json.Unmarshal([]byte(raw), &b); err != nil {
			t.Fatalf("decode %s: %v", raw, err)
		}
		return b
	}

	in, status, msg := h.buildSavedSearchInput(context.Background(), &profile.Profile{ID: "p1"}, decode(`{"active":false}`), base)
	if status != 0 || in.ResumeID != base.ResumeID || in.QuietStart == nil || *in.QuietStart != 22 {
		t.Fatalf("omitted keys changed the row: %+v (%d %s)", in, status, msg)
	}

	in, status, msg = h.buildSavedSearchInput(context.Background(), &profile.Profile{ID: "p1"}, decode(`{"resumeId":null,"quietStart":null,"quietEnd":null}`), base)
	if status != 0 || in.ResumeID != "" || in.QuietStart != nil || in.QuietEnd != nil {
		t.Fatalf("null did not clear: %+v (%d %s)", in, status, msg)
	}

	if _, status, _ = h.buildSavedSearchInput(context.Background(), &profile.Profile{ID: "p1"}, decode(`{"quietStart":null}`), base); status != 400 {
		t.Fatalf("half-cleared quiet hours status = %d, want 400", status)
	}
	if _, status, _ = h.buildSavedSearchInput(context.Background(), &profile.Profile{ID: "p1"}, decode(`{"quietStart":1,"quietEnd":null}`), base); status != 400 {
		t.Fatalf("one-sided quiet hours status = %d, want 400", status)
	}
}

// Values past int32 used to wrap when narrowed before the clamp: 2^32+1
// became a daily cap of 1 and 2^32+50 a match floor of 50.
func TestSavedSearchBodyClampsBeforeNarrowing(t *testing.T) {
	var body savedSearchBody
	if err := json.Unmarshal([]byte(`{"matchFloor":4294967346,"dailyCap":4294967297,"quietStart":-4294967295,"quietEnd":4294967320}`), &body); err != nil {
		t.Fatal(err)
	}
	in, status, msg := (&Handler{}).buildSavedSearchInput(context.Background(), &profile.Profile{ID: "p1"}, body, SavedSearchInput{Timezone: "UTC"})
	if status != 0 || in.MatchFloor != 100 || in.DailyCap != 200 || *in.QuietStart != 0 || *in.QuietEnd != 24 {
		t.Fatalf("clamped = floor %d cap %d quiet %d-%d (%d %s)", in.MatchFloor, in.DailyCap, *in.QuietStart, *in.QuietEnd, status, msg)
	}
}

func TestSSRFSafeHTTPClientReusesSharedTransportAndBlocksLoopback(t *testing.T) {
	c1 := ssrfSafeHTTPClient()
	c2 := ssrfSafeHTTPClient()
	if c1 == nil || c2 == nil || c1 != c2 {
		t.Fatalf("expected ssrfSafeHTTPClient to reuse shared *http.Client instance")
	}
	if c1.Transport == nil || c1.Transport != c2.Transport {
		t.Fatalf("expected ssrfSafeHTTPClient to reuse shared Transport pool")
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, srv.URL, nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	resp, err := c1.Do(req)
	if err == nil {
		_ = resp.Body.Close()
		t.Fatalf("expected loopback dial to be blocked by SSRF safe dialer")
	}
}

// A saved search's name is the alert email's subject: a line break in it
// would fail every send, so names already saved that way still send.
func TestSavedSearchDigestSubjectIsOneLine(t *testing.T) {
	got := savedSearchDigestSubject(SavedSearch{Name: "Go\r\nBcc: x@example.test"})
	if strings.ContainsAny(got, "\r\n") || got != "New job matches for Go Bcc: x@example.test" {
		t.Fatalf("subject = %q", got)
	}
}
