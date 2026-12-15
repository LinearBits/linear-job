package jobs

import (
	"context"
	"fmt"
	"os"
	"strconv"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestEntityIntelUsesConsistentReadOnlySnapshot(t *testing.T) {
	if entityIntelTxOptions.IsoLevel != pgx.RepeatableRead {
		t.Fatalf("isolation = %q, want repeatable read", entityIntelTxOptions.IsoLevel)
	}
	if entityIntelTxOptions.AccessMode != pgx.ReadOnly {
		t.Fatalf("access mode = %q, want read only", entityIntelTxOptions.AccessMode)
	}
}

type intelJobSeed struct {
	company   string
	external  string
	title     string
	status    string
	hidden    bool
	salaryMin *int
	salaryMax *int
	currency  string
	postedAt  *time.Time
	skills    []string
	role      string
}

func insertIntelJob(t *testing.T, ctx context.Context, pool *pgxpool.Pool, seed intelJobSeed) {
	t.Helper()
	status := seed.status
	if status == "" {
		status = "active"
	}
	skills := seed.skills
	if skills == nil {
		skills = []string{}
	}
	_, err := pool.Exec(ctx, `
		insert into linear_job.jobtrace_jobs(
		  company_id, external_id, title, location, remote, department,
		  salary_min, salary_max, salary_currency, status, hidden,
		  posted_at, first_seen_at, last_seen_at, last_changed_at, skills, role
		) values (
		  $1::uuid, $2, $3, 'Austin, TX', false, 'Engineering',
		  $4, $5, $6, $7, $8, $9, now(), now(), now(), $10::text[], $11
		)`,
		seed.company, seed.external, seed.title,
		seed.salaryMin, seed.salaryMax, seed.currency, status, seed.hidden,
		seed.postedAt, skills, seed.role,
	)
	if err != nil {
		t.Fatal(err)
	}
}

func intelIntPtr(n int) *int { return &n }

func intelTimePtr(v time.Time) *time.Time { return &v }

func TestEntityIntelRepositoryIntegration(t *testing.T) {
	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}

	suffix := strconv.FormatInt(time.Now().UnixNano(), 10)
	companyIDs := make([]string, 2)
	for i := range companyIDs {
		err := pool.QueryRow(ctx, `
			insert into linear_job.jobtrace_companies(
			  name, slug, ats_provider, board_token, poll_enabled
			) values ($1, $2, 'manual', $2, false)
			returning id::text`,
			"Entity Intel Test "+strconv.Itoa(i+1), "entity-intel-"+suffix+"-"+strconv.Itoa(i+1),
		).Scan(&companyIDs[i])
		if err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			`delete from linear_job.jobtrace_salary_history where company_id = any($1::uuid[])`,
			companyIDs)
		_, _ = pool.Exec(context.Background(),
			`delete from linear_job.jobtrace_companies where id = any($1::uuid[])`,
			companyIDs)
		pool.Close()
	})

	now := time.Now().UTC()
	anchor := "intelanchor" + suffix
	co := func(i int) string { return fmt.Sprintf("intelco%d-%s", i, suffix) }
	anchorPlus := []string{anchor}
	for i := 1; i <= 9; i++ {
		anchorPlus = append(anchorPlus, co(i))
	}

	// Anchor skill: three active jobs (one older than 30 days by posted_at, one
	// dated only by first_seen_at), plus a hidden and a gone job that must not
	// count anywhere.
	insertIntelJob(t, ctx, pool, intelJobSeed{
		company: companyIDs[0], external: "intel-anchor-1-" + suffix,
		title: "Intel Anchor Alpha " + suffix, postedAt: intelTimePtr(now),
		skills: anchorPlus,
	})
	insertIntelJob(t, ctx, pool, intelJobSeed{
		company: companyIDs[1], external: "intel-anchor-2-" + suffix,
		title: "Intel Anchor Beta " + suffix, postedAt: intelTimePtr(now.AddDate(0, 0, -60)),
		skills: []string{anchor, co(1)},
	})
	insertIntelJob(t, ctx, pool, intelJobSeed{
		company: companyIDs[0], external: "intel-anchor-3-" + suffix,
		title:  "Intel Anchor Gamma " + suffix,
		skills: []string{anchor, co(1), co(2)},
	})
	insertIntelJob(t, ctx, pool, intelJobSeed{
		company: companyIDs[0], external: "intel-anchor-hidden-" + suffix,
		title: "Intel Anchor Hidden " + suffix, hidden: true, postedAt: intelTimePtr(now),
		skills: []string{anchor},
	})
	insertIntelJob(t, ctx, pool, intelJobSeed{
		company: companyIDs[1], external: "intel-anchor-gone-" + suffix,
		title: "Intel Anchor Gone " + suffix, status: "gone", postedAt: intelTimePtr(now),
		skills: []string{anchor},
	})

	// Comp gates: 4 samples, 5 samples from one company, 5 samples from two
	// companies (plus a wrong-currency posting that must stay out of comp).
	gate4 := "intelgate4" + suffix
	gate51 := "intelgate51" + suffix
	gate52 := "intelgate52" + suffix
	for i := 0; i < 4; i++ {
		insertIntelJob(t, ctx, pool, intelJobSeed{
			company: companyIDs[i%2], external: fmt.Sprintf("intel-gate4-%d-%s", i, suffix),
			title: fmt.Sprintf("Intel Gate Four %d %s", i, suffix), postedAt: intelTimePtr(now),
			salaryMin: intelIntPtr(100000 + i*10000), salaryMax: intelIntPtr(120000 + i*10000),
			currency: "USD", skills: []string{gate4},
		})
	}
	for i := 0; i < 5; i++ {
		insertIntelJob(t, ctx, pool, intelJobSeed{
			company: companyIDs[0], external: fmt.Sprintf("intel-gate51-%d-%s", i, suffix),
			title: fmt.Sprintf("Intel Gate FiveOne %d %s", i, suffix), postedAt: intelTimePtr(now),
			salaryMin: intelIntPtr(100000 + i*10000), salaryMax: intelIntPtr(120000 + i*10000),
			currency: "USD", skills: []string{gate51},
		})
	}
	for i := 0; i < 5; i++ {
		insertIntelJob(t, ctx, pool, intelJobSeed{
			company: companyIDs[i%2], external: fmt.Sprintf("intel-gate52-%d-%s", i, suffix),
			title:     fmt.Sprintf("Intel Gate FiveTwo %d %s", i, suffix),
			postedAt:  intelTimePtr(now.Add(-time.Duration(i) * time.Hour)),
			salaryMin: intelIntPtr(100000 + i*10000), salaryMax: intelIntPtr(120000 + i*10000),
			currency: "USD", skills: []string{gate52},
		})
	}
	insertIntelJob(t, ctx, pool, intelJobSeed{
		company: companyIDs[0], external: "intel-gate52-eur-" + suffix,
		title: "Intel Gate FiveTwo EUR " + suffix, postedAt: intelTimePtr(now.Add(-6 * time.Hour)),
		salaryMin: intelIntPtr(90000), salaryMax: intelIntPtr(110000),
		currency: "EUR", skills: []string{gate52},
	})

	repository := NewRepository(database.NewDB(pool))
	missing := "intelmissing" + suffix
	generatedAt, skills, err := repository.SkillIntel(
		ctx,
		[]string{anchor, gate4, gate51, gate52, missing},
		EntityIntelFilter{Currency: "USD"},
	)
	if err != nil {
		t.Fatal(err)
	}
	if generatedAt.IsZero() {
		t.Fatal("generatedAt is zero")
	}
	if len(skills) != 5 {
		t.Fatalf("skills map has %d keys, want 5", len(skills))
	}

	anchorIntel := skills[anchor]
	if anchorIntel.ActiveJobs != 3 || anchorIntel.NewJobs30d != 2 || anchorIntel.CompanyCount != 2 {
		t.Fatalf("anchor demand = %+v", anchorIntel)
	}
	if len(anchorIntel.TopCompanies) != 2 ||
		anchorIntel.TopCompanies[0].JobCount != 2 ||
		anchorIntel.TopCompanies[0].Name == "" ||
		anchorIntel.TopCompanies[0].Slug == "" ||
		anchorIntel.TopCompanies[0].ID == "" {
		t.Fatalf("anchor top companies = %#v", anchorIntel.TopCompanies)
	}
	if len(anchorIntel.CoSkills) != intelCoSkills {
		t.Fatalf("anchor co-skills = %#v, want %d entries", anchorIntel.CoSkills, intelCoSkills)
	}
	if anchorIntel.CoSkills[0].Skill != co(1) || anchorIntel.CoSkills[0].Count != 3 ||
		anchorIntel.CoSkills[1].Skill != co(2) || anchorIntel.CoSkills[1].Count != 2 {
		t.Fatalf("anchor co-skills = %#v", anchorIntel.CoSkills)
	}
	for _, coSkill := range anchorIntel.CoSkills {
		if coSkill.Skill == anchor {
			t.Fatalf("anchor appears in its own co-skills: %#v", anchorIntel.CoSkills)
		}
	}
	if len(anchorIntel.SampleJobs) != 3 || anchorIntel.SampleJobs[0].CompanyName == "" {
		t.Fatalf("anchor sample jobs = %#v", anchorIntel.SampleJobs)
	}

	if skills[gate4].Comp != nil {
		t.Fatalf("4 samples must not publish comp: %#v", skills[gate4].Comp)
	}
	if skills[gate51].Comp != nil {
		t.Fatalf("5 samples from one company must not publish comp: %#v", skills[gate51].Comp)
	}
	gate52Intel := skills[gate52]
	if gate52Intel.Comp == nil || gate52Intel.Comp.Median == nil || *gate52Intel.Comp.Median != 130000 {
		t.Fatalf("gate52 comp = %#v", gate52Intel.Comp)
	}
	if gate52Intel.Comp.SampleSize != 5 || gate52Intel.Comp.CompanyCount != 2 ||
		gate52Intel.Comp.Currency != "USD" || gate52Intel.Comp.Confidence != "low" {
		t.Fatalf("gate52 comp = %#v (EUR posting must be excluded)", gate52Intel.Comp)
	}
	if gate52Intel.ActiveJobs != 6 {
		t.Fatalf("gate52 active jobs = %d, want 6 (EUR posting still counts as demand)", gate52Intel.ActiveJobs)
	}
	if len(gate52Intel.SampleJobs) != intelSampleJobs {
		t.Fatalf("gate52 sample jobs = %d, want %d", len(gate52Intel.SampleJobs), intelSampleJobs)
	}
	first, last := gate52Intel.SampleJobs[0], gate52Intel.SampleJobs[intelSampleJobs-1]
	if first.PostedAt == nil || last.PostedAt == nil || !first.PostedAt.After(*last.PostedAt) {
		t.Fatalf("gate52 sample jobs not recent-first: %#v", gate52Intel.SampleJobs)
	}

	missingIntel := skills[missing]
	if missingIntel.Skill != missing || missingIntel.ActiveJobs != 0 || missingIntel.Comp != nil ||
		missingIntel.TopCompanies == nil || missingIntel.CoSkills == nil || missingIntel.SampleJobs == nil ||
		len(missingIntel.TopCompanies) != 0 || len(missingIntel.CoSkills) != 0 || len(missingIntel.SampleJobs) != 0 {
		t.Fatalf("missing skill entry = %#v", missingIntel)
	}

	// A full-width batch stays a constant number of queries and returns a total map.
	bulk := make([]string, 0, maxIntelSkills)
	bulk = append(bulk, anchor)
	for i := 1; i < maxIntelSkills; i++ {
		bulk = append(bulk, fmt.Sprintf("intelbulk%d-%s", i, suffix))
	}
	_, bulkOut, err := repository.SkillIntel(ctx, bulk, EntityIntelFilter{Currency: "USD"})
	if err != nil {
		t.Fatal(err)
	}
	if len(bulkOut) != maxIntelSkills {
		t.Fatalf("bulk map has %d keys, want %d", len(bulkOut), maxIntelSkills)
	}

	// Titles.
	roleTitle := "Entity Intel Backend " + suffix
	titleSkill := "inteltitleskill" + suffix
	for i := 0; i < 5; i++ {
		role := ""
		if i < 3 {
			role = "backend"
		}
		insertIntelJob(t, ctx, pool, intelJobSeed{
			company: companyIDs[i%2], external: fmt.Sprintf("intel-title-%d-%s", i, suffix),
			title: roleTitle, postedAt: intelTimePtr(now.Add(-time.Duration(i) * time.Hour)),
			salaryMin: intelIntPtr(100000 + i*10000), salaryMax: intelIntPtr(120000 + i*10000),
			currency: "USD", skills: []string{titleSkill}, role: role,
		})
	}
	thinTitle := "Entity Intel Design " + suffix
	for i := 0; i < 2; i++ {
		insertIntelJob(t, ctx, pool, intelJobSeed{
			company: companyIDs[i%2], external: fmt.Sprintf("intel-thin-%d-%s", i, suffix),
			title: thinTitle, postedAt: intelTimePtr(now), role: "design",
		})
	}
	percentTitle := "100% Intel Remote " + suffix
	insertIntelJob(t, ctx, pool, intelJobSeed{
		company: companyIDs[0], external: "intel-percent-" + suffix,
		title: percentTitle, postedAt: intelTimePtr(now),
	})

	lowerRoleQuery := "entity intel backend " + suffix
	thinQuery := "entity intel design " + suffix
	percentQuery := "100% intel remote " + suffix
	underscoreQuery := "100_ intel remote " + suffix
	nothingQuery := "entity intel nothing " + suffix
	generatedAt, titles, err := repository.TitleIntel(
		ctx,
		[]string{lowerRoleQuery, thinQuery, percentQuery, underscoreQuery, nothingQuery},
		EntityIntelFilter{Currency: "USD"},
	)
	if err != nil {
		t.Fatal(err)
	}
	if generatedAt.IsZero() || len(titles) != 5 {
		t.Fatalf("generatedAt = %v, titles map has %d keys, want 5", generatedAt, len(titles))
	}

	roleIntel := titles[lowerRoleQuery]
	if roleIntel.ActiveJobs != 5 || roleIntel.NewJobs30d != 5 || roleIntel.CompanyCount != 2 {
		t.Fatalf("role title demand = %+v (ilike must be case-insensitive)", roleIntel)
	}
	if roleIntel.Role != "backend" || roleIntel.RoleSource != "jobs" {
		t.Fatalf("role title role = %q/%q, want backend/jobs", roleIntel.Role, roleIntel.RoleSource)
	}
	if roleIntel.Comp == nil || roleIntel.Comp.Median == nil || *roleIntel.Comp.Median != 130000 ||
		roleIntel.Comp.SampleSize != 5 || roleIntel.Comp.CompanyCount != 2 {
		t.Fatalf("role title comp = %#v", roleIntel.Comp)
	}
	if len(roleIntel.TopSkills) == 0 || roleIntel.TopSkills[0].Skill != titleSkill ||
		roleIntel.TopSkills[0].Count != 5 || len(roleIntel.TopSkills) > intelTitleTopSkills {
		t.Fatalf("role title top skills = %#v", roleIntel.TopSkills)
	}
	if len(roleIntel.SampleJobs) != 5 || roleIntel.SampleJobs[0].CompanySlug == "" {
		t.Fatalf("role title sample jobs = %#v", roleIntel.SampleJobs)
	}

	thinIntel := titles[thinQuery]
	if thinIntel.ActiveJobs != 2 || thinIntel.Role != "" || thinIntel.RoleSource != "" {
		t.Fatalf("thin title = %+v (2 role samples must not elect a role)", thinIntel)
	}

	if got := titles[percentQuery].ActiveJobs; got != 1 {
		t.Fatalf("literal %%-title matches = %d, want 1", got)
	}
	if got := titles[underscoreQuery].ActiveJobs; got != 0 {
		t.Fatalf("underscore query matches = %d, want 0 (wildcards must be escaped)", got)
	}

	nothingIntel := titles[nothingQuery]
	if nothingIntel.Title != nothingQuery || nothingIntel.ActiveJobs != 0 ||
		nothingIntel.Comp != nil || nothingIntel.TopSkills == nil || nothingIntel.SampleJobs == nil ||
		len(nothingIntel.TopSkills) != 0 || len(nothingIntel.SampleJobs) != 0 {
		t.Fatalf("zero-match title entry = %#v", nothingIntel)
	}
}
