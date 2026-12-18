package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type catalogMatchTestStore struct {
	*portalMailTestStore
	gotProfileID string
	gotQuery     catalogMatchQuery
	resp         catalogMatchResponse
	err          error
	byProfile    map[string]catalogMatchResponse
	callCount    int
}

func (s *catalogMatchTestStore) MatchCatalogPosting(ctx context.Context, profileID string, query catalogMatchQuery) (catalogMatchResponse, error) {
	s.callCount++
	s.gotProfileID = profileID
	s.gotQuery = query
	if s.err != nil {
		return catalogMatchMiss(true), s.err
	}
	if s.byProfile != nil {
		if r, ok := s.byProfile[profileID]; ok {
			return r, nil
		}
		return catalogMatchMiss(false), nil
	}
	if err := ctx.Err(); err != nil {
		return catalogMatchMiss(true), err
	}
	return s.resp, nil
}

func TestHandleExtensionCatalogMatch(t *testing.T) {
	profileA := "11111111-1111-4111-8111-111111111111"
	profileB := "22222222-2222-4222-8222-222222222222"
	token := "ljx_catalog_match_token"
	store := &catalogMatchTestStore{
		portalMailTestStore: newPortalMailTestStore(profileA, token, baseExtensionScopes),
		resp: catalogMatchResponse{
			Matched:    true,
			Confidence: "exact",
			MatchedBy:  "url",
			Job: &catalogMatchJob{
				ID:        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
				Title:     "Platform Engineer",
				Company:   "Example",
				CompanyID: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
				Origin:    "public_catalog",
				Status:    "active",
				Skills:    []string{"go"},
			},
			Candidates:   []catalogMatchJob{},
			CompanyRoles: []catalogMatchCompanyRole{},
		},
	}
	h := NewHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	post := func(body string, tok string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/catalog/match", bytes.NewBufferString(body))
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// Exact URL match.
	rec := post(`{"url":"https://boards.greenhouse.io/example/jobs/42?utm_source=test","ats":"greenhouse","externalJobId":"42"}`, token)
	if rec.Code != http.StatusOK {
		t.Fatalf("exact url match = %d: %s", rec.Code, rec.Body.String())
	}
	var got catalogMatchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if !got.Matched || got.Confidence != "exact" || got.MatchedBy != "url" || got.Job == nil || got.Job.Origin != "public_catalog" {
		t.Fatalf("unexpected match response: %+v", got)
	}
	if store.gotQuery.ATS != "greenhouse" || store.gotQuery.ExternalJobID != "42" {
		t.Fatalf("expected ATS forwarded, got %+v", store.gotQuery)
	}

	// Board ATS values must be ignored.
	for _, board := range []string{"linkedin", "indeed", "glassdoor", "ziprecruiter", "dice", "wellfound", "handshake", "generic"} {
		rec = post(`{"url":"https://www.linkedin.com/jobs/view/123","ats":"`+board+`","externalJobId":"123"}`, token)
		if rec.Code != http.StatusOK {
			t.Fatalf("board %s status = %d", board, rec.Code)
		}
		if store.gotQuery.ATS != "" || store.gotQuery.ExternalJobID != "" {
			t.Fatalf("board %q ATS/externalJobId should be ignored, got %+v", board, store.gotQuery)
		}
	}

	// Invalid URL -> 400.
	rec = post(`{"url":"javascript:alert(1)"}`, token)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid url = %d: %s", rec.Code, rec.Body.String())
	}

	// Missing url and missing title/company -> 400.
	rec = post(`{"title":"Engineer"}`, token)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("missing company = %d: %s", rec.Code, rec.Body.String())
	}

	// Body > 16 KB -> 413.
	rec = post(`{"title":"`+strings.Repeat("a", 17<<10)+`","company":"Acme"}`, token)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversize body = %d: %s", rec.Code, rec.Body.String())
	}

	// Normal miss.
	store.resp = catalogMatchMiss(false)
	rec = post(`{"title":"Staff SRE","company":"Acme"}`, token)
	if rec.Code != http.StatusOK {
		t.Fatalf("miss = %d: %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Matched || got.Confidence != "none" || got.Unavailable || got.Job != nil || got.Candidates == nil || got.CompanyRoles == nil {
		t.Fatalf("unexpected miss payload: %s", rec.Body.String())
	}

	// DB error -> 200 with unavailable: true.
	store.err = errors.New("boom")
	rec = post(`{"title":"Staff SRE","company":"Acme"}`, token)
	if rec.Code != http.StatusOK {
		t.Fatalf("db error = %d: %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Matched || got.Confidence != "none" || !got.Unavailable {
		t.Fatalf("expected unavailable miss, got %s", rec.Body.String())
	}
	store.err = nil

	// Cross-user clip isolation: profileA sees its account_clip, profileB gets miss.
	store.byProfile = map[string]catalogMatchResponse{
		profileA: {
			Matched:      true,
			Confidence:   "exact",
			MatchedBy:    "url",
			Job:          &catalogMatchJob{ID: "clip-a", Origin: "account_clip", Status: "active"},
			Candidates:   []catalogMatchJob{},
			CompanyRoles: []catalogMatchCompanyRole{},
		},
	}
	rec = post(`{"url":"https://careers.example.com/job/1"}`, token)
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if !got.Matched || got.Job == nil || got.Job.Origin != "account_clip" {
		t.Fatalf("profileA should see own clip: %s", rec.Body.String())
	}
	store.profileID = profileB
	rec = post(`{"url":"https://careers.example.com/job/1"}`, token)
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Matched || got.Job != nil {
		t.Fatalf("profileB must not see profileA clip: %s", rec.Body.String())
	}

	// Missing store implementation -> 200 with unavailable: true.
	noMatcherStore := newPortalMailTestStore(profileA, token, baseExtensionScopes)
	noMatcherHandler := NewHandler(noMatcherStore, nil, nil, nil, nil, nil)
	noMatcherMux := http.NewServeMux()
	noMatcherHandler.Register(noMatcherMux)
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/catalog/match", bytes.NewBufferString(`{"url":"https://careers.example.com/job/1"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec = httptest.NewRecorder()
	noMatcherMux.ServeHTTP(rec, req)
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if rec.Code != http.StatusOK || !got.Unavailable || got.Matched {
		t.Fatalf("missing store expected unavailable miss, got %d %s", rec.Code, rec.Body.String())
	}
}

func TestCatalogMatchHelpers(t *testing.T) {
	if r := catalogTitleMatchRank("Platform Engineer", "platform-engineer"); r != 1 {
		t.Fatalf("expected exact title rank 1, got %d", r)
	}
	if r := catalogTitleMatchRank("Platform Engineer", "Senior Platform Engineer"); r != 2 {
		t.Fatalf("expected word-boundary rank 2, got %d", r)
	}
	if r := catalogTitleMatchRank("SRE", "Senior SRE"); r != 0 {
		t.Fatalf("titles < 6 chars must not fuzzy-match, got %d", r)
	}
	if r := catalogTitleMatchRank("Engine", "Platform Engineer"); r != 0 {
		t.Fatalf("non-word-boundary substring must not match, got %d", r)
	}

	cMin, cMax := int32(55), int32(75)
	sMin, sMax := int32(114000), int32(156000)
	gotMin, gotMax, gotCurr, gotPeriod := catalogMatchSalary(&cMin, &cMax, "USD", "hour", &sMin, &sMax, "USD")
	if gotMin == nil || *gotMin != 55 || gotMax == nil || *gotMax != 75 || gotCurr == nil || *gotCurr != "USD" || gotPeriod == nil || *gotPeriod != "hour" {
		t.Fatalf("unexpected posted salary: %v %v %v %v", gotMin, gotMax, gotCurr, gotPeriod)
	}
	zero := int32(0)
	gotMin, gotMax, gotCurr, gotPeriod = catalogMatchSalary(&zero, nil, "", "", &zero, nil, "")
	if gotMin != nil || gotMax != nil || gotCurr != nil || gotPeriod != nil {
		t.Fatalf("undisclosed/zero salary must be nil: %v %v %v %v", gotMin, gotMax, gotCurr, gotPeriod)
	}

	preview := catalogDescriptionPreview(strings.Repeat("word ", 100))
	if len([]rune(preview)) > catalogMatchMaxPreview {
		t.Fatalf("preview exceeds %d runes: %d", catalogMatchMaxPreview, len([]rune(preview)))
	}

	rows := []catalogMatchRow{
		{job: catalogMatchJob{ID: "j1", CompanyID: "c1", Company: "Alpha", LastSeenAt: time.Now()}, matchedBoardTok: "alpha"},
		{job: catalogMatchJob{ID: "j2", CompanyID: "c2", Company: "Beta", LastSeenAt: time.Now()}, matchedBoardTok: "beta"},
	}
	if picked := selectATSIDCandidate(rows, "greenhouse", "", ""); picked != nil {
		t.Fatalf("ambiguous ATS id without tenant/company must not match, got %+v", picked)
	}
	if picked := selectATSIDCandidate(rows, "greenhouse", "boards.greenhouse.io/beta", ""); picked == nil || picked.ID != "j2" {
		t.Fatalf("tenant disambiguation failed, got %+v", picked)
	}
	if picked := selectATSIDCandidate(rows, "greenhouse", "", "Alpha Inc."); picked == nil || picked.ID != "j1" {
		t.Fatalf("company disambiguation failed, got %+v", picked)
	}
}
