package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

type answersPageStore struct {
	Store
	category string
	search   string
	limit    int
	offset   int
	legacy   bool
}

func (s *answersPageStore) PageAnswers(_ context.Context, _ string, category, search string, limit, offset int, _ []string) (AnswersPage, error) {
	s.category, s.search, s.limit, s.offset = category, search, limit, offset
	return AnswersPage{Answers: []Answer{{ID: "one", Category: category}}, Totals: map[string]int{category: 4}}, nil
}

func (s *answersPageStore) ListAnswers(context.Context, string) ([]Answer, error) {
	s.legacy = true
	return []Answer{{ID: "legacy"}}, nil
}

func TestAnswersPageValidatesCategoryAndPreservesLegacyList(t *testing.T) {
	store := &answersPageStore{}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	request := func(path string) *httptest.ResponseRecorder {
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, path, nil))
		return res
	}
	res := request("/api/jobs/answers?limit=10&offset=20&category=work_auth&q=%20Needle%20")
	if res.Code != http.StatusOK {
		t.Fatalf("page status = %d: %s", res.Code, res.Body.String())
	}
	var page AnswersPage
	if err := json.Unmarshal(res.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if len(page.Answers) != 1 || page.Totals["work_auth"] != 4 || store.category != "work_auth" || store.search != "Needle" || store.limit != 10 || store.offset != 20 {
		t.Fatalf("unexpected page: %#v, store: %#v", page, store)
	}
	if res := request("/api/jobs/answers?limit=10&category=unknown"); res.Code != http.StatusBadRequest {
		t.Fatalf("invalid category status = %d", res.Code)
	}
	res = request("/api/jobs/answers")
	if res.Code != http.StatusOK || !store.legacy {
		t.Fatalf("legacy response = %d: %s", res.Code, res.Body.String())
	}
}

func TestAnswersPageCategoryTotalsAndProfileIsolation(t *testing.T) {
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
	for _, item := range []struct{ category, question, answer string }{
		{"general", "Needle question", "First"},
		{"general", "Other question", "Needle answer"},
		{"work_auth", "Needle work authorization", "Yes"},
	} {
		if _, err := repo.CreateAnswer(ctx, profileID, item.category, item.question, item.answer, false); err != nil {
			t.Fatal(err)
		}
	}
	other, err := repo.CreateAnswer(ctx, otherProfileID, "general", "Needle private", "Other owner", true)
	if err != nil {
		t.Fatal(err)
	}
	first, err := repo.PageAnswers(ctx, profileID, "", "needle", 1, 0, nil)
	if err != nil || len(first.Answers) != 2 || first.Totals["general"] != 2 || first.Totals["work_auth"] != 1 {
		t.Fatalf("first category page = %#v, error = %v", first, err)
	}
	second, err := repo.PageAnswers(ctx, profileID, "general", "needle", 1, 1, nil)
	if err != nil || len(second.Answers) != 1 || second.Totals["general"] != 2 || second.Answers[0].ID == first.Answers[0].ID {
		t.Fatalf("second general page = %#v, error = %v", second, err)
	}
	literal, err := repo.PageAnswers(ctx, profileID, "", "%", 10, 0, nil)
	if err != nil || len(literal.Answers) != 0 {
		t.Fatalf("literal percent search returned %#v, error = %v", literal, err)
	}
	if _, err := repo.CreateAnswer(ctx, profileID, "compensation", "Target pay", "Flexible", true); err != nil {
		t.Fatal(err)
	}
	favorites, err := repo.PageAnswers(ctx, profileID, "", "needle", 1, 0, []string{other.ID, second.Answers[0].ID})
	if err != nil || len(favorites.Answers) != 1 || favorites.Answers[0].ID != second.Answers[0].ID || favorites.Totals["general"] != 1 {
		t.Fatalf("favorite page = %#v, error = %v", favorites, err)
	}
	if favorites.Stats == nil || *favorites.Stats != (AnswerLibraryStats{CoveredCategories: 3, DefaultCount: 1}) {
		t.Fatalf("full-library stats = %#v", favorites.Stats)
	}
}
