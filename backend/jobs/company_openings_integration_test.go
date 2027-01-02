//go:build integration

package jobs

import (
	"context"
	"fmt"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/internal/careersite"
)

func TestCompanyOpeningsRepositoryIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	const board, shared = "itest-board-co", "itest-shared-co"
	slugs := []string{board, shared}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(context.Background(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	cleanup := func() { exec(`delete from jobs.company_opening_stats where company_slug = any($1)`, slugs) }
	cleanup()
	t.Cleanup(cleanup)
	claim := func(maxAge time.Duration) []string {
		t.Helper()
		got, err := repo.ClaimCompanyBoards(ctx, []string{board}, maxAge)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}

	if got := claim(time.Hour); !reflect.DeepEqual(got, []string{board}) {
		t.Fatalf("first claim = %v", got)
	}
	if got := claim(time.Hour); len(got) != 0 {
		t.Fatalf("a board being read was claimed again: %v", got)
	}
	if err := repo.ReleaseCompanyBoard(ctx, board); err != nil {
		t.Fatal(err)
	}
	if got := claim(time.Hour); len(got) != 1 {
		t.Fatalf("a released board was not claimed: %v", got)
	}
	posted := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	first := careersite.Board{Total: 900, New: new(4), Mix: []careersite.Count{{Label: "Backend", Count: 1}}, Openings: []careersite.Opening{
		{Title: "Java 100% Engineer", URL: "https://a.test/1", Location: "Austin", PostedAt: posted},
		{Title: "Office Manager", URL: "https://a.test/2", Remote: true},
	}}
	if err := repo.SaveCompanyBoard(ctx, board, first); err != nil {
		t.Fatal(err)
	}
	if got := claim(time.Hour); len(got) != 0 {
		t.Fatalf("a fresh board was claimed: %v", got)
	}
	stats, err := repo.ListCompanyOpeningStats(ctx, []string{board})
	if err != nil || len(stats) != 1 {
		t.Fatalf("stats = %+v, %v", stats, err)
	}
	if s := stats[0]; s.Source != "board" || *s.OpenRoles != 900 || *s.NewRoles != 4 || s.RemoteRoles != nil || s.CheckedAt == nil || s.Failed || !reflect.DeepEqual(s.RoleMix, first.Mix) {
		t.Fatalf("stats = %+v", s)
	}
	all, err := repo.ListCompanyOpeningStats(ctx, nil)
	if err != nil || !slices.ContainsFunc(all, func(s CompanyOpeningStats) bool { return s.Slug == board && len(s.RoleMix) == 0 }) {
		t.Fatalf("all stats miss the board: %v", err)
	}

	// A read that could not make out every role closes none of them, until one
	// has gone unseen for a month.
	partial := first
	partial.Partial, partial.Openings = true, first.Openings[:1]
	if err := repo.SaveCompanyBoard(ctx, board, partial); err != nil {
		t.Fatal(err)
	}
	if kept, err := repo.ListCompanyOpenings(ctx, board); err != nil || len(kept) != 2 {
		t.Fatalf("after a partial read = %+v, %v", kept, err)
	}
	exec(`update jobs.company_openings set last_seen_at = now() - interval '31 days' where company_slug = $1`, board)
	if err := repo.SaveCompanyBoard(ctx, board, partial); err != nil {
		t.Fatal(err)
	}
	if kept, err := repo.ListCompanyOpenings(ctx, board); err != nil || len(kept) != 1 || kept[0].URL != "https://a.test/1" {
		t.Fatalf("a month after a partial read = %+v, %v", kept, err)
	}
	if err := repo.SaveCompanyBoard(ctx, board, first); err != nil {
		t.Fatal(err)
	}

	// The next read drops the role that closed and keeps the one still open.
	second := first
	second.Openings = append(slices.Clone(first.Openings[:1]), careersite.Opening{Title: "Data Engineer", URL: "https://a.test/3"})
	if err := repo.SaveCompanyBoard(ctx, board, second); err != nil {
		t.Fatal(err)
	}
	openings, err := repo.ListCompanyOpenings(ctx, board)
	if err != nil || len(openings) != 2 || openings[0].URL != "https://a.test/1" || !openings[0].PostedAt.Equal(posted) || openings[1].URL != "https://a.test/3" {
		t.Fatalf("openings = %+v, %v", openings, err)
	}

	search := func(q openingsQuery) []string {
		t.Helper()
		q.Limit = 10
		found, err := repo.SearchCompanyOpenings(ctx, q)
		if err != nil {
			t.Fatal(err)
		}
		var urls []string
		for _, o := range found {
			if slices.Contains(slugs, o.CompanySlug) {
				urls = append(urls, o.URL)
			}
		}
		return urls
	}
	for _, tc := range []struct {
		name  string
		query openingsQuery
		want  []string
	}{
		{"two words", openingsQuery{Words: []openingWord{{Text: "engineer"}, {Text: "java"}}}, []string{"https://a.test/1"}},
		{"a literal percent", openingsQuery{Words: []openingWord{{Text: "100%"}}}, []string{"https://a.test/1"}},
		{"a wildcard is not one", openingsQuery{Words: []openingWord{{Text: "j_va"}}}, nil},
		{"the company by name", openingsQuery{Words: []openingWord{{Text: "itest", Companies: []string{board}}, {Text: "data"}}}, []string{"https://a.test/3"}},
		{"chosen companies", openingsQuery{Companies: []string{board}}, []string{"https://a.test/1", "https://a.test/3"}},
		{"a place", openingsQuery{Place: "aust"}, []string{"https://a.test/1"}},
		{"an excluded company", openingsQuery{Companies: slugs, Excluded: []string{board}}, nil},
		{"another company excluded", openingsQuery{Companies: slugs, Excluded: []string{shared}}, []string{"https://a.test/1", "https://a.test/3"}},
		{"remote only", openingsQuery{Companies: []string{board}, Remote: true}, nil},
	} {
		if got := search(tc.query); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s = %v, want %v", tc.name, got, tc.want)
		}
	}

	// A day later the board is due again; a failure keeps the old numbers.
	exec(`update jobs.company_opening_stats set checked_at = now() - interval '2 days', attempted_at = now() - interval '2 days' where company_slug = $1`, board)
	if got := claim(24 * time.Hour); !reflect.DeepEqual(got, []string{board}) {
		t.Fatalf("due claim = %v", got)
	}
	if err := repo.FailCompanyBoard(ctx, board); err != nil {
		t.Fatal(err)
	}
	exec(`update jobs.company_opening_stats set attempted_at = now() - interval '15 minutes' where company_slug = $1`, board)
	if got := claim(24 * time.Hour); len(got) != 0 {
		t.Fatalf("claimed 15 minutes after a failure: %v", got)
	}
	exec(`update jobs.company_opening_stats set attempted_at = now() - interval '25 minutes' where company_slug = $1`, board)
	if got := claim(24 * time.Hour); len(got) != 1 {
		t.Fatalf("not claimed 25 minutes after a failure: %v", got)
	}
	if stats, _ = repo.ListCompanyOpeningStats(ctx, []string{board}); !stats[0].Failed || *stats[0].OpenRoles != 900 {
		t.Fatalf("after a failure = %+v", stats[0])
	}
	exec(`update jobs.company_opening_stats set checked_at = now() - interval '15 days' where company_slug = $1`, board)
	if got := search(openingsQuery{Companies: []string{board}}); got != nil {
		t.Fatalf("two-week-old titles still found: %v", got)
	}
	exec(`update jobs.company_openings set last_seen_at=now()-interval '15 days' where company_slug=$1`, board)
	if err := repo.SaveCompanyOpeningStatsOnly(ctx, board, first); err != nil {
		t.Fatal(err)
	}
	if got := search(openingsQuery{Companies: []string{board}}); got != nil {
		t.Fatalf("a summary refresh revived stale titles: %v", got)
	}

	// Members' pages add up, keep a known place, and fade after a month.
	share := func(openings ...careersite.Opening) CompanyOpeningStats {
		t.Helper()
		if err := repo.ShareCompanyOpenings(ctx, shared, openings); err != nil {
			t.Fatal(err)
		}
		stats, err := repo.ListCompanyOpeningStats(ctx, []string{shared})
		if err != nil || len(stats) != 1 {
			t.Fatalf("shared stats = %+v, %v", stats, err)
		}
		return stats[0]
	}
	share(careersite.Opening{Title: "Cloud Architect", URL: "https://b.test/1", Location: "Paris"},
		careersite.Opening{Title: "Cloud Architect", URL: "https://b.test/1", Location: "Paris"})
	s := share(careersite.Opening{Title: "Cloud Architect II", URL: "https://b.test/1"}, careersite.Opening{Title: "Tax Analyst", URL: "https://b.test/2", Remote: true})
	if s.Source != "companion" || *s.OpenRoles != 2 || *s.RemoteRoles != 1 || s.NewRoles != nil || !reflect.DeepEqual(s.RoleMix, []careersite.Count{{Label: "Architecture", Count: 1}}) {
		t.Fatalf("shared = %+v", s)
	}
	openings, err = repo.ListCompanyOpenings(ctx, shared)
	if err != nil || !slices.ContainsFunc(openings, func(o CompanyOpening) bool { return o.Title == "Cloud Architect II" && o.Location == "Paris" }) {
		t.Fatalf("shared openings = %+v, %v", openings, err)
	}
	exec(`update jobs.company_openings set last_seen_at = now() - interval '31 days' where company_slug = $1`, shared)
	many := make([]careersite.Opening, careersite.MaxOpenings+5)
	for i := range many {
		many[i] = careersite.Opening{Title: "Consultant", URL: fmt.Sprintf("https://b.test/many/%d", i)}
	}
	if s := share(many...); *s.OpenRoles != careersite.MaxOpenings {
		t.Fatalf("kept %d shared titles", *s.OpenRoles)
	}
	partial.Openings = many[:careersite.MaxOpenings]
	if err := repo.SaveCompanyBoard(ctx, board, partial); err != nil {
		t.Fatal(err)
	}
	var kept int
	err = db.Pool().QueryRow(ctx, `select count(*) from jobs.company_openings where company_slug=$1`, board).Scan(&kept)
	if err != nil || kept != careersite.MaxOpenings {
		t.Fatalf("partial boards retained %d titles, error %v", kept, err)
	}
}

func TestCompanyStatsOnlyIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	slugs := []string{"itest-stats-a", "itest-stats-b", "itest-stats-c"}
	cleanup := func() {
		_, _ = db.Pool().Exec(context.Background(), `delete from jobs.company_opening_stats where company_slug = any($1)`, slugs)
		_, _ = db.Pool().Exec(context.Background(), `delete from jobs.company_openings where company_slug = any($1)`, slugs)
	}
	cleanup()
	t.Cleanup(cleanup)

	claimed, err := repo.ClaimStaleCompanyStats(ctx, slugs, companyStatsWeeklyMaxAge, 2)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(claimed, []string{"itest-stats-a", "itest-stats-b"}) {
		t.Fatalf("first weekly claim = %v, want [itest-stats-a itest-stats-b]", claimed)
	}

	board := careersite.Board{
		Total:  42,
		New:    new(5),
		Remote: new(12),
		Mix:    []careersite.Count{{Label: "Backend", Count: 10}},
		Openings: []careersite.Opening{
			{Title: "Staff Engineer", URL: "https://stats.test/1", Location: "Remote", Remote: true},
		},
	}
	if err := repo.SaveCompanyOpeningStatsOnly(ctx, "itest-stats-a", board); err != nil {
		t.Fatal(err)
	}
	// Verify stats saved, and ZERO rows written to jobs.company_openings.
	stats, err := repo.ListCompanyOpeningStats(ctx, []string{"itest-stats-a"})
	if err != nil || len(stats) != 1 || stats[0].OpenRoles == nil || *stats[0].OpenRoles != 42 {
		t.Fatalf("stats = %+v, err = %v", stats, err)
	}
	openings, err := repo.ListCompanyOpenings(ctx, "itest-stats-a")
	if err != nil || len(openings) != 0 {
		t.Fatalf("SaveCompanyOpeningStatsOnly wrote %d rows to company_openings, want 0", len(openings))
	}

	// Next claim should pick only the remaining unchecked company ("itest-stats-c").
	claimed2, err := repo.ClaimStaleCompanyStats(ctx, slugs, companyStatsWeeklyMaxAge, 2)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(claimed2, []string{"itest-stats-c"}) {
		t.Fatalf("second weekly claim = %v, want [itest-stats-c]", claimed2)
	}
	claimed, err = repo.ClaimCompanyBoards(ctx, slugs[:1], openingsMaxAge)
	if err != nil || !slices.Equal(claimed, slugs[:1]) {
		t.Fatalf("fresh counts without titles blocked a detail read: %v, %v", claimed, err)
	}
	claimed, err = repo.ClaimCompanyBoards(ctx, slugs[:1], openingsMaxAge)
	if err != nil || len(claimed) != 0 {
		t.Fatalf("concurrent detail read claimed twice: %v, %v", claimed, err)
	}
}
