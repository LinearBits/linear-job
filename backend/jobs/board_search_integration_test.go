package jobs

import (
	"context"
	"slices"
	"strings"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgxpool"
)

// legacyBoardSearchSQL is the board's text-search predicate as the queries
// inlined it before migration 443, kept verbatim as the reference the indexed
// jobtrace_search_job_ids must agree with row for row.
const legacyBoardSearchSQL = `
select j.id::text
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
where
  ($2::text !~ '[^a-z0-9 ]' and (
    j.search_vector @@ websearch_to_tsquery('english', $1::text)
    or j.search_vector @@ websearch_to_tsquery('simple', $1::text)))
  or ((char_length(trim($1::text)) >= 3 or $2::text ~ '[^a-z0-9 ]') and (
    c.name ilike '%' || replace(replace(replace(trim($1::text), '\', '\\'), '%', '\%'), '_', '\_') || '%'
    or j.title ilike '%' || replace(replace(replace(trim($1::text), '\', '\\'), '%', '\%'), '_', '\_') || '%'))
  or ($2::text <> '' and $2::text = any(j.skills))`

type boardSearchCatalog struct {
	analytics, reactor string
	reactTitle         string // "Senior React Engineer" at Zephyrine Analytics, skills {react}
	reactorPlatform    string // "Platform Engineer" at Reactor Labs (company-name substring only)
	reactNativeAnalyst string // "react" only in the description
	csharp             string // "C# Developer", skills {c#}
	golang             string // "Go Engineer", skills {go}
	literalUnderscore  string // title "Data_Ops Lead"
	wildcardLookalike  string // title "DataXOps Lead"
	percentTitle       string // title "100% Remote QA"
	hiddenReact        string // matches "react" but hidden
	nonCanonicalReact  string // matches "react" but merged into reactTitle
	unrelated          string
	ids                []string
}

func seedBoardSearchCatalog(t *testing.T, ctx context.Context, db *database.DB) boardSearchCatalog {
	t.Helper()
	c := boardSearchCatalog{
		analytics:          "e4430000-0000-4000-8000-000000000001",
		reactor:            "e4430000-0000-4000-8000-000000000002",
		reactTitle:         "e4431000-0000-4000-8000-000000000001",
		reactorPlatform:    "e4431000-0000-4000-8000-000000000002",
		reactNativeAnalyst: "e4431000-0000-4000-8000-000000000003",
		csharp:             "e4431000-0000-4000-8000-000000000004",
		golang:             "e4431000-0000-4000-8000-000000000005",
		literalUnderscore:  "e4431000-0000-4000-8000-000000000006",
		wildcardLookalike:  "e4431000-0000-4000-8000-000000000007",
		percentTitle:       "e4431000-0000-4000-8000-000000000008",
		hiddenReact:        "e4431000-0000-4000-8000-000000000009",
		nonCanonicalReact:  "e4431000-0000-4000-8000-00000000000a",
		unrelated:          "e4431000-0000-4000-8000-00000000000b",
	}
	c.ids = []string{
		c.reactTitle, c.reactorPlatform, c.reactNativeAnalyst, c.csharp, c.golang, c.literalUnderscore,
		c.wildcardLookalike, c.percentTitle, c.hiddenReact, c.nonCanonicalReact, c.unrelated,
	}
	cleanup := func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_jobs where company_id in ($1::uuid, $2::uuid)`, c.analytics, c.reactor)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id in ($1::uuid, $2::uuid)`, c.analytics, c.reactor)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values
		($1::uuid, 'Zephyrine Analytics', 'zephyrine-analytics-443', 'greenhouse', 'zephyrine-analytics-443'),
		($2::uuid, 'Reactor Labs', 'reactor-labs-443', 'greenhouse', 'reactor-labs-443')`, c.analytics, c.reactor)
	type row struct {
		id, company, title, description string
		skills                          []string
	}
	for i, r := range []row{
		{c.reactTitle, c.analytics, "Senior React Engineer", "Ship the dashboard.", []string{"react"}},
		{c.reactorPlatform, c.reactor, "Platform Engineer", "Kubernetes clusters and billing.", nil},
		{c.reactNativeAnalyst, c.analytics, "Data Analyst", "Occasional React Native reports.", nil},
		{c.csharp, c.analytics, "C# Developer", "Services on .NET.", []string{"c#"}},
		{c.golang, c.analytics, "Go Engineer", "Payments services.", []string{"go"}},
		{c.literalUnderscore, c.analytics, "Data_Ops Lead", "Pipelines.", nil},
		{c.wildcardLookalike, c.analytics, "DataXOps Lead", "Pipelines.", nil},
		{c.percentTitle, c.analytics, "100% Remote QA", "Manual testing.", nil},
		{c.hiddenReact, c.analytics, "Hidden React Engineer", "Hidden.", []string{"react"}},
		{c.nonCanonicalReact, c.analytics, "Senior React Engineer", "Duplicate listing.", []string{"react"}},
		{c.unrelated, c.analytics, "Office Manager", "Front desk.", nil},
	} {
		skills := r.skills
		if skills == nil {
			skills = []string{}
		}
		exec(`insert into linear_job.jobtrace_jobs
			(id, company_id, external_id, title, location, description, apply_url, skills)
		values ($1::uuid, $2::uuid, $3, $4, 'Austin, TX', $5, $6, $7)`,
			r.id, r.company, "board-search-443-"+string(rune('a'+i)), r.title, r.description,
			"https://example.test/board-search-443/"+string(rune('a'+i)), skills)
	}
	exec(`update linear_job.jobtrace_jobs set hidden = true where id = $1::uuid`, c.hiddenReact)
	exec(`update linear_job.jobtrace_jobs set is_canonical = false, canonical_job_id = $2::uuid where id = $1::uuid`,
		c.nonCanonicalReact, c.reactTitle)
	return c
}

func boardSearchIDs(t *testing.T, ctx context.Context, pool *pgxpool.Pool, sql string, args ...any) []string {
	t.Helper()
	rows, err := pool.Query(ctx, sql, args...)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	seen := map[string]bool{}
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	slices.Sort(out)
	return out
}

func onlySeeded(ids, seeded []string) []string {
	out := []string{}
	for _, id := range ids {
		if slices.Contains(seeded, id) {
			out = append(out, id)
		}
	}
	slices.Sort(out)
	return out
}

// The indexed search (migration 443) must match exactly the rows the inline
// predicate did, for every kind of query the box takes, and the board's list
// and count must keep agreeing — with custom and with generic plans.
func TestBoardSearchMatchesLegacyPredicateIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	c := seedBoardSearchCatalog(t, ctx, db)

	cases := []struct {
		q    string
		want []string // seeded ids the board lists (visible rows only)
	}{
		// Title words, the company "Reactor Labs" as a substring, a description
		// word and the skill token all count; hidden and merged rows never do.
		{"react", []string{c.reactTitle, c.reactorPlatform, c.reactNativeAnalyst}},
		{"REACT", []string{c.reactTitle, c.reactorPlatform, c.reactNativeAnalyst}},
		{"Zephyrine", []string{c.reactTitle, c.reactNativeAnalyst, c.csharp, c.golang, c.literalUnderscore, c.wildcardLookalike, c.percentTitle, c.unrelated}},
		{"reactor lab", []string{c.reactorPlatform}},
		// A symbol skill is matched literally and by skill, never as "c".
		{"C#", []string{c.csharp}},
		// Two letters: words and skills, no substring ("Go" inside "Zephyrine…" titles).
		{"go", []string{c.golang}},
		{"golang", []string{c.golang}},
		// LIKE wildcards in the text are literal.
		{"data_ops", []string{c.literalUnderscore}},
		{"100%", []string{c.percentTitle}},
		{`\`, []string{}},
		{`"senior react"`, []string{c.reactTitle}},
		// Search syntax applies to words; the substring arms see the raw text.
		{"react -senior", []string{c.reactNativeAnalyst}},
		// A stop word is no search at all.
		{"the", []string{}},
		{"x", []string{}},
		{"qwzxv-no-such-word", []string{}},
	}

	repo := NewRepository(db)
	genericCfg := db.Pool().Config().Copy()
	genericCfg.ConnConfig.RuntimeParams["plan_cache_mode"] = "force_generic_plan"
	genericPool, err := pgxpool.NewWithConfig(ctx, genericCfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(genericPool.Close)
	genericRepo := NewRepository(database.NewDB(genericPool))

	for _, tc := range cases {
		qSkill := qSkillParam(tc.q)
		legacy := boardSearchIDs(t, ctx, db.Pool(), legacyBoardSearchSQL, tc.q, qSkill)
		indexed := boardSearchIDs(t, ctx, db.Pool(),
			`select id::text from linear_job.jobtrace_search_job_ids($1::text, $2::text) as s(id)`, tc.q, qSkill)
		if !slices.Equal(legacy, indexed) {
			t.Errorf("q=%q: indexed search %v, inline predicate %v", tc.q, indexed, legacy)
		}

		for name, r := range map[string]*Repository{"custom": repo, "generic": genericRepo} {
			// Run past the five custom plans a prepared statement gets before
			// Postgres may switch it to a generic one.
			for range 6 {
				page, err := r.ListJobs(ctx, JobFilter{Q: tc.q, Status: "active", Sort: "relevance", Limit: 500})
				if err != nil {
					t.Fatalf("%s q=%q: %v", name, tc.q, err)
				}
				got := onlySeeded(jobIDs(page.Jobs), c.ids)
				want := slices.Sorted(slices.Values(tc.want))
				if !slices.Equal(got, want) {
					t.Fatalf("%s q=%q: board lists %v, want %v", name, tc.q, got, want)
				}
				if page.Total != int64(len(page.Jobs)) {
					t.Fatalf("%s q=%q: total %d for %d rows", name, tc.q, page.Total, len(page.Jobs))
				}
			}
		}
	}
}

// The search function turns sequential scans off for its own statements only;
// the caller's session keeps its planner settings.
func TestBoardSearchFunctionScopesItsPlannerSettingIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	conn, err := db.Pool().Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	var config []string
	if err := conn.QueryRow(ctx, `select coalesce(proconfig, '{}') from pg_proc
		where oid = 'linear_job.jobtrace_search_job_ids(text, text)'::regprocedure`).Scan(&config); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(config, "enable_seqscan=off") {
		t.Fatalf("jobtrace_search_job_ids config = %v, want enable_seqscan=off", config)
	}
	var seqscan string
	if err := conn.QueryRow(ctx, `select (select count(*) from linear_job.jobtrace_search_job_ids('react', 'react'))::text
		|| current_setting('enable_seqscan')`).Scan(&seqscan); err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(seqscan, "on") {
		t.Fatalf("enable_seqscan after a search = %q, want on", seqscan)
	}
}
