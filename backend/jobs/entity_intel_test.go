package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

type entityIntelTestStore struct {
	Store
	skillCalls   int
	titleCalls   int
	skillBatches [][]string
	titleBatches [][]string
	filter       EntityIntelFilter
	skillErr     error
	titleErr     error
}

func (s *entityIntelTestStore) SkillIntel(
	_ context.Context,
	tokens []string,
	f EntityIntelFilter,
) (time.Time, map[string]SkillIntel, error) {
	s.skillCalls++
	s.skillBatches = append(s.skillBatches, append([]string(nil), tokens...))
	s.filter = f
	if s.skillErr != nil {
		return time.Time{}, nil, s.skillErr
	}
	out := make(map[string]SkillIntel, len(tokens))
	for _, token := range tokens {
		intel := newSkillIntel(token)
		intel.ActiveJobs = 7
		out[token] = intel
	}
	return time.Date(2026, 7, 29, 12, 0, 0, 0, time.UTC), out, nil
}

func (s *entityIntelTestStore) TitleIntel(
	_ context.Context,
	titles []string,
	f EntityIntelFilter,
) (time.Time, map[string]TitleIntel, error) {
	s.titleCalls++
	s.titleBatches = append(s.titleBatches, append([]string(nil), titles...))
	s.filter = f
	if s.titleErr != nil {
		return time.Time{}, nil, s.titleErr
	}
	out := make(map[string]TitleIntel, len(titles))
	for _, title := range titles {
		intel := newTitleIntel(title)
		intel.ActiveJobs = 2
		out[title] = intel
	}
	return time.Date(2026, 7, 29, 12, 0, 0, 0, time.UTC), out, nil
}

type fakeRolePredictor struct {
	available bool
	role      string
	conf      float64
	err       error
	calls     int
}

func (f *fakeRolePredictor) Available() bool { return f.available }

func (f *fakeRolePredictor) PredictRoles(
	_ context.Context, _, _, _ string,
) (string, float64, error) {
	f.calls++
	return f.role, f.conf, f.err
}

func newEntityIntelTestMux(store Store) *http.ServeMux {
	handler := newTestHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	handler.Register(mux)
	return mux
}

func TestSkillIntelHandlerRejectsBadInput(t *testing.T) {
	for _, path := range []string{
		"/api/jobs/skill-intel",
		"/api/jobs/skill-intel?skill=%20%20",
		"/api/jobs/skill-intel?skill=" + strings.Repeat("a", maxIntelSkillLength+1),
		"/api/jobs/skill-intel?skill=go&currency=US",
		"/api/jobs/skill-intel?skill=go&currency=U1D",
	} {
		t.Run(path, func(t *testing.T) {
			store := &entityIntelTestStore{}
			mux := newEntityIntelTestMux(store)
			response := httptest.NewRecorder()
			mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
			}
			if store.skillCalls != 0 {
				t.Fatalf("store calls = %d, want 0", store.skillCalls)
			}
		})
	}
}

func TestSkillIntelHandlerNormalizesTokens(t *testing.T) {
	for raw, want := range map[string]string{
		"Golang":       "go",
		"React Native": "react native",
	} {
		t.Run(raw, func(t *testing.T) {
			store := &entityIntelTestStore{}
			mux := newEntityIntelTestMux(store)
			response := httptest.NewRecorder()
			path := "/api/jobs/skill-intel?skill=" + url.QueryEscape(raw) + "&country=United%20States"
			mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
			}
			if store.skillCalls != 1 || len(store.skillBatches[0]) != 1 || store.skillBatches[0][0] != want {
				t.Fatalf("store batches = %#v", store.skillBatches)
			}
			if store.filter.Country != "United States" || store.filter.Currency != "USD" {
				t.Fatalf("filter = %#v", store.filter)
			}
			if got := response.Header().Get("Cache-Control"); got != "public, max-age=300, stale-while-revalidate=3600" {
				t.Fatalf("Cache-Control = %q", got)
			}
			var body SkillIntelResponse
			if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if body.Intel.Skill != want || !body.Intel.InLexicon || body.Intel.ActiveJobs != 7 {
				t.Fatalf("intel = %#v", body.Intel)
			}
			if body.Country != "United States" || body.Currency != "USD" || body.GeneratedAt.IsZero() {
				t.Fatalf("envelope = %#v", body)
			}
		})
	}
}

func TestSkillIntelHandlerUnknownSkillStillAnswers(t *testing.T) {
	store := &entityIntelTestStore{}
	mux := newEntityIntelTestMux(store)
	response := httptest.NewRecorder()
	path := "/api/jobs/skill-intel?skill=" + url.QueryEscape("excel macros")
	mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	if store.skillCalls != 1 || store.skillBatches[0][0] != "excel macros" {
		t.Fatalf("store batches = %#v", store.skillBatches)
	}
	var body SkillIntelResponse
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Intel.InLexicon {
		t.Fatalf("inLexicon = true for unknown token: %#v", body.Intel)
	}
}

func TestTitleIntelHandlerRejectsBadInput(t *testing.T) {
	for _, path := range []string{
		"/api/jobs/title-intel",
		"/api/jobs/title-intel?title=%20",
		"/api/jobs/title-intel?title=" + strings.Repeat("a", maxIntelTitleLength+1),
		"/api/jobs/title-intel?title=Engineer&currency=USDX",
	} {
		t.Run(path, func(t *testing.T) {
			store := &entityIntelTestStore{}
			mux := newEntityIntelTestMux(store)
			response := httptest.NewRecorder()
			mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
			}
			if store.titleCalls != 0 {
				t.Fatalf("store calls = %d, want 0", store.titleCalls)
			}
		})
	}
}

func TestTitleIntelHandlerCollapsesWhitespace(t *testing.T) {
	store := &entityIntelTestStore{}
	mux := newEntityIntelTestMux(store)
	response := httptest.NewRecorder()
	path := "/api/jobs/title-intel?title=" + url.QueryEscape("  Senior   Engineer  ")
	mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	if store.titleCalls != 1 || len(store.titleBatches[0]) != 1 ||
		store.titleBatches[0][0] != "Senior Engineer" {
		t.Fatalf("store batches = %#v", store.titleBatches)
	}
	if got := response.Header().Get("Cache-Control"); got != "public, max-age=300, stale-while-revalidate=3600" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var body TitleIntelResponse
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Intel.Title != "Senior Engineer" || body.Intel.ActiveJobs != 2 {
		t.Fatalf("intel = %#v", body.Intel)
	}
}

func TestNormalizeTitleQuery(t *testing.T) {
	for raw, want := range map[string]string{
		"  Senior   Engineer  ":         "Senior Engineer",
		"Software Engineer II (Remote)": "Software Engineer",
		"Engineer L5":                   "Engineer",
		"Data Analyst 3":                "Data Analyst",
		"Engineer IV":                   "Engineer",
		"Backend Engineer - II":         "Backend Engineer",
		"Staff Engineer":                "Staff Engineer",
		"Senior Mix":                    "Senior Mix",
		"Level Designer":                "Level Designer",
		"Platform Engineer (m/f/d)":     "Platform Engineer",
		strings.Repeat("a", 200):        strings.Repeat("a", maxIntelTitleLength),
		"":                              "",
	} {
		if got := normalizeTitleQuery(raw); got != want {
			t.Errorf("normalizeTitleQuery(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestResumeIntelHandlerRejectsBadInput(t *testing.T) {
	tooManySkills, _ := json.Marshal(ResumeIntelRequest{
		Skills: make([]string, maxIntelSkills+1),
	})
	tooManyTitles, _ := json.Marshal(ResumeIntelRequest{
		Titles: make([]string, maxIntelTitles+1),
	})
	for name, body := range map[string]string{
		"too many skills":  string(tooManySkills),
		"too many titles":  string(tooManyTitles),
		"malformed json":   "{",
		"invalid currency": `{"skills":["go"],"currency":"nope"}`,
	} {
		t.Run(name, func(t *testing.T) {
			store := &entityIntelTestStore{}
			mux := newEntityIntelTestMux(store)
			response := httptest.NewRecorder()
			request := httptest.NewRequest(
				http.MethodPost, "/api/jobs/resume-intel", strings.NewReader(body),
			)
			mux.ServeHTTP(response, request)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
			}
			if store.skillCalls != 0 || store.titleCalls != 0 {
				t.Fatalf("store calls = %d/%d, want 0/0", store.skillCalls, store.titleCalls)
			}
		})
	}
}

func TestResumeIntelHandlerDeduplicatesAndKeysByRaw(t *testing.T) {
	store := &entityIntelTestStore{}
	mux := newEntityIntelTestMux(store)
	response := httptest.NewRecorder()
	request := httptest.NewRequest(
		http.MethodPost, "/api/jobs/resume-intel",
		strings.NewReader(`{"skills":["Golang","go"],"titles":[]}`),
	)
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	if store.skillCalls != 1 || store.titleCalls != 0 {
		t.Fatalf("store calls = %d/%d, want 1/0", store.skillCalls, store.titleCalls)
	}
	if len(store.skillBatches[0]) != 1 || store.skillBatches[0][0] != "go" {
		t.Fatalf("store batch = %#v, want [go]", store.skillBatches[0])
	}
	var body ResumeIntelResponse
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Skills) != 2 {
		t.Fatalf("skills keys = %#v", body.Skills)
	}
	for _, raw := range []string{"Golang", "go"} {
		intel, ok := body.Skills[raw]
		if !ok || intel.Skill != "go" || !intel.InLexicon || intel.ActiveJobs != 7 {
			t.Fatalf("skills[%q] = %#v (present %v)", raw, intel, ok)
		}
	}
}

func TestResumeIntelHandlerEmptyArrays(t *testing.T) {
	store := &entityIntelTestStore{}
	mux := newEntityIntelTestMux(store)
	response := httptest.NewRecorder()
	request := httptest.NewRequest(
		http.MethodPost, "/api/jobs/resume-intel",
		strings.NewReader(`{"skills":[],"titles":[]}`),
	)
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	if store.skillCalls != 0 || store.titleCalls != 0 {
		t.Fatalf("store calls = %d/%d, want 0/0", store.skillCalls, store.titleCalls)
	}
	var body map[string]json.RawMessage
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if string(body["skills"]) != "{}" || string(body["titles"]) != "{}" {
		t.Fatalf("skills = %s, titles = %s, want {} and {}", body["skills"], body["titles"])
	}
}

func TestResumeIntelHandlerStoreError(t *testing.T) {
	store := &entityIntelTestStore{skillErr: errors.New("boom")}
	mux := newEntityIntelTestMux(store)
	response := httptest.NewRecorder()
	request := httptest.NewRequest(
		http.MethodPost, "/api/jobs/resume-intel", strings.NewReader(`{"skills":["go"]}`),
	)
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
}

func TestEntityIntelHandlerCachesRepeatLookups(t *testing.T) {
	store := &entityIntelTestStore{}
	mux := newEntityIntelTestMux(store)
	for i := 0; i < 2; i++ {
		response := httptest.NewRecorder()
		request := httptest.NewRequest(
			http.MethodPost, "/api/jobs/resume-intel",
			strings.NewReader(`{"skills":["Golang"],"titles":["Backend Engineer"]}`),
		)
		mux.ServeHTTP(response, request)
		if response.Code != http.StatusOK {
			t.Fatalf("pass %d status = %d, body = %s", i, response.Code, response.Body.String())
		}
	}
	if store.skillCalls != 1 || store.titleCalls != 1 {
		t.Fatalf("store calls = %d/%d, want 1/1 (cached second pass)", store.skillCalls, store.titleCalls)
	}
	// A different country must miss the cache.
	response := httptest.NewRecorder()
	request := httptest.NewRequest(
		http.MethodPost, "/api/jobs/resume-intel",
		strings.NewReader(`{"skills":["Golang"],"country":"Germany"}`),
	)
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusOK || store.skillCalls != 2 {
		t.Fatalf("status = %d, skill calls = %d, want 2", response.Code, store.skillCalls)
	}
}

func TestEntityIntelHandlerUnavailableStore(t *testing.T) {
	mux := newEntityIntelTestMux(&struct{ Store }{})
	for _, request := range []*http.Request{
		httptest.NewRequest(http.MethodGet, "/api/jobs/skill-intel?skill=go", nil),
		httptest.NewRequest(http.MethodGet, "/api/jobs/title-intel?title=Engineer", nil),
		httptest.NewRequest(http.MethodPost, "/api/jobs/resume-intel", strings.NewReader(`{}`)),
	} {
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, request)
		if response.Code != http.StatusServiceUnavailable {
			t.Fatalf("%s %s status = %d, want 503", request.Method, request.URL.Path, response.Code)
		}
	}
}

func TestEntityIntelDoesNotCallPadMLRoleFallback(t *testing.T) {
	store := &entityIntelTestStore{}
	handler := newTestHandler(store, nil, nil, nil, nil, nil)
	predictor := &fakeRolePredictor{available: true, role: "backend", conf: 0.9}
	handler.SetPadML(predictor)
	mux := http.NewServeMux()
	handler.Register(mux)
	response := httptest.NewRecorder()
	request := httptest.NewRequest(
		http.MethodPost, "/api/jobs/resume-intel",
		strings.NewReader(`{"titles":["Backend Wizard"]}`),
	)
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	if predictor.calls != 0 {
		t.Fatalf("predictor calls = %d, want 0", predictor.calls)
	}
	var body ResumeIntelResponse
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	intel, ok := body.Titles["Backend Wizard"]
	if !ok {
		t.Fatalf("titles = %#v", body.Titles)
	}
	if intel.Role != "" || intel.RoleSource != "" {
		t.Fatalf("role = %q/%q, want catalog-only empty role", intel.Role, intel.RoleSource)
	}
}
