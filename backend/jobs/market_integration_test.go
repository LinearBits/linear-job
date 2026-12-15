package jobs

import (
	"context"
	"slices"
	"strings"
	"testing"
)

// TestRoleCatalogReadsServeOnlyVisibleTechJobs covers the role filter, role
// counts, the companies directory, Market Pulse, salary insights by role and
// the hidden-job guards against a real database.
func TestRoleCatalogReadsServeOnlyVisibleTechJobs(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)

	const (
		acme   = "d1000000-0000-4000-8000-0000000000a1"
		globex = "d1000000-0000-4000-8000-0000000000b2"
		nurse  = "d1000000-0000-4000-8000-0000000000c3"
	)
	cleanup := func() {
		for _, company := range []string{acme, globex} {
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
		}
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
  ($1::uuid, 'Acme Role Test', 'acme-role-test', 'greenhouse', 'acme-role-test'),
  ($2::uuid, 'Globex Role Test', 'globex-role-test', 'lever', 'globex-role-test')`, acme, globex)
	exec(`insert into linear_job.jobtrace_jobs
  (company_id, external_id, title, remote, role_category, salary_min, salary_max, salary_currency, skills, first_seen_at)
values
  ($1::uuid, 'be', 'Backend Engineer', true, 'backend', 150000, 190000, 'USD', '{go,postgres}', now() - interval '1 day'),
  ($1::uuid, 'fe', 'Frontend Engineer', false, 'frontend', null, null, '', '{react}', now() - interval '20 days'),
  ($2::uuid, 'de', 'Data Engineer', false, 'data', null, null, '', '{python}', now() - interval '2 days')`, acme, globex)
	exec(`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, role_category, hidden, moderation_reason)
values ($1::uuid, $2::uuid, 'rn', 'Registered Nurse', 'other', true, 'not_it_role')`, nurse, acme)

	page, err := repo.ListJobs(ctx, JobFilter{Company: "acme-role-test", Roles: []string{"backend"}, Sort: "fresh", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 1 || len(page.Jobs) != 1 || page.Jobs[0].RoleCategory != "backend" {
		t.Fatalf("role-filtered page = total %d jobs %+v", page.Total, page.Jobs)
	}
	if page.RoleCounts["backend"] != 1 || page.RoleCounts["frontend"] != 1 || page.RoleCounts["other"] != 0 || len(page.RoleCounts) != 2 {
		t.Fatalf("roleCounts = %v, want backend and frontend only (counted without the role filter)", page.RoleCounts)
	}

	if job, err := repo.GetJob(ctx, nurse); err != nil || job != nil {
		t.Fatalf("hidden job served: %+v %v", job, err)
	}
	if rows, err := repo.ListJobsForMatch(ctx, []string{nurse}); err != nil || len(rows) != 0 {
		t.Fatalf("hidden job matched: %+v %v", rows, err)
	}

	directory, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: "role test", Sort: "open", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if directory.Total != 2 || len(directory.Companies) != 2 {
		t.Fatalf("directory = %+v", directory)
	}
	first := directory.Companies[0]
	if first.Slug != "acme-role-test" || first.OpenRoles != 2 || first.NewRoles7d != 1 || first.RemoteShare != 0.5 ||
		!slices.Equal(first.TopRoles, []string{"backend", "frontend"}) {
		t.Fatalf("acme directory row = %+v", first)
	}
	filtered, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: "role test", Roles: []string{"data"}, Sort: "name", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if filtered.Total != 1 || filtered.Companies[0].Slug != "globex-role-test" || filtered.Companies[0].OpenRoles != 1 {
		t.Fatalf("role-filtered directory = %+v", filtered)
	}
	if paged, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: "role test", Sort: "open", Limit: 10, Offset: 10}); err != nil ||
		paged.Total != 2 || len(paged.Companies) != 0 {
		t.Fatalf("past-the-end page = %+v %v", paged, err)
	}
	exec(`insert into linear_job.jobtrace_jobs
  (company_id, external_id, title, role_category, posted_at, first_seen_at)
values ($1::uuid, 'old-post-new-import', 'Backend Engineer', 'backend', now() - interval '30 days', now() - interval '1 day')`, acme)
	withOldPost, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: "acme-role-test", Sort: "open", Limit: 10})
	if err != nil || withOldPost.Total != 1 || len(withOldPost.Companies) != 1 ||
		withOldPost.Companies[0].OpenRoles != 3 || withOldPost.Companies[0].NewRoles7d != 1 {
		t.Fatalf("old posting directory = %+v, err = %v", withOldPost, err)
	}

	exec(`insert into linear_job.jobtrace_jobs
  (company_id, external_id, title, status, role_category, skills, first_seen_at)
values
  ($1::uuid, 'gone-skill-1', 'Former Engineer', 'gone', 'backend', '{stale-only-skill-role-test}', now() - interval '1 day'),
  ($1::uuid, 'gone-skill-2', 'Former Engineer', 'gone', 'backend', '{stale-only-skill-role-test}', now() - interval '1 day'),
  ($1::uuid, 'gone-skill-3', 'Former Engineer', 'gone', 'backend', '{stale-only-skill-role-test}', now() - interval '1 day')`, acme)
	pulse, err := repo.MarketPulse(ctx, 7, "")
	if err != nil {
		t.Fatal(err)
	}
	if pulse.OpenRoles.ByRole["backend"] < 1 || pulse.NewRoles.ByRole["data"] < 1 || pulse.OpenRoles.ByRole["other"] != 0 {
		t.Fatalf("pulse tallies = %+v / %+v", pulse.OpenRoles, pulse.NewRoles)
	}
	if !slices.ContainsFunc(pulse.TopHiring, func(c PulseCompany) bool { return c.Slug == "acme-role-test" && c.NewRoles == 1 }) {
		t.Fatalf("top hiring = %+v", pulse.TopHiring)
	}
	if slices.ContainsFunc(pulse.TrendingSkills, func(s PulseSkill) bool { return s.Skill == "stale-only-skill-role-test" }) {
		t.Fatalf("gone jobs appeared in trending skills: %+v", pulse.TrendingSkills)
	}

	// Spellings of one skill are one trending skill, labelled the way most
	// postings write it; a posting listing it twice counts once.
	exec(`insert into linear_job.jobtrace_jobs
  (company_id, external_id, title, role_category, skills, first_seen_at)
values
  ($1::uuid, 'case-skill-1', 'Backend Engineer', 'backend', '{Case-Skill-Role-Test}', now() - interval '1 day'),
  ($1::uuid, 'case-skill-2', 'Backend Engineer', 'backend', '{Case-Skill-Role-Test}', now() - interval '1 day'),
  ($1::uuid, 'case-skill-3', 'Backend Engineer', 'backend', '{case-skill-role-test}', now() - interval '1 day'),
  ($1::uuid, 'case-skill-4', 'Backend Engineer', 'backend', '{Case-Skill-Role-Test,Case-Skill-Role-Test}', now() - interval '1 day'),
  ($1::uuid, 'case-skill-5', 'Backend Engineer', 'backend', '{" case-skill-role-test ",Case-Skill-Role-Test}', now() - interval '1 day')`, acme)
	pulse, err = repo.MarketPulse(ctx, 7, "")
	if err != nil {
		t.Fatal(err)
	}
	var caseSkills []PulseSkill
	for _, skill := range pulse.TrendingSkills {
		if strings.EqualFold(strings.TrimSpace(skill.Skill), "case-skill-role-test") {
			caseSkills = append(caseSkills, skill)
		}
	}
	if len(caseSkills) != 1 || caseSkills[0].Count != 5 || caseSkills[0].Skill != "Case-Skill-Role-Test" {
		t.Fatalf("case variants of one skill = %+v, want one Case-Skill-Role-Test counted 5 times", caseSkills)
	}

	if _, err := repo.SalaryInsights(ctx, SalaryInsightsFilter{Currency: "USD", WindowDays: 180, Role: "backend"}); err != nil {
		t.Fatalf("salary insights by role: %v", err)
	}
}

// TestCompanyDirectoryGroupsBoardsByEmployer: a curated ATS board and the feed
// row Simplify created for the same employer share a canonical company, so the
// directory and "Who is hiring" show one card with both boards' roles, and
// search's company filter on either slug finds them all.
func TestCompanyDirectoryGroupsBoardsByEmployer(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)

	const (
		employer = "d2000000-0000-4000-8000-0000000000e1"
		curated  = "d2000000-0000-4000-8000-0000000000a1"
		feed     = "d2000000-0000-4000-8000-0000000000b2"
		member   = "d2000000-0000-4000-8000-0000000000c3"
	)
	cleanup := func() {
		for _, company := range []string{curated, feed} {
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
		}
		_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.companies where id = $1::uuid`, employer)
		_, _ = db.Pool().Exec(context.Background(), `delete from public.profiles where id = $1::uuid`, member)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into linear_job.companies (id, slug, name) values ($1::uuid, 'dedupe-employer-test', 'Dedupe Employer Test')`, employer)
	// The feed row holds most of the roles; the curated board still names the card.
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, canonical_company_id, logo_url, auto_created) values
  ($1::uuid, 'Dedupe Employer Test', 'dedupe-employer-test', 'greenhouse', 'dedupe-employer-test', $3::uuid, '', false),
  ($2::uuid, 'Dedupe Talent', 'simplify_newgrad-dedupe-employer-test', 'simplify_newgrad', 'dedupe-employer-test', $3::uuid, 'https://logo.example/d.png', true)`,
		curated, feed, employer)
	exec(`insert into linear_job.jobtrace_jobs (company_id, external_id, title, remote, role_category, first_seen_at) values
  ($1::uuid, 'a', 'Backend Engineer', true, 'backend', now() - interval '1 day'),
  ($2::uuid, 'b', 'Platform Engineer', false, 'devops', now() - interval '2 days'),
  ($2::uuid, 'c', 'New Grad Software Engineer', false, 'software', now() - interval '1 day')`, curated, feed)
	// A member's private extension clip on the curated board is theirs alone:
	// it never counts toward the card, the profile or the market.
	exec(`insert into public.profiles (id) values ($1::uuid)`, member)
	exec(`insert into linear_job.jobtrace_jobs (company_id, external_id, title, role_category, owner_profile_id, first_seen_at)
values ($1::uuid, 'private-clip', 'Clipped Backend Engineer', 'backend', $2::uuid, now() - interval '1 day')`, curated, member)

	directory, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: "dedupe employer", Sort: "open", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if directory.Total != 1 || len(directory.Companies) != 1 {
		t.Fatalf("directory = %+v, want one employer card", directory)
	}
	card := directory.Companies[0]
	if card.Name != "Dedupe Employer Test" || card.Slug != "dedupe-employer-test" || card.OpenRoles != 3 || card.NewRoles7d != 3 ||
		card.LogoURL != "https://logo.example/d.png" || len(card.TopRoles) != 3 {
		t.Fatalf("employer card = %+v", card)
	}
	// The card names every board it stands for, its own first, so a watch made
	// from a role on the feed board matches it.
	if !slices.Equal(card.BoardIDs, []string{curated, feed}) {
		t.Fatalf("card boards = %v, want [%s %s]", card.BoardIDs, curated, feed)
	}
	profile, err := repo.GetCompanyProfile(ctx, curated)
	if err != nil || profile == nil || profile.ActiveJobCount != card.OpenRoles {
		t.Fatalf("profile = %+v err = %v, want the card's %d open roles", profile, err, card.OpenRoles)
	}
	for _, alias := range []string{"Dedupe Talent", "simplify_newgrad-dedupe-employer-test"} {
		byAlias, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: alias, Sort: "open", Limit: 10})
		if err != nil || byAlias.Total != 1 || len(byAlias.Companies) != 1 || byAlias.Companies[0].ID != curated {
			t.Fatalf("alias %q directory = %+v, err = %v", alias, byAlias, err)
		}
	}
	// Starred or watched companies load in one request by any board's slug or id.
	for _, key := range []string{"dedupe-employer-test", feed, "simplify_newgrad-dedupe-employer-test"} {
		byKey, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Keys: []string{key, "no-such-board-test"}, Sort: "open", Limit: 10})
		if err != nil || byKey.Total != 1 || len(byKey.Companies) != 1 || byKey.Companies[0].ID != curated {
			t.Fatalf("key %q directory = %+v, err = %v", key, byKey, err)
		}
	}
	if none, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Keys: []string{"no-such-board-test"}, Sort: "open", Limit: 10}); err != nil || none.Total != 0 {
		t.Fatalf("unknown key directory = %+v, err = %v", none, err)
	}
	for _, literal := range []string{"Dedupe%Talent", "Dedupe_Talent"} {
		byLiteral, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: literal, Sort: "open", Limit: 10})
		if err != nil || byLiteral.Total != 0 || len(byLiteral.Companies) != 0 {
			t.Fatalf("literal %q directory = %+v, err = %v", literal, byLiteral, err)
		}
	}

	for _, slug := range []string{"dedupe-employer-test", "simplify_newgrad-dedupe-employer-test"} {
		page, err := repo.ListJobs(ctx, JobFilter{Company: slug, Sort: "fresh", Limit: 10})
		if err != nil {
			t.Fatal(err)
		}
		if page.Total != 3 || len(page.Jobs) != 3 {
			t.Fatalf("company %q search = total %d, want all 3 of the employer's roles", slug, page.Total)
		}
	}

	pulse, err := repo.MarketPulse(ctx, 7, "")
	if err != nil {
		t.Fatal(err)
	}
	hits := 0
	for _, c := range pulse.TopHiring {
		if c.Name == "Dedupe Employer Test" {
			hits++
			if c.NewRoles != 3 || c.OpenRoles != 3 {
				t.Fatalf("top hiring row = %+v", c)
			}
		}
	}
	if hits > 1 {
		t.Fatalf("employer listed %d times in top hiring", hits)
	}
	for _, c := range pulse.TopHiring {
		if c.Name == "Dedupe Employer Test" && c.Slug != "dedupe-employer-test" {
			t.Fatalf("top hiring named by %q, want the curated board", c.Slug)
		}
	}
}

func TestCompanyDirectoryPagesEqualRankEmployersWithoutRepeating(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	const (
		firstID  = "d3000000-0000-4000-8000-0000000000a1"
		secondID = "d3000000-0000-4000-8000-0000000000b2"
	)
	cleanup := func() {
		for _, id := range []string{firstID, secondID} {
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, id)
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, id)
		}
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values
  ($1::uuid, 'Tie Directory Test', 'tie-directory-a', 'greenhouse', 'tie-directory-a'),
  ($2::uuid, 'Tie Directory Test', 'tie-directory-b', 'greenhouse', 'tie-directory-b')`, firstID, secondID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_jobs (company_id, external_id, title, role_category, first_seen_at) values
  ($1::uuid, 'tie-a', 'Backend Engineer', 'backend', now()),
  ($2::uuid, 'tie-b', 'Backend Engineer', 'backend', now())`, firstID, secondID); err != nil {
		t.Fatal(err)
	}
	for _, sort := range []string{"open", "new", "name"} {
		first, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: "Tie Directory Test", Sort: sort, Limit: 1})
		if err != nil {
			t.Fatal(err)
		}
		second, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: "Tie Directory Test", Sort: sort, Limit: 1, Offset: 1})
		if err != nil {
			t.Fatal(err)
		}
		if first.Total != 2 || second.Total != 2 || len(first.Companies) != 1 || len(second.Companies) != 1 ||
			first.Companies[0].ID != firstID || second.Companies[0].ID != secondID {
			t.Fatalf("sort %q pages = %+v / %+v", sort, first, second)
		}
	}
}

// TestCompanyDirectoryKeepsMislinkedFeedBoardsApart: a feed row the resolver
// filed under an unrelated canonical company (Simplify's "Charles Schwab"
// under "Peraton") is its own employer card, not folded into that company;
// the same mislinked name from two feeds is still one card.
func TestCompanyDirectoryKeepsMislinkedFeedBoardsApart(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	const (
		employer   = "d4000000-0000-4000-8000-0000000000e1"
		own        = "d4000000-0000-4000-8000-0000000000a1"
		mislinked  = "d4000000-0000-4000-8000-0000000000b2"
		mislinked2 = "d4000000-0000-4000-8000-0000000000c3"
	)
	cleanup := func() {
		for _, company := range []string{own, mislinked, mislinked2} {
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
			_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
		}
		_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.companies where id = $1::uuid`, employer)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into linear_job.companies (id, slug, name, normalized_name) values ($1::uuid, 'mislink-owner-test', 'Mislink Owner Test', 'mislinkownertest')`, employer)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, canonical_company_id, auto_created) values
  ($1::uuid, 'Mislink Owner Test', 'simplify_newgrad-mislink-owner-test', 'simplify_newgrad', '', $4::uuid, true),
  ($2::uuid, 'Mislink Stranger Test', 'simplify_newgrad-mislink-stranger-test', 'simplify_newgrad', '', $4::uuid, true),
  ($3::uuid, 'Mislink Stranger Test', 'simplify_internships-mislink-stranger-test', 'simplify_internships', '', $4::uuid, true)`,
		own, mislinked, mislinked2, employer)
	exec(`insert into linear_job.jobtrace_jobs (company_id, external_id, title, role_category, first_seen_at) values
  ($1::uuid, 'a', 'Backend Engineer', 'backend', now()),
  ($2::uuid, 'b', 'Data Engineer', 'data', now()),
  ($3::uuid, 'c', 'Data Intern', 'data', now())`, own, mislinked, mislinked2)

	directory, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: "mislink", Sort: "name", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if directory.Total != 2 || len(directory.Companies) != 2 {
		t.Fatalf("directory = %+v, want the owner and the stranger as two cards", directory)
	}
	if owner := directory.Companies[0]; owner.Name != "Mislink Owner Test" || owner.OpenRoles != 1 {
		t.Fatalf("owner card = %+v", owner)
	}
	if stranger := directory.Companies[1]; stranger.Name != "Mislink Stranger Test" || stranger.OpenRoles != 2 {
		t.Fatalf("stranger card = %+v, want both feeds' roles on one card", stranger)
	}
}

// TestGlobalTrendsCountsEachSkillOncePerRole covers Market's rising skills:
// a skill listed twice on one posting counts once, its spelling comes from the
// postings, posted dates win over first-seen, and a skill with nothing in the
// window before reports no invented growth.
func TestGlobalTrendsCountsEachSkillOncePerRole(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	const board = "d3000000-0000-4000-8000-0000000000a1"
	cleanup := func() {
		_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, board)
		_, _ = db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, board)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'Trends Skill Test', 'trends-skill-test', 'greenhouse', 'trends-skill-test')`, board); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_jobs
  (company_id, external_id, title, role_category, skills, location, first_seen_at, posted_at, work_mode)
values
  ($1::uuid, 'a', 'Engineer A', 'software', '{Zyxtrendskill,zyxtrendskill}', 'Tallinn, Estonia', now() - interval '1 day', null, 'remote'),
  ($1::uuid, 'b', 'Engineer B', 'software', '{Zyxtrendskill}', 'Tallinn, Estonia', now() - interval '1 day', null, ''),
  ($1::uuid, 'c', 'Engineer C', 'software', '{Zyxtrendskill}', 'Tallinn, Estonia', now() - interval '1 day', now() - interval '10 days', '')`, board); err != nil {
		t.Fatal(err)
	}
	// The country comes from the location (Estonia), which no other fixture uses.
	trends, err := repo.QueryGlobalTrends(ctx, 7, "Estonia")
	if err != nil {
		t.Fatal(err)
	}
	if trends.TotalRecentJobs != 2 || trends.TotalPriorJobs != 1 || trends.RemoteSharePct != 50 {
		t.Fatalf("trends totals = %+v", trends)
	}
	if len(trends.RisingSkills) != 1 {
		t.Fatalf("rising skills = %+v", trends.RisingSkills)
	}
	skill := trends.RisingSkills[0]
	if skill.Skill != "Zyxtrendskill" || skill.RecentCount != 2 || skill.PriorCount != 1 || skill.GrowthPct != 100 {
		t.Fatalf("rising skill = %+v", skill)
	}
}

// TestCompanyWatchesCountOnlyPublicRoles: a watched board's open-role count
// leaves out members' private clips, like every other public count.
func TestCompanyWatchesCountOnlyPublicRoles(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	const (
		watcher = "d3000000-0000-4000-8000-0000000000a1"
		clipper = "d3000000-0000-4000-8000-0000000000a2"
		board   = "d3000000-0000-4000-8000-0000000000b1"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_company_watches where profile_id = $1::uuid`, watcher)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, board)
		_, _ = db.Pool().Exec(bg, `delete from public.profiles where id = any($1::uuid[])`, []string{watcher, clipper})
	}
	cleanup()
	t.Cleanup(cleanup)
	for _, statement := range []string{
		`insert into public.profiles (id) values ('` + watcher + `'), ('` + clipper + `')`,
		`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled)
values ('` + board + `', 'Watch Count Co', 'watch-count-co', 'manual', 'watch-count-co', false)`,
		`insert into linear_job.jobtrace_jobs (company_id, external_id, title, role_category, owner_profile_id)
values
  ('` + board + `', 'public-1', 'Backend Engineer', 'backend', null),
  ('` + board + `', 'public-2', 'Data Engineer', 'data', null),
  ('` + board + `', 'clip-1', 'Backend Engineer', 'backend', '` + clipper + `')`,
	} {
		if _, err := db.Pool().Exec(ctx, statement); err != nil {
			t.Fatal(err)
		}
	}
	repo := NewRepository(db)
	if _, err := repo.UpsertCompanyWatch(ctx, watcher, board, nil, false, ""); err != nil {
		t.Fatal(err)
	}
	watches, err := repo.ListCompanyWatches(ctx, watcher)
	if err != nil {
		t.Fatal(err)
	}
	if len(watches) != 1 || watches[0].ActiveJobs != 2 {
		t.Fatalf("watches = %+v, want one watch counting the 2 public roles", watches)
	}
	// An unlinked board is its own employer.
	if watches[0].EmployerID != board {
		t.Fatalf("employerId = %q, want the board itself", watches[0].EmployerID)
	}
}

// TestHiddenEmployerCoversItsBoards: one employer grouping (migration 444)
// serves the directory card, and hiding the card's company from Find jobs
// leaves out every board of that employer, list and count alike. A feed row
// the resolver mislinked to the same company stays its own employer.
func TestHiddenEmployerCoversItsBoards(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	const (
		canonical = "d4000000-0000-4000-8000-0000000000c1"
		curated   = "d4000000-0000-4000-8000-0000000000b1"
		feed      = "d4000000-0000-4000-8000-0000000000b2"
		mislinked = "d4000000-0000-4000-8000-0000000000b3"
		unrelated = "d4000000-0000-4000-8000-0000000000b4"
	)
	boards := []string{curated, feed, mislinked, unrelated}
	cleanup := func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id = any($1::uuid[])`, boards)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.companies where id = $1::uuid`, canonical)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into linear_job.companies (id, slug, name) values ($1::uuid, 'hidingco-employer-test', 'Hidingco')`, canonical)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, auto_created, canonical_company_id) values
  ($1::uuid, 'Hidingco', 'hidingco-curated-test', 'greenhouse', 'hidingco-curated-test', false, $5::uuid),
  ($2::uuid, 'Hidingco Inc.', 'hidingco-feed-test', 'simplify_newgrad', 'hidingco-employer-test', true, $5::uuid),
  ($3::uuid, 'Peraton Feed Row', 'hidingco-mislinked-test', 'simplify_newgrad', '', true, $5::uuid),
  ($4::uuid, 'Unrelatedco', 'unrelatedco-hide-test', 'greenhouse', 'unrelatedco-hide-test', false, null)`,
		curated, feed, mislinked, unrelated, canonical)
	for i, board := range []string{curated, curated, feed, feed, mislinked, unrelated} {
		exec(`insert into linear_job.jobtrace_jobs (company_id, external_id, title, role_category, posted_at)
values ($1::uuid, $2, 'Zqhidetoken Backend Engineer', 'backend', now())`, board, "hide-test-"+string(rune('a'+i)))
	}

	var curatedEmployer, feedEmployer, mislinkedEmployer, unrelatedEmployer string
	if err := db.Pool().QueryRow(ctx, `select
  linear_job.jobtrace_board_employer($1::uuid)::text, linear_job.jobtrace_board_employer($2::uuid)::text,
  linear_job.jobtrace_board_employer($3::uuid)::text, linear_job.jobtrace_board_employer($4::uuid)::text`,
		curated, feed, mislinked, unrelated).Scan(&curatedEmployer, &feedEmployer, &mislinkedEmployer, &unrelatedEmployer); err != nil {
		t.Fatal(err)
	}
	if curatedEmployer != canonical || feedEmployer != canonical || mislinkedEmployer != mislinked || unrelatedEmployer != unrelated {
		t.Fatalf("employers = curated %s feed %s mislinked %s unrelated %s", curatedEmployer, feedEmployer, mislinkedEmployer, unrelatedEmployer)
	}

	repo := NewRepository(db)
	dir, err := repo.CompanyDirectory(ctx, CompanyDirectoryFilter{Q: "hidingco", Sort: "open", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	var card *DirectoryCompany
	for i := range dir.Companies {
		if slices.Contains(dir.Companies[i].BoardIDs, curated) {
			card = &dir.Companies[i]
		}
	}
	if card == nil || card.OpenRoles != 4 || !slices.Contains(card.BoardIDs, feed) || slices.Contains(card.BoardIDs, mislinked) {
		t.Fatalf("directory card = %+v, want curated + feed boards (4 roles), not the mislinked row", card)
	}

	list := func(excluded []string) JobsPage {
		t.Helper()
		page, err := repo.ListJobs(ctx, JobFilter{Status: "active", Q: "zqhidetoken", Limit: 50, ExcludedCompanies: excluded})
		if err != nil {
			t.Fatal(err)
		}
		return page
	}
	if all := list(nil); len(all.Jobs) != 6 || all.Total != 6 {
		t.Fatalf("unfiltered = %d jobs (total %d), want 6", len(all.Jobs), all.Total)
	}
	// The card's name hides the employer's feed board too, and the feed
	// board's own name hides the curated one.
	for _, name := range []string{"hidingco", "hidingco inc."} {
		hidden := list([]string{name})
		if len(hidden.Jobs) != 2 || hidden.Total != 2 || hidden.RoleCounts["backend"] != 2 {
			t.Fatalf("hiding %q left %d jobs (total %d, backend %d), want only the mislinked and unrelated rows",
				name, len(hidden.Jobs), hidden.Total, hidden.RoleCounts["backend"])
		}
		for _, job := range hidden.Jobs {
			if job.CompanyID == curated || job.CompanyID == feed {
				t.Fatalf("hiding %q kept a role on board %s", name, job.CompanyID)
			}
		}
	}
}
