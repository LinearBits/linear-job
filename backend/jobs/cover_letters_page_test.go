package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

type coverLettersPageStore struct {
	Store
	search string
	limit  int
	offset int
	legacy bool
}

func TestCoverLettersPageSearchAndProfileIsolation(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	profileID, otherProfileID := uuid.NewString(), uuid.NewString()
	for _, id := range []string{profileID, otherProfileID} {
		if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
		defer func() {
			_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), id)
			_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, id)
		}()
	}
	repo := NewRepository(db)
	for _, entry := range []struct{ title, jobTitle, company, body string }{
		{"Needle letter", "Engineer", "Acme", "First body"},
		{"Second letter", "Needle analyst", "Beta", "Second body"},
		{"Third letter", "Manager", "Needle Corp", "Third body"},
	} {
		if _, err := repo.CreateCoverLetter(ctx, profileID, nil, entry.title, entry.jobTitle, entry.company, entry.body, "professional", "manual", ""); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := repo.CreateCoverLetter(ctx, otherProfileID, nil, "Needle from another owner", "", "", "Private", "professional", "manual", ""); err != nil {
		t.Fatal(err)
	}
	first, err := repo.PageCoverLetters(ctx, profileID, "needle", 2, 0)
	if err != nil || len(first) != 2 {
		t.Fatalf("first page length = %d, error = %v", len(first), err)
	}
	second, err := repo.PageCoverLetters(ctx, profileID, "needle", 2, 2)
	if err != nil || len(second) != 1 {
		t.Fatalf("second page length = %d, error = %v", len(second), err)
	}
	seen := map[string]bool{}
	for _, letter := range append(first, second...) {
		if seen[letter.ID] || strings.Contains(letter.Title, "another owner") {
			t.Fatalf("duplicate or cross-profile letter: %q", letter.Title)
		}
		seen[letter.ID] = true
	}
	literal, err := repo.PageCoverLetters(ctx, profileID, "%", 2, 0)
	if err != nil || len(literal) != 0 {
		t.Fatalf("literal percent search returned %d letters, error = %v", len(literal), err)
	}
}

func (s *coverLettersPageStore) PageCoverLetters(_ context.Context, _ string, search string, limit, offset int) ([]CoverLetter, error) {
	s.search, s.limit, s.offset = search, limit, offset
	return []CoverLetter{{ID: "one"}, {ID: "two"}, {ID: "three"}}, nil
}

func (s *coverLettersPageStore) ListCoverLetters(context.Context, string) ([]CoverLetter, error) {
	s.legacy = true
	return []CoverLetter{{ID: "legacy"}}, nil
}

func TestCoverLettersPageBoundsAndPreservesLegacyList(t *testing.T) {
	store := &coverLettersPageStore{}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	request := func(path string) *httptest.ResponseRecorder {
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil))
		return res
	}
	res := request("/api/jobs/cover-letters?limit=2&offset=4&q=%20Engineer%20")
	if res.Code != http.StatusOK {
		t.Fatalf("page status = %d: %s", res.Code, res.Body.String())
	}
	var page struct {
		CoverLetters []CoverLetter `json:"coverLetters"`
		HasMore      bool          `json:"hasMore"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if len(page.CoverLetters) != 2 || !page.HasMore || store.search != "Engineer" || store.limit != 3 || store.offset != 4 {
		t.Fatalf("unexpected page: %#v, store: %#v", page, store)
	}
	if res := request("/api/jobs/cover-letters?limit=0"); res.Code != http.StatusBadRequest {
		t.Fatalf("invalid limit status = %d", res.Code)
	}
	if res := request("/api/jobs/cover-letters?limit=2&q=" + strings.Repeat("a", 121)); res.Code != http.StatusBadRequest {
		t.Fatalf("long search status = %d", res.Code)
	}
	res = request("/api/jobs/cover-letters")
	if res.Code != http.StatusOK || !store.legacy || !strings.Contains(res.Body.String(), "legacy") {
		t.Fatalf("legacy response = %d: %s", res.Code, res.Body.String())
	}
}
