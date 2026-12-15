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
	"unicode/utf8"
)

type catalogMatchTestStore struct {
	*extensionTestStore
	match     CatalogMatch
	err       error
	calls     int
	lastInput CatalogMatchInput
}

func (s *catalogMatchTestStore) MatchCatalogJob(_ context.Context, _ string, in CatalogMatchInput) (CatalogMatch, error) {
	s.calls++
	s.lastInput = in
	return s.match, s.err
}

func catalogMatchRequest(t *testing.T, store Store, token, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/catalog/match", strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	var decoded map[string]any
	if res.Code == http.StatusOK {
		if err := json.Unmarshal(res.Body.Bytes(), &decoded); err != nil {
			t.Fatalf("decode: %v: %s", err, res.Body.String())
		}
	}
	return res, decoded
}

func TestExtensionCatalogMatchRequiresExtensionToken(t *testing.T) {
	t.Parallel()
	store := &catalogMatchTestStore{extensionTestStore: &extensionTestStore{authTokenHash: extensionTokenHash("ljx_catalog")}}
	for _, token := range []string{"", "ljx_wrong"} {
		res, _ := catalogMatchRequest(t, store, token, `{"url":"https://jobs.lever.co/acme/1"}`)
		if res.Code != http.StatusUnauthorized {
			t.Fatalf("token %q: status = %d: %s", token, res.Code, res.Body.String())
		}
	}
	if store.calls != 0 {
		t.Fatalf("store called %d times without a valid token", store.calls)
	}
}

func TestExtensionCatalogMatchRejectsBadBodies(t *testing.T) {
	t.Parallel()
	const token = "ljx_catalog-bad"
	store := &catalogMatchTestStore{extensionTestStore: &extensionTestStore{authTokenHash: extensionTokenHash(token)}}
	for _, body := range []string{
		`not json`,
		`{}`,
		`{"title":"Platform Engineer"}`,
		`{"company":"Acme"}`,
		`{"url":"javascript:alert(1)","title":"Platform Engineer","company":"Acme"}`,
		`{"url":"https://jobs.lever.co/acme/1","ats":"lever","externalJobId":"` + strings.Repeat("x", maxShortFieldLen+1) + `"}`,
		`{"url":"https://jobs.example.com/` + strings.Repeat("a", catalogMatchBodyMaxSize) + `"}`,
	} {
		res, _ := catalogMatchRequest(t, store, token, body)
		if res.Code != http.StatusBadRequest {
			t.Fatalf("body %.60q: status = %d: %s", body, res.Code, res.Body.String())
		}
	}
	if store.calls != 0 {
		t.Fatalf("store called %d times for invalid bodies", store.calls)
	}
}

func TestExtensionCatalogMatchExact(t *testing.T) {
	t.Parallel()
	const token = "ljx_catalog-exact"
	posted := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	salaryMin := 150000
	store := &catalogMatchTestStore{
		extensionTestStore: &extensionTestStore{authTokenHash: extensionTokenHash(token)},
		match: CatalogMatch{
			Matched:    true,
			Confidence: "exact",
			MatchedBy:  "applyUrl",
			Job: &CatalogMatchJob{
				ID: "66666666-6666-4666-8666-666666666666", Title: "Platform Engineer", Company: "Acme",
				CompanyID: "77777777-7777-4777-8777-777777777777", SalaryMin: &salaryMin,
				SalaryCurrency: "USD", SalaryPeriod: "year", PostedAt: &posted, Skills: []string{"go"},
				Status: "active",
			},
			Company:      &CatalogMatchCompany{ID: "77777777-7777-4777-8777-777777777777", Name: "Acme", Slug: "acme", OpenRoles: 12},
			CompanyRoles: []CatalogMatchRole{{ID: "88888888-8888-4888-8888-888888888888", Title: "SRE"}},
		},
	}
	res, body := catalogMatchRequest(t, store, token, `{
		"url":"https://www.linkedin.com/jobs/view/42/?trk=feed&utm_source=share",
		"applyUrl":"https://jobs.lever.co/acme/abc-123/apply?lever-source=LinkedIn",
		"ats":"lever",
		"externalJobId":"abc-123",
		"title":"  Platform Engineer ",
		"company":"Acme",
		"location":"Remote - US"
	}`)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("cache control = %q", res.Header().Get("Cache-Control"))
	}
	in := store.lastInput
	if len(in.ApplyURLs) == 0 || in.ApplyURLs[0] != "jobs.lever.co/acme/abc-123/apply" {
		t.Fatalf("apply URL forms = %q", in.ApplyURLs)
	}
	if len(in.PageURLs) == 0 || in.PageURLs[0] != "linkedin.com/jobs/view/42" {
		t.Fatalf("page URL forms = %q", in.PageURLs)
	}
	if in.ATSProvider != "lever" || in.ExternalJobID != "abc-123" || in.Title != "Platform Engineer" || in.Company != "Acme" {
		t.Fatalf("input = %+v", in)
	}
	if body["matched"] != true || body["confidence"] != "exact" || body["matchedBy"] != "applyUrl" {
		t.Fatalf("body = %v", body)
	}
	job, _ := body["job"].(map[string]any)
	if job["salaryMin"] != float64(150000) || job["salaryMax"] != nil || job["postedAt"] == nil {
		t.Fatalf("job salary/postedAt = %v", job)
	}
	if candidates, ok := body["candidates"].([]any); !ok || len(candidates) != 0 {
		t.Fatalf("candidates = %#v, want []", body["candidates"])
	}
	if company, _ := body["company"].(map[string]any); company["openRoles"] != float64(12) {
		t.Fatalf("company = %v", body["company"])
	}
	if roles, _ := body["companyRoles"].([]any); len(roles) != 1 {
		t.Fatalf("companyRoles = %v", body["companyRoles"])
	}
}

func TestExtensionCatalogMatchDropsJobBoardIdentity(t *testing.T) {
	t.Parallel()
	const token = "ljx_catalog-board"
	store := &catalogMatchTestStore{
		extensionTestStore: &extensionTestStore{authTokenHash: extensionTokenHash(token)},
		match:              noCatalogMatch(),
	}
	res, _ := catalogMatchRequest(t, store, token, `{"url":"https://www.linkedin.com/jobs/view/42","ats":"linkedin","externalJobId":"42"}`)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if store.lastInput.ATSProvider != "" || store.lastInput.ExternalJobID != "" {
		t.Fatalf("job-board identity reached the catalog match: %+v", store.lastInput)
	}

	res, _ = catalogMatchRequest(t, store, token, `{"url":"https://jobs.lever.co/acme/abc-123","ats":"lever","externalJobId":"abc-123","applyUrl":"mailto:jobs@acme.test"}`)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if store.lastInput.BoardToken != "acme" || len(store.lastInput.ApplyURLs) != 0 {
		t.Fatalf("input = %+v", store.lastInput)
	}
}

func TestExtensionCatalogMatchPossibleWithCandidates(t *testing.T) {
	t.Parallel()
	const token = "ljx_catalog-possible"
	candidates := []CatalogMatchRole{
		{ID: "66666666-6666-4666-8666-666666666661", Title: "Senior Platform Engineer", ApplyURL: "https://jobs.lever.co/acme/1"},
		{ID: "66666666-6666-4666-8666-666666666662", Title: "Platform Engineer II", ApplyURL: "https://jobs.lever.co/acme/2"},
	}
	store := &catalogMatchTestStore{
		extensionTestStore: &extensionTestStore{authTokenHash: extensionTokenHash(token)},
		match: CatalogMatch{
			Matched: true, Confidence: "possible", MatchedBy: "title",
			Job:        &CatalogMatchJob{ID: candidates[0].ID, Title: candidates[0].Title, Skills: []string{}},
			Candidates: candidates,
		},
	}
	res, body := catalogMatchRequest(t, store, token, `{"title":"Platform Engineer","company":"Acme"}`)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if len(store.lastInput.PageURLs) != 0 || store.lastInput.Title != "Platform Engineer" {
		t.Fatalf("input = %+v", store.lastInput)
	}
	if body["confidence"] != "possible" || body["matchedBy"] != "title" {
		t.Fatalf("body = %v", body)
	}
	got, _ := body["candidates"].([]any)
	if len(got) != 2 {
		t.Fatalf("candidates = %v", body["candidates"])
	}
	if first, _ := got[0].(map[string]any); first["applyUrl"] != "https://jobs.lever.co/acme/1" {
		t.Fatalf("candidate = %v", first)
	}
	if roles, ok := body["companyRoles"].([]any); !ok || len(roles) != 0 {
		t.Fatalf("companyRoles = %#v, want []", body["companyRoles"])
	}
}

func TestExtensionCatalogMatchNone(t *testing.T) {
	t.Parallel()
	const token = "ljx_catalog-none"
	cases := map[string]Store{
		"store finds nothing": &catalogMatchTestStore{
			extensionTestStore: &extensionTestStore{authTokenHash: extensionTokenHash(token)},
			match:              noCatalogMatch(),
		},
		"store fails": &catalogMatchTestStore{
			extensionTestStore: &extensionTestStore{authTokenHash: extensionTokenHash(token)},
			err:                errors.New("statement timeout"),
		},
		"repo cannot match": &extensionTestStore{authTokenHash: extensionTokenHash(token)},
	}
	for name, store := range cases {
		res, body := catalogMatchRequest(t, store, token, `{"url":"https://jobs.example.com/roles/42"}`)
		if res.Code != http.StatusOK {
			t.Fatalf("%s: status = %d: %s", name, res.Code, res.Body.String())
		}
		if body["matched"] != false || body["confidence"] != "none" || body["job"] != nil {
			t.Fatalf("%s: body = %v", name, body)
		}
		if unavailable, _ := body["unavailable"].(bool); unavailable != (name != "store finds nothing") {
			t.Fatalf("%s: unavailable = %v", name, unavailable)
		}
		if _, present := body["matchedBy"]; present {
			t.Fatalf("%s: matchedBy present on a miss: %v", name, body)
		}
	}
}

func TestExtensionCaptureLinksCatalogJobAndStoresApplyURLAndPost(t *testing.T) {
	t.Parallel()
	const token = "ljx_catalog-capture"
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		application:   &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "saved"},
	}
	put := func(body string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		extensionTestMux(store).ServeHTTP(res, req)
		if res.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", res.Code, res.Body.String())
		}
	}

	put(`{
		"url":"https://www.linkedin.com/jobs/view/42",
		"title":"Platform Engineer",
		"catalogJobId":"66666666-6666-4666-8666-666666666666",
		"applyUrl":"https://jobs.lever.co/acme/abc-123/apply?utm_source=li&invite_token=secret",
		"post":{
			"author":"Jane Recruiter",
			"authorHeadline":"` + strings.Repeat("h", maxCatalogPostFieldLen+50) + `",
			"authorUrl":"https://www.linkedin.com/in/jane?trackingId=x&session_id=s",
			"url":"javascript:alert(1)",
			"postedAgo":3,
			"extra":"dropped"
		}
	}`)
	if store.lastCapture.CatalogJobID != "66666666-6666-4666-8666-666666666666" {
		t.Fatalf("catalog job id = %q", store.lastCapture.CatalogJobID)
	}
	var payload struct {
		Title    string            `json:"title"`
		ApplyURL string            `json:"applyUrl"`
		Post     map[string]string `json:"post"`
	}
	if err := json.Unmarshal(store.lastCapture.CapturePayload, &payload); err != nil {
		t.Fatalf("capture payload %s: %v", store.lastCapture.CapturePayload, err)
	}
	if payload.Title != "Platform Engineer" || payload.ApplyURL != "https://jobs.lever.co/acme/abc-123/apply" {
		t.Fatalf("payload = %+v", payload)
	}
	if payload.Post["author"] != "Jane Recruiter" || utf8.RuneCountInString(payload.Post["authorHeadline"]) != maxCatalogPostFieldLen {
		t.Fatalf("post = %v", payload.Post)
	}
	if payload.Post["authorUrl"] != "https://linkedin.com/in/jane?trackingId=x" {
		t.Fatalf("post authorUrl = %q", payload.Post["authorUrl"])
	}
	for _, dropped := range []string{"url", "postedAgo", "extra"} {
		if _, present := payload.Post[dropped]; present {
			t.Fatalf("post kept %q: %v", dropped, payload.Post)
		}
	}

	put(`{"url":"https://jobs.example.com/roles/42","catalogJobId":"not-a-uuid","applyUrl":"mailto:jobs@example.com","post":"text"}`)
	if store.lastCapture.CatalogJobID != "" {
		t.Fatalf("malformed catalog job id reached the store: %q", store.lastCapture.CatalogJobID)
	}
	if string(store.lastCapture.CapturePayload) != "{}" {
		t.Fatalf("invalid applyUrl/post were stored: %s", store.lastCapture.CapturePayload)
	}
}

func TestCatalogDescriptionPreviewStaysWithinLimit(t *testing.T) {
	t.Parallel()
	if got := catalogDescriptionPreview("  Build   Go\nservices.  "); got != "Build Go services." {
		t.Fatalf("short preview = %q", got)
	}
	long := strings.Repeat("distributed systems engineering ", 40)
	got := catalogDescriptionPreview(long)
	if n := utf8.RuneCountInString(got); n > catalogMatchPreviewRunes || !strings.HasSuffix(got, "…") {
		t.Fatalf("preview has %d runes: %q", n, got)
	}
	if strings.HasSuffix(strings.TrimSuffix(got, "…"), " ") {
		t.Fatalf("preview ends on a space: %q", got)
	}
}

func TestCatalogTitleKeyMatchesSQLNormalization(t *testing.T) {
	t.Parallel()
	for raw, want := range map[string]string{
		"Senior Software Engineer (Go/Kubernetes)": "senior software engineer go kubernetes",
		"  Sr. Engineer — Platform ":               "sr engineer platform",
		"Ingénieur logiciel":                       "ingénieur logiciel",
		"---":                                      "",
	} {
		if got := catalogTitleKey(raw); got != want {
			t.Fatalf("catalogTitleKey(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestPickCatalogEmployerGroupsTrustedBoards(t *testing.T) {
	t.Parallel()
	boards := []catalogBoard{
		{ID: "b-curated", Name: "Acme", Slug: "acme", CanonicalID: "c-acme", Trusted: true, Seeded: true, OpenRoles: 3},
		{ID: "b-feed", Name: "Acme Inc", Slug: "simplify-acme", AutoCreated: true, CanonicalID: "c-acme", Trusted: true, LogoURL: "https://logo.test/acme.png", OpenRoles: 9},
		{ID: "b-other", Name: "Acme", Slug: "ext-acme", AutoCreated: true, CanonicalID: "c-peraton", Seeded: true, OpenRoles: 20},
	}
	employer := pickCatalogEmployer(boards, "b-feed")
	if len(employer) != 2 {
		t.Fatalf("employer boards = %+v", employer)
	}
	company := catalogEmployerCompany(employer)
	if company.ID != "b-curated" || company.OpenRoles != 12 || company.LogoURL != "https://logo.test/acme.png" {
		t.Fatalf("company = %+v", company)
	}
	if busiest := pickCatalogEmployer(boards, ""); len(busiest) != 1 || busiest[0].ID != "b-other" {
		t.Fatalf("busiest employer = %+v", busiest)
	}
	if none := pickCatalogEmployer(boards, "b-elsewhere"); none != nil {
		t.Fatalf("employer for an unknown board = %+v", none)
	}
}

func TestExtensionIdentityTenantPrefersEmployerLinkOnJobBoards(t *testing.T) {
	post := "https://linkedin.com/feed/update/urn:li:activity:7391122334455667788"
	apply := "https://boards.greenhouse.io/brightwave/jobs/7712345"
	if got := extensionIdentityTenant(post, apply, "greenhouse"); got != "boards.greenhouse.io/brightwave" {
		t.Fatalf("LinkedIn post tenant = %q, want the Greenhouse board", got)
	}
	if got := extensionIdentityTenant(apply, "", "greenhouse"); got != "boards.greenhouse.io/brightwave" {
		t.Fatalf("Greenhouse page tenant = %q", got)
	}
	// A short link or a link to another ATS never stands in for the tenant.
	if got := extensionIdentityTenant(post, "https://lnkd.in/gXyZ12", "greenhouse"); got != extensionATSTenant(post, "greenhouse") {
		t.Fatalf("short link tenant = %q", got)
	}
	// Employer career sites keep their page tenant, as stored captures expect.
	career := "https://acme.example/careers?gh_jid=12"
	if got := extensionIdentityTenant(career, apply, "greenhouse"); got != extensionATSTenant(career, "greenhouse") {
		t.Fatalf("career site tenant = %q", got)
	}
	if got := catalogBoardToken(post, apply, "greenhouse"); got != "brightwave" {
		t.Fatalf("board token = %q", got)
	}
}
