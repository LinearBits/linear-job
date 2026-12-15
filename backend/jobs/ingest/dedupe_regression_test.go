//go:build integration

package ingest

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/google/uuid"
)

func TestDedupePreservesDistinctPostings(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	prior := skillsExtractor
	SetSkillsExtractor(func(_, _, _ string, tags []string) []string { return tags })
	t.Cleanup(func() { SetSkillsExtractor(prior) })
	withSettings(t, Settings{Market: MarketGlobal})
	withITOnly(t, false)

	board := func(t *testing.T, provider, name string) string {
		t.Helper()
		id := uuid.NewString()
		if _, err := pool.Exec(ctx, `
          insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token,poll_enabled)
          values($1,$2,$3,$4,$3,false)`, id, name, id, provider); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1`, id); err != nil {
				t.Error(err)
			}
		})
		return id
	}
	ingest := func(t *testing.T, company string, raw RawJob) string {
		t.Helper()
		if _, err := ProcessCompanyJobsPartial(ctx, db, company, []RawJob{raw}); err != nil {
			t.Fatal(err)
		}
		var id string
		if err := pool.QueryRow(ctx, `select id::text from linear_job.jobtrace_jobs where company_id=$1 and external_id=$2`,
			company, raw.ExternalID).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	parent := func(t *testing.T, id string) string {
		t.Helper()
		var root string
		if err := pool.QueryRow(ctx, "select coalesce(canonical_job_id,id)::text from linear_job.jobtrace_jobs where id=$1", id).Scan(&root); err != nil {
			t.Fatal(err)
		}
		return root
	}
	merge := func(t *testing.T, a, b string) {
		t.Helper()
		if err := MergeJobsManual(ctx, db, a, b); err != nil {
			t.Fatal(err)
		}
	}
	split := func(t *testing.T, a, b string) {
		t.Helper()
		if err := SplitDuplicateJob(ctx, db, a, b, "Distinct vacancies", "local-fixture"); err != nil {
			t.Fatal(err)
		}
	}
	sweep := func(t *testing.T) {
		t.Helper()
		if _, err := RunDedupeSweep(ctx, db, 2000); err != nil {
			t.Fatal(err)
		}
	}

	t.Run("shared_application_form_keeps_unrelated_employers_separate", func(t *testing.T) {
		a := board(t, "greenhouse", "Fixture University")
		b := board(t, "career_jsonld", "Fixture Bank")
		form := "https://apply.example.test/general-intake"
		first := ingest(t, a, RawJob{Title: "Staff Platform Engineer", ExternalID: "form-1", ApplyURL: form})
		second := ingest(t, b, RawJob{Title: "Junior Mobile Developer", ExternalID: "form-2", ApplyURL: form})
		if parent(t, first) == parent(t, second) {
			t.Fatal("shared intake form merged different employers")
		}
	})
	t.Run("third_source_preserves_distinct_requisitions_on_one_board", func(t *testing.T) {
		a := board(t, "remoteok", "Fixture Bridge Company")
		b := board(t, "greenhouse", "Fixture Bridge Company")
		role := RawJob{Title: "Backend Engineer", ApplyURL: "https://example.test/shared-bridge"}
		role.ExternalID = "one"
		one := ingest(t, a, role)
		role.ExternalID = "two"
		two := ingest(t, a, role)
		if parent(t, one) != one || parent(t, two) != two {
			t.Fatal("same-board protection did not create two separate postings")
		}
		role.ExternalID = "bridge"
		bridge := ingest(t, b, role)
		sweep(t)
		if parent(t, one) == parent(t, two) || (parent(t, one) != bridge && parent(t, two) != bridge) {
			t.Fatal("cross-source match should preserve both same-board requisitions")
		}
	})
	t.Run("third_source_respects_an_operator_split", func(t *testing.T) {
		a := board(t, "remoteok", "Fixture Split Employer")
		b := board(t, "workingnomads", "Fixture Split Employer")
		c := board(t, "greenhouse", "Fixture Split Employer")
		shared := "https://example.test/operator-split-bridge"
		first := ingest(t, a, RawJob{ExternalID: "ops-a", Title: "Backend Engineer", ApplyURL: shared})
		second := ingest(t, b, RawJob{ExternalID: "ops-b", Title: "Backend Engineer", ApplyURL: shared})
		if parent(t, second) != first {
			t.Fatal("fixture did not start with a merged pair")
		}
		split(t, first, second)
		sweep(t)
		if parent(t, first) != first || parent(t, second) != second {
			t.Fatal("original operator exclusion did not hold without a third posting")
		}
		third := ingest(t, c, RawJob{ExternalID: "ops-c", Title: "Backend Engineer", ApplyURL: shared})
		sweep(t)
		var exists bool
		if err := pool.QueryRow(ctx, `select exists(select 1 from linear_job.jobtrace_dedupe_exclusions
          where job_id_a=least($1::uuid,$2::uuid) and job_id_b=greatest($1::uuid,$2::uuid))`, first, second).Scan(&exists); err != nil {
			t.Fatal(err)
		}
		if !exists || parent(t, first) == parent(t, second) || (parent(t, first) != third && parent(t, second) != third) {
			t.Fatal("third source bypassed the split exclusion")
		}
	})
	t.Run("split_and_repoll_restore_original_details", func(t *testing.T) {
		a := board(t, "greenhouse", "Fixture Source A")
		b := board(t, "lever", "Fixture Source B")
		original := RawJob{ExternalID: "foreign-a", Title: "Backend Engineer", ApplyURL: "https://example.test/foreign-a", Description: "Maintain this API.", Tags: []string{"go"}}
		other := RawJob{ExternalID: "foreign-b", Title: "Senior Frontend Engineer", ApplyURL: "https://example.test/foreign-b",
			Description: "Design frontend architecture and maintain the customer web application across international storefronts.", Tags: []string{"react"}}
		first := ingest(t, a, original)
		second := ingest(t, b, other)
		merge(t, first, second)
		split(t, first, second)
		ingest(t, a, original)
		ingest(t, b, other)
		var desc, hash string
		var skills []string
		if err := pool.QueryRow(ctx, `select description, skills, content_hash from linear_job.jobtrace_jobs where id=$1`, first).Scan(&desc, &skills, &hash); err != nil {
			t.Fatal(err)
		}
		if parent(t, first) != first || desc != original.Description || !slices.Contains(skills, "go") || slices.Contains(skills, "react") || hash == "" {
			t.Fatalf("source metadata was not restored on repoll: %q %v, hash present %t", desc, skills, hash != "")
		}
	})
	t.Run("split_preserves_sighting_dates", func(t *testing.T) {
		a := board(t, "greenhouse", "Fixture Source Dates A")
		b := board(t, "lever", "Fixture Source Dates B")
		first := ingest(t, a, RawJob{ExternalID: "time-a", Title: "Backend Engineer", ApplyURL: "https://example.test/time-a"})
		second := ingest(t, b, RawJob{ExternalID: "time-b", Title: "Data Engineer", ApplyURL: "https://example.test/time-b"})
		merge(t, first, second)
		if _, err := pool.Exec(ctx, `update linear_job.jobtrace_job_sources
          set first_seen_at=now()-interval '12 days',last_seen_at=now()-interval '9 days'
          where source_job_id=$1`, second); err != nil {
			t.Fatal(err)
		}
		split(t, first, second)
		var begin, end time.Time
		if err := pool.QueryRow(ctx, `select first_seen_at,last_seen_at from linear_job.jobtrace_job_sources
          where canonical_job_id=$1 and source_job_id=$1`, second).Scan(&begin, &end); err != nil {
			t.Fatal(err)
		}
		if time.Since(begin) < 11*24*time.Hour || time.Since(end) < 8*24*time.Hour {
			t.Fatalf("expected both historic sighting dates, got %v %v", begin, end)
		}
	})
	t.Run("merge_retains_one_compensation_basis", func(t *testing.T) {
		a := board(t, "greenhouse", "Fixture Comp A")
		b := board(t, "lever", "Fixture Comp B")
		first := ingest(t, a, RawJob{ExternalID: "pay-a", Title: "Backend Engineer", ApplyURL: "https://example.test/pay-a",
			SalaryMin: 35, SalaryCurrency: "USD", SalaryUnit: "hour"})
		second := ingest(t, b, RawJob{ExternalID: "pay-b", Title: "Data Engineer", ApplyURL: "https://example.test/pay-b",
			SalaryMax: 156000, SalaryCurrency: "USD", SalaryUnit: "year"})
		merge(t, first, second)
		var low int
		var high, maxAnnual *int
		var unit string
		if err := pool.QueryRow(ctx, `select comp_min,comp_max,comp_unit,salary_max from linear_job.jobtrace_jobs where id=$1`, first).
			Scan(&low, &high, &unit, &maxAnnual); err != nil {
			t.Fatal(err)
		}
		if low != 35 || high != nil || unit != "hour" || maxAnnual != nil {
			t.Fatalf("merged incompatible pay: %d–%v %s; annual %v", low, high, unit, maxAnnual)
		}
	})

	t.Run("make_primary_keeps_the_active_posting_visible", func(t *testing.T) {
		a := board(t, "greenhouse", "Fixture Promote A")
		b := board(t, "lever", "Fixture Promote B")
		live := ingest(t, a, RawJob{ExternalID: "promo-a", Title: "Backend Engineer", ApplyURL: "https://example.test/promo-a"})
		closed := ingest(t, b, RawJob{ExternalID: "promo-b", Title: "Data Engineer", ApplyURL: "https://example.test/promo-b"})
		merge(t, live, closed)
		if err := ProcessCompanyJobs(ctx, db, b, nil); err != nil {
			t.Fatal(err)
		}
		var status string
		if err := pool.QueryRow(ctx, `select status from linear_job.jobtrace_jobs where id=$1`, closed).Scan(&status); err != nil || status != "gone" {
			t.Fatalf("expected the child to close: %s %v", status, err)
		}
		if err := MergeJobsManual(ctx, db, closed, live); err == nil {
			t.Fatal("closed posting was accepted as primary")
		}
		var visible int
		if err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_jobs
          where id in ($1,$2) and status='active' and is_canonical and not hidden`, live, closed).Scan(&visible); err != nil {
			t.Fatal(err)
		}
		clusters, err := db.Q.ListDuplicateJobClusters(ctx, 50)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.ContainsFunc(clusters, func(c postgres.ListDuplicateJobClustersRow) bool { return c.CanonicalID == live }) {
			t.Fatal("the active cluster disappeared from review")
		}
		if visible != 1 || parent(t, live) != live {
			t.Fatal("the rejected promotion affected search visibility")
		}
	})

	t.Run("merging_boards_preserves_provider_local_requisition_ids", func(t *testing.T) {
		a := board(t, "greenhouse", "Fixture Merged Employer")
		b := board(t, "lever", "Fixture Merged Employer")
		first := ingest(t, a, RawJob{ExternalID: "123", Title: "Senior Backend Engineer", ApplyURL: "https://example.test/ats-one/123"})
		second := ingest(t, b, RawJob{ExternalID: "123", Title: "Junior Frontend Engineer", ApplyURL: "https://example.test/ats-two/123"})
		if parent(t, first) != first || parent(t, second) != second {
			t.Fatal("roles should be independent before board merge")
		}
		_, err := MergeCompanies(ctx, db, a, b)
		if err == nil {
			t.Fatal("merged boards from separate ATS providers")
		}
		var status string
		if err := pool.QueryRow(ctx, `select status from linear_job.jobtrace_jobs where id=$1`, second).Scan(&status); err != nil {
			t.Fatal(err)
		}
		if status != "active" || parent(t, second) != second || parent(t, first) != first {
			t.Fatal("the rejected merge changed distinct vacancies")
		}
	})
}
