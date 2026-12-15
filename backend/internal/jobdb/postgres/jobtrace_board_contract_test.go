package postgres

import (
	"os"
	"strings"
	"testing"
)

func normalizeSQL(s string) string {
	var kept []string
	for _, line := range strings.Split(s, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "--") {
			continue
		}
		kept = append(kept, line)
	}
	sql := strings.Join(strings.Fields(strings.ToLower(strings.Join(kept, "\n"))), " ")
	return strings.TrimSuffix(sql, ";")
}

// queryBlocks splits a sqlc query file into "-- name: X" blocks keyed by X.
func queryBlocks(t *testing.T, path string) map[string]string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, block := range strings.Split(string(raw), "-- name: ")[1:] {
		name := strings.Fields(block)[0]
		out[name] = block
	}
	return out
}

// boardFilterQueries are every query whose WHERE must match the board's
// filters, keyed by name, with the parameter carrying the viewer's mutes.
var boardFilterQueries = map[string]struct {
	sql      string
	file     string
	muteParm string
}{
	"ListJobtraceJobs":                      {listJobtraceJobs, "jobtrace.sql", "$35"},
	"CountJobtraceJobs":                     {countJobtraceJobs, "jobtrace.sql", "$32"},
	"FacetCountJobtraceApplicationChannels": {facetCountJobtraceApplicationChannels, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceBenefits":            {facetCountJobtraceBenefits, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceCompanySizes":        {facetCountJobtraceCompanySizes, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceContractTypes":       {facetCountJobtraceContractTypes, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceDepartments":         {facetCountJobtraceDepartments, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtracePayTransparency":     {facetCountJobtracePayTransparency, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceEmploymentTypes":     {facetCountJobtraceEmploymentTypes, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceIndustries":          {facetCountJobtraceIndustries, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceRoleCategories":      {facetCountJobtraceRoleCategories, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceSalaryCurrencies":    {facetCountJobtraceSalaryCurrencies, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceSeniorities":         {facetCountJobtraceSeniorities, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceSources":             {facetCountJobtraceSources, "jobtrace_facets.sql", "$32"},
	"FacetCountJobtraceWorkModes":           {facetCountJobtraceWorkModes, "jobtrace_facets.sql", "$32"},
}

// TestBoardQueriesMirrorQueryFiles guards compiled queries against their sources.
func TestBoardQueriesMirrorQueryFiles(t *testing.T) {
	files := map[string]map[string]string{
		"jobtrace.sql":        queryBlocks(t, "../../../db/sqlc/queries/jobtrace.sql"),
		"jobtrace_facets.sql": queryBlocks(t, "../../../db/sqlc/queries/jobtrace_facets.sql"),
	}
	for name, q := range boardFilterQueries {
		src, ok := files[q.file][name]
		if !ok {
			t.Errorf("%s missing from %s", name, q.file)
			continue
		}
		if name == "ListJobtraceJobs" {
			src = strings.NewReplacer(
				"sqlc.arg('q_synonyms')", "$41",
				"sqlc.arg('after_key')", "$42",
				"sqlc.narg(seen_after)", "$43",
				"sqlc.narg(seen_after_id)", "$44",
				"sqlc.narg(priority_alert_search_id)", "$45",
				"sqlc.narg(priority_seen_before)", "$46",
				"sqlc.arg(priority_alert_sources)", "$47",
				"sqlc.arg('contract_types')", "$48",
				"sqlc.arg('pay_unit')", "$49",
				"sqlc.arg('exclude_clearance')", "$50",
				"sqlc.arg('exclude_citizenship')", "$51",
				"sqlc.arg('citizenship_barred')", "$52",
				"sqlc.arg('citizen_of_countries')", "$53",
				"sqlc.arg('pay_disclosed')", "$54",
				"sqlc.arg('applyable_only')", "$55",
				"sqlc.arg('sponsorship_ok_countries')", "$56",
			).Replace(src)
		} else {
			src = strings.NewReplacer(
				"sqlc.arg('q_synonyms')", "$38",
				"sqlc.arg('contract_types')", "$39",
				"sqlc.arg('pay_unit')", "$40",
				"sqlc.arg('exclude_clearance')", "$41",
				"sqlc.arg('exclude_citizenship')", "$42",
				"sqlc.arg('citizenship_barred')", "$43",
				"sqlc.arg('citizen_of_countries')", "$44",
				"sqlc.arg('pay_disclosed')", "$45",
				"sqlc.arg('applyable_only')", "$46",
				"sqlc.arg('sponsorship_ok_countries')", "$47",
			).Replace(src)
		}
		// The generated const starts at the "-- name:" line the split consumed.
		if got, want := normalizeSQL(q.sql), normalizeSQL(strings.SplitN(src, "\n", 2)[1]); got != want {
			t.Errorf("%s: generated const drifted from db/queries/%s", name, q.file)
		}
	}
}

func TestBoardQueriesFilterDepartmentExactlyAndApplyMutes(t *testing.T) {
	for name, q := range boardFilterQueries {
		sql := normalizeSQL(q.sql)
		// Facets count trim(department) values, so the filter must be an
		// exact (case-insensitive) match or the counts disagree with results.
		if !strings.Contains(sql, "($7::text = '' or lower(trim(j.department)) = lower(trim($7::text)))") {
			t.Errorf("%s: department filter is not an exact match", name)
		}
		if strings.Contains(sql, "j.department ilike") {
			t.Errorf("%s: department filter still substring-matches", name)
		}
		p := q.muteParm
		for _, fragment := range []string{
			"(" + p + "::text = '' or not (",
			"m.profile_id = nullif(" + p + "::text, '')::uuid and m.kind = 'job' and m.target_id is not null",
			"m.profile_id = nullif(" + p + "::text, '')::uuid and m.kind = 'company' and m.target_id is not null",
			"m.kind = 'keyword'",
			// An explicit company filter keeps that company browsable.
			"($2::text = '' and (",
			// A NULL canonical id must not turn the NOT into NULL (dropping the row).
			"c.canonical_company_id is not null and c.canonical_company_id = any(",
		} {
			if !strings.Contains(sql, fragment) {
				t.Errorf("%s: mute exclusion is missing %q", name, fragment)
			}
		}
	}
}

// TestBoardQueriesSearchThroughIndexes keeps the search box on
// jobtrace_search_job_ids (migration 443, through its title-synonym wrapper
// jobtrace_search_job_ids_syn) in every board query. An inline OR over job and
// company columns cannot use an index, so each of a search's ~14 queries
// detoasted every posting's search_vector.
func TestBoardQueriesSearchThroughIndexes(t *testing.T) {
	for name, q := range boardFilterQueries {
		sql := normalizeSQL(q.sql)
		skill, synonyms := "$37", "$38"
		if name == "ListJobtraceJobs" {
			skill, synonyms = "$40", "$41"
		}
		want := "($4::text = '' or j.id in ( select s.id from linear_job.jobtrace_search_job_ids_syn($4::text, " +
			skill + "::text, " + synonyms + "::text) as s(id))) and"
		if !strings.Contains(sql, want) {
			t.Errorf("%s: q filter must read jobtrace_search_job_ids_syn($4, %s, %s)", name, skill, synonyms)
		}
		where, _, _ := strings.Cut(sql, " order by ")
		for _, inline := range []string{"j.search_vector @@", "c.name ilike '%'", "j.title ilike '%'", "= any(j.skills)"} {
			if strings.Contains(where, inline) {
				t.Errorf("%s: WHERE still matches q row by row (%q)", name, inline)
			}
		}
	}
}

func TestListJobtraceJobsOrderHasUniqueTiebreak(t *testing.T) {
	sql := normalizeSQL(listJobtraceJobs)
	if !strings.HasSuffix(sql, "k.s1, k.s2, k.ts, j.id limit $11 offset $12") {
		t.Fatal("ListJobtraceJobs must end its ORDER BY with a unique key or offset paging repeats/skips rows")
	}
}

func TestCompleteApplicationReminderOnlyOnce(t *testing.T) {
	sql := normalizeSQL(completeApplicationReminder)
	if !strings.Contains(sql, "and completed_at is null") {
		t.Fatal("completing a reminder twice must affect no rows so the handler 404s")
	}
}

func TestPagedJobListsHaveUniqueTiebreaks(t *testing.T) {
	for name, q := range map[string]struct{ sql, suffix string }{
		"ListJobtraceDeclinedJobs": {listJobtraceDeclinedJobs, "order by d.created_at desc, d.id desc limit $3::int offset $2::int"},
		"ListJobBookmarks":         {listJobBookmarks, "order by b.priority desc, b.updated_at desc, b.id desc limit $4::int offset $3::int"},
	} {
		if !strings.HasSuffix(normalizeSQL(q.sql), q.suffix) {
			t.Errorf("%s must order by a unique key before paging", name)
		}
	}
}
