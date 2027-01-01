package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/internal/careersite"
)

// fakeOpeningsStore records what the openings routes read and write.
type fakeOpeningsStore struct {
	extensionCompanionTestStore
	mu              sync.Mutex
	fresh           map[string]bool
	stats           map[string]CompanyOpeningStats
	statsOnlySaves  []string
	fullBoardSaves  []string
	shared          map[string][]careersite.Opening
	failed          []string
	freed           []string
	claimed         time.Duration
	staleClaimLimit int
	query           openingsQuery
	found           []CompanyOpening
	prefs           ApplyPreferences
	prefErr         error
}

func newFakeOpeningsStore() *fakeOpeningsStore {
	return &fakeOpeningsStore{
		fresh: map[string]bool{}, stats: map[string]CompanyOpeningStats{}, shared: map[string][]careersite.Opening{},
	}
}

func (s *fakeOpeningsStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return s.prefs, s.prefErr
}

func (s *fakeOpeningsStore) ListCompanyOpeningStats(_ context.Context, slugs []string) ([]CompanyOpeningStats, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []CompanyOpeningStats{}
	for slug, stats := range s.stats {
		if slugs == nil || slices.Contains(slugs, slug) {
			out = append(out, stats)
		}
	}
	slices.SortFunc(out, func(a, b CompanyOpeningStats) int { return strings.Compare(a.Slug, b.Slug) })
	return out, nil
}

func (s *fakeOpeningsStore) ClaimCompanyBoards(_ context.Context, slugs []string, maxAge time.Duration) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.claimed = maxAge
	return slices.DeleteFunc(slices.Clone(slugs), func(slug string) bool { return s.fresh[slug] }), nil
}

func (s *fakeOpeningsStore) ClaimStaleCompanyStats(_ context.Context, slugs []string, maxAge time.Duration, limit int) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.claimed = maxAge
	s.staleClaimLimit = limit
	due := slices.DeleteFunc(slices.Clone(slugs), func(slug string) bool { return s.fresh[slug] })
	if limit > 0 && len(due) > limit {
		due = due[:limit]
	}
	return due, nil
}

func (s *fakeOpeningsStore) SaveCompanyBoard(_ context.Context, slug string, board careersite.Board) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.fullBoardSaves = append(s.fullBoardSaves, slug)
	s.stats[slug] = CompanyOpeningStats{Slug: slug, Source: "board", OpenRoles: &board.Total}
	return nil
}

func (s *fakeOpeningsStore) SaveCompanyOpeningStatsOnly(_ context.Context, slug string, board careersite.Board) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.statsOnlySaves = append(s.statsOnlySaves, slug)
	s.stats[slug] = CompanyOpeningStats{
		Slug:        slug,
		Source:      "board",
		OpenRoles:   &board.Total,
		NewRoles:    board.New,
		RemoteRoles: board.Remote,
		RoleMix:     board.Mix,
	}
	return nil
}

func (s *fakeOpeningsStore) FailCompanyBoard(_ context.Context, slug string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.failed = append(s.failed, slug)
	return nil
}

func (s *fakeOpeningsStore) ReleaseCompanyBoard(_ context.Context, slug string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.freed = append(s.freed, slug)
	return nil
}

func (s *fakeOpeningsStore) ShareCompanyOpenings(_ context.Context, slug string, openings []careersite.Opening) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.shared[slug] = openings
	return nil
}

func (s *fakeOpeningsStore) ListCompanyOpenings(context.Context, string) ([]CompanyOpening, error) {
	return s.found, nil
}

func (s *fakeOpeningsStore) SearchCompanyOpenings(_ context.Context, query openingsQuery) ([]CompanyOpening, error) {
	s.query = query
	return s.found, nil
}

type fakeBoards struct {
	mu    sync.Mutex
	reads []string
}

func (b *fakeBoards) Read(_ context.Context, c careersite.Company) (careersite.Board, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.reads = append(b.reads, c.Slug)
	switch c.Slug {
	case "1x":
		return careersite.Board{}, errors.New("board answered 404")
	case "aalyria":
		return careersite.Board{}, fmt.Errorf("aalyria: %w", careersite.ErrBusy)
	}
	return careersite.Board{Total: 7}, nil
}

func openingsHandler(auth profile.Authenticator) (*Handler, *fakeOpeningsStore, *fakeBoards) {
	store, boards := newFakeOpeningsStore(), &fakeBoards{}
	return &Handler{repo: store, auth: auth, boards: boards}, store, boards
}

func serveOpenings(h *Handler, method, path, body string) *httptest.ResponseRecorder {
	mux := http.NewServeMux()
	h.registerCompanyOpeningRoutes(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
	return rec
}

func TestRefreshReadsOnlyStaleReadableBoards(t *testing.T) {
	h, store, boards := openingsHandler(allowAuth{id: "p1"})
	store.fresh["2k"] = true
	store.stats["2k"] = CompanyOpeningStats{Slug: "2k", Source: "board"}
	// Capgemini's platform cannot be read; "nobody" is not in the directory.
	rec := serveOpenings(h, http.MethodPost, "/api/jobs/companies/openings/refresh",
		`{"companies":["1password","1password","2k","1x","aalyria","capgemini","nobody"]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("refresh = %d %s", rec.Code, rec.Body.String())
	}
	slices.Sort(boards.reads)
	if want := []string{"1password", "1x", "aalyria"}; !reflect.DeepEqual(boards.reads, want) {
		t.Errorf("read %v, want %v", boards.reads, want)
	}
	if !reflect.DeepEqual(store.failed, []string{"1x"}) {
		t.Errorf("failed = %v", store.failed)
	}
	if !reflect.DeepEqual(store.freed, []string{"aalyria"}) {
		t.Errorf("released = %v", store.freed)
	}
	if store.claimed != openingsMaxAge {
		t.Errorf("claimed numbers older than %v", store.claimed)
	}
	var answer struct{ Companies []CompanyOpeningStats }
	if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if len(answer.Companies) != 2 || answer.Companies[0].Slug != "1password" || *answer.Companies[0].OpenRoles != 7 {
		t.Errorf("answer = %+v", answer.Companies)
	}

	serveOpenings(h, http.MethodPost, "/api/jobs/companies/openings/refresh", `{"companies":["1password"],"force":true}`)
	if store.claimed != openingsForcedMaxAge {
		t.Errorf("a forced refresh claimed numbers older than %v", store.claimed)
	}
}

func TestRefreshRefusals(t *testing.T) {
	const path = "/api/jobs/companies/openings/refresh"
	h, _, boards := openingsHandler(allowAuth{id: "p1"})
	many := `"` + strings.Join(careersite.SlugsOfKind("consulting")[:maxRefreshCompanies+1], `","`) + `"`
	for name, body := range map[string]string{
		"no companies": `{"companies":[]}`, "unknown company": `{"companies":["nobody"]}`,
		"too many": `{"companies":[` + many + `]}`, "bad json": `{`,
	} {
		if rec := serveOpenings(h, http.MethodPost, path, body); rec.Code != http.StatusBadRequest {
			t.Errorf("%s = %d", name, rec.Code)
		}
	}
	guest, _, _ := openingsHandler(fakeAuth{p: &profile.Profile{ID: "guest", IsAnonymous: true}})
	if rec := serveOpenings(guest, http.MethodPost, path, `{"companies":["1password"]}`); rec.Code != http.StatusUnauthorized {
		t.Errorf("guest refresh = %d", rec.Code)
	}
	if rec := serveOpenings(guest, http.MethodGet, "/api/jobs/companies/openings", ""); rec.Code != http.StatusOK {
		t.Errorf("guest stats = %d", rec.Code)
	}
	if len(boards.reads) != 0 {
		t.Errorf("a refused refresh read %v", boards.reads)
	}
}

func TestCompanyOpeningsRoute(t *testing.T) {
	h, store, _ := openingsHandler(allowAuth{id: "p1"})
	rec := serveOpenings(h, http.MethodGet, "/api/jobs/companies/capgemini/openings", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"company":null`) {
		t.Fatalf("never checked = %d %s", rec.Code, rec.Body.String())
	}
	store.stats["capgemini"] = CompanyOpeningStats{Slug: "capgemini", Source: "companion"}
	if rec := serveOpenings(h, http.MethodGet, "/api/jobs/companies/capgemini/openings", ""); !strings.Contains(rec.Body.String(), `"source":"companion"`) {
		t.Fatalf("checked = %s", rec.Body.String())
	}
	if rec := serveOpenings(h, http.MethodGet, "/api/jobs/companies/nobody/openings", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown company = %d", rec.Code)
	}
}

func TestSearchOpeningsQuery(t *testing.T) {
	h, store, _ := openingsHandler(allowAuth{id: "p1"})
	rec := serveOpenings(h, http.MethodGet, "/api/jobs/openings?q=Java+Capgemini&place=Remote&offset=60&type=consulting&companies=capgemini,1password", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("search = %d %s", rec.Code, rec.Body.String())
	}
	q := store.query
	if len(q.Words) != 2 || q.Words[0].Text != "java" || q.Words[0].Companies != nil || !slices.Contains(q.Words[1].Companies, "capgemini") {
		t.Errorf("words = %+v", q.Words)
	}
	if !q.Remote || q.Offset != 60 || q.Limit != openingsPageSize+1 || !reflect.DeepEqual(q.Companies, []string{"capgemini"}) {
		t.Errorf("query = %+v", q)
	}

	store.query, store.found = openingsQuery{}, make([]CompanyOpening, openingsPageSize+1)
	rec = serveOpenings(h, http.MethodGet, "/api/jobs/openings?q=a+b+c+d+e+f+g+h&place=+Austin", "")
	var answer struct {
		Roles []CompanyOpening
		More  bool
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil || len(answer.Roles) != openingsPageSize || !answer.More {
		t.Errorf("page = %d roles, more %v, %v", len(answer.Roles), answer.More, err)
	}
	if store.query.Place != "austin" || store.query.Remote || len(store.query.Words) != maxOpeningWords || store.query.Companies != nil {
		t.Errorf("query = %+v", store.query)
	}

	// A watchlist with no company of the chosen type matches nothing.
	store.query = openingsQuery{}
	rec = serveOpenings(h, http.MethodGet, "/api/jobs/openings?type=staffing&companies=1password", "")
	if !strings.Contains(rec.Body.String(), `"roles":[]`) || store.query.Limit != 0 {
		t.Errorf("empty watchlist = %s", rec.Body.String())
	}
	for _, bad := range []string{"-1", "x", "100000"} {
		if rec := serveOpenings(h, http.MethodGet, "/api/jobs/openings?offset="+bad, ""); rec.Code != http.StatusBadRequest {
			t.Errorf("offset %s = %d", bad, rec.Code)
		}
	}
}

func TestSearchLeavesOutExcludedCompanies(t *testing.T) {
	h, store, _ := openingsHandler(allowAuth{id: "p1"})
	if rec := serveOpenings(h, http.MethodGet, "/api/jobs/companies/excluded", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"companies":[]`) {
		t.Fatalf("no list = %d %s", rec.Code, rec.Body.String())
	}
	store.prefs.ExcludedCompanies = []string{"Capgemini, Inc.", "Not In The Directory"}
	if rec := serveOpenings(h, http.MethodGet, "/api/jobs/companies/excluded", ""); !strings.Contains(rec.Body.String(), `"companies":["capgemini"]`) {
		t.Fatalf("list = %s", rec.Body.String())
	}
	for _, address := range []string{"/api/jobs/openings", "/api/jobs/openings?q=capgemini&companies=capgemini,1password"} {
		if rec := serveOpenings(h, http.MethodGet, address, ""); rec.Code != http.StatusOK || !slices.Equal(store.query.Excluded, []string{"capgemini"}) {
			t.Errorf("%s = %d, excluded %v", address, rec.Code, store.query.Excluded)
		}
	}
	// Looking at one company on purpose still shows its roles.
	store.found = []CompanyOpening{{CompanySlug: "capgemini", Title: "Architect"}}
	if rec := serveOpenings(h, http.MethodGet, "/api/jobs/companies/capgemini/openings", ""); !strings.Contains(rec.Body.String(), "Architect") {
		t.Errorf("one company = %s", rec.Body.String())
	}
	// A list that cannot be read is an error, not a page with those companies.
	store.prefErr = errors.New("down")
	for _, address := range []string{"/api/jobs/openings", "/api/jobs/companies/excluded"} {
		if rec := serveOpenings(h, http.MethodGet, address, ""); rec.Code != http.StatusInternalServerError {
			t.Errorf("%s without preferences = %d", address, rec.Code)
		}
	}
}

type multiTokenOpeningsStore struct {
	*fakeOpeningsStore
	tokens map[string]struct {
		profileID string
		scopes    []string
	}
}

func (s *multiTokenOpeningsStore) AuthenticateExtensionToken(_ context.Context, tokenHash string) (string, []string, bool, error) {
	tok, ok := s.tokens[tokenHash]
	if !ok {
		return "", nil, false, nil
	}
	return tok.profileID, tok.scopes, true, nil
}

func TestBatchStatusSharesListingsOnlyWhenAsked(t *testing.T) {
	const (
		readOnlyToken = "ljx_read-only-listings"
		writerAToken  = "ljx_share-writer-a"
		writerBToken  = "ljx_share-writer-b"
	)
	baseStore, boards := newFakeOpeningsStore(), &fakeBoards{}
	store := &multiTokenOpeningsStore{
		fakeOpeningsStore: baseStore,
		tokens: map[string]struct {
			profileID string
			scopes    []string
		}{
			extensionTokenHash(readOnlyToken): {profileID: "p-ro", scopes: []string{scopeApplicationsRead}},
			extensionTokenHash(writerAToken):  {profileID: "p-a", scopes: []string{scopeApplicationsRead, scopeApplicationsWrite}},
			extensionTokenHash(writerBToken):  {profileID: "p-b", scopes: []string{scopeApplicationsRead, scopeApplicationsWrite}},
		},
	}
	h := &Handler{repo: store, auth: fakeAuth{p: proProfile()}, boards: boards}
	mux := http.NewServeMux()
	h.Register(mux)
	send := func(token, share string) {
		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/applications/batch-status", strings.NewReader(`{`+share+`"items":[
			{"key":"a","url":"https://careers.capgemini.com/job/Paris/1/?sid=x","title":"Cloud Architect","location":"Paris"},
			{"key":"b","url":"https://careers.capgemini.com/job/Paris/2/","title":"  "},
			{"key":"c","url":"https://jobs.ashbyhq.com/1password/4f1c","title":"Rust Developer"},
			{"key":"d","url":"https://www.linkedin.com/jobs/view/99","title":"Recruiter","company":"Capgemini"}]}`))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("batch-status = %d %s", rec.Code, rec.Body.String())
		}
		h.backgroundTasks().wg.Wait()
	}
	// Omitting share must never publish or refresh.
	send(writerAToken, "")
	if len(baseStore.shared) != 0 || len(boards.reads) != 0 {
		t.Fatalf("shared without being asked: %v, read %v", baseStore.shared, boards.reads)
	}
	// A read-only token must not mutate global company openings or trigger board refreshes.
	send(readOnlyToken, `"share":true,`)
	if len(baseStore.shared) != 0 || len(boards.reads) != 0 {
		t.Fatalf("read-only token mutated openings: %v, read %v", baseStore.shared, boards.reads)
	}
	// First write-scoped profile refreshes the readable board but holds companion listing pending quorum.
	send(writerAToken, `"share":true,`)
	if len(baseStore.shared) != 0 {
		t.Fatalf("single profile bypassed quorum: %+v", baseStore.shared)
	}
	if !reflect.DeepEqual(boards.reads, []string{"1password"}) {
		t.Errorf("read %v", boards.reads)
	}
	// Repeating from the same profile still does not satisfy quorum.
	send(writerAToken, `"share":true,`)
	if len(baseStore.shared) != 0 {
		t.Fatalf("same profile satisfied quorum twice: %+v", baseStore.shared)
	}
	// Second distinct write-scoped profile satisfies quorum and publishes.
	send(writerBToken, `"share":true,`)
	want := map[string][]careersite.Opening{"capgemini": {{Title: "Cloud Architect", Location: "Paris", URL: "https://careers.capgemini.com/job/Paris/1/"}}}
	if !reflect.DeepEqual(baseStore.shared, want) {
		t.Errorf("shared = %+v, want %+v", baseStore.shared, want)
	}
}
