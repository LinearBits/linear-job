package jobs

import (
	"context"
	"slices"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/google/uuid"
)

type boardFixture struct {
	db      *database.DB
	repo    *Repository
	ctx     context.Context
	owner   string
	company string
	resume  string
}

func newBoardFixture(t *testing.T) boardFixture {
	t.Helper()
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	f := boardFixture{db: db, repo: NewRepository(db), ctx: context.Background(),
		owner: uuid.NewString(), company: uuid.NewString(), resume: uuid.NewString()}
	f.exec(t, `insert into public.profiles(id) values ($1)`, f.owner)
	f.exec(t, `insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token) values ($1::uuid,'Board ranking '||$1::text,$1::text,'manual','')`, f.company)
	f.exec(t, `insert into linear_job.resumes(id,owner_profile_id,title) values ($1,$2,'Board ranking')`, f.resume, f.owner)
	t.Cleanup(func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_mutes where profile_id=$1`, f.owner)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.resumes where id=$1`, f.resume)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_jobs where company_id=$1`, f.company)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id=$1`, f.company)
		_, _ = db.Pool().Exec(bg, `delete from public.profiles where id=$1`, f.owner)
	})
	return f
}

func (f boardFixture) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := f.db.Pool().Exec(f.ctx, query, args...); err != nil {
		t.Fatalf("%v\n%s", err, query)
	}
}

type boardJob struct {
	title, country, details, description, currency string
	sponsorship                                    *bool
	salary                                         *int
	seenDays                                       int
	canonical                                      bool
	status                                         string
	// restrictions are ingest's work_restrictions codes.
	restrictions []string
	linkOut      bool
}

func (f boardFixture) insertJob(t *testing.T, j boardJob) string {
	t.Helper()
	id := uuid.NewString()
	if j.status == "" {
		j.status = "active"
	}
	if j.restrictions == nil {
		j.restrictions = []string{}
	}
	// The search-fields trigger derives country from location.
	location := map[string]string{"Canada": "Toronto, Canada", "United States": "Austin, TX, United States"}[j.country]
	f.exec(t, `insert into linear_job.jobtrace_jobs
(id,company_id,external_id,title,location,sponsorship,sponsorship_details,description,salary_max,salary_currency,first_seen_at,last_seen_at,is_canonical,status,work_restrictions,link_out)
values ($1::uuid,$2::uuid,$1::text,$3,$4,$5,$6,$7,$8,$9,now() - make_interval(days => $10::int),now() - make_interval(days => $10::int),$11,$12,$13::text[],$14)`,
		id, f.company, j.title, location, j.sponsorship, j.details, j.description, j.salary, j.currency, j.seenDays, j.canonical, j.status, j.restrictions, j.linkOut)
	return id
}

func (f boardFixture) list(t *testing.T, filter JobFilter) JobsPage {
	t.Helper()
	filter.Company = f.company
	if filter.Limit == 0 {
		filter.Limit = 50
	}
	page, err := f.repo.ListJobs(f.ctx, filter)
	if err != nil {
		t.Fatal(err)
	}
	return page
}

func pageIDs(page JobsPage) []string {
	ids := make([]string, len(page.Jobs))
	for i, job := range page.Jobs {
		ids[i] = job.ID
	}
	return ids
}

func boardPtr[T any](v T) *T { return &v }

func TestMatchCandidatesNewestCanonicalFirstIntegration(t *testing.T) {
	f := newBoardFixture(t)
	old := f.insertJob(t, boardJob{title: "Old Go engineer", seenDays: 20, canonical: true})
	fresh := f.insertJob(t, boardJob{title: "Fresh Go engineer", seenDays: 0, canonical: true})
	middle := f.insertJob(t, boardJob{title: "Middle Go engineer", seenDays: 5, canonical: true})
	duplicate := f.insertJob(t, boardJob{title: "Duplicate Go engineer", seenDays: 0, canonical: false})
	order := func(unscoredFor string) []string {
		t.Helper()
		jobs, err := f.repo.ListActiveJobsForMatch(f.ctx, f.owner, unscoredFor, 100000)
		if err != nil {
			t.Fatal(err)
		}
		var mine []string
		for _, j := range jobs {
			if slices.Contains([]string{old, fresh, middle, duplicate}, j.ID) {
				mine = append(mine, j.ID)
			}
		}
		return mine
	}
	if got := order(""); !slices.Equal(got, []string{fresh, middle, old}) {
		t.Fatalf("candidate order = %v, want fresh, middle, old (no duplicate)", got)
	}
	if err := f.repo.UpsertMatchScore(f.ctx, f.resume, fresh, MatchResult{Score: 50}); err != nil {
		t.Fatal(err)
	}
	if got := order(f.resume); !slices.Equal(got, []string{middle, old}) {
		t.Fatalf("unscored candidates = %v, want middle, old", got)
	}
	coverage, err := f.repo.MatchCoverage(f.ctx, f.resume, f.owner)
	if err != nil || coverage.Scored != 1 || coverage.Total < 3 {
		t.Fatalf("coverage = %+v, err = %v", coverage, err)
	}
}

func TestLexiconScoreNeverOverwritesBlendedIntegration(t *testing.T) {
	f := newBoardFixture(t)
	job := f.insertJob(t, boardJob{title: "Blend guard", canonical: true})
	other := f.insertJob(t, boardJob{title: "Blend guard batch", canonical: true})
	stored := func(id string) (int, int, string) {
		t.Helper()
		var score, vector int
		var version string
		if err := f.db.Pool().QueryRow(f.ctx, `select score, vector_score, scorer_version from linear_job.jobtrace_match_scores where resume_id=$1 and job_id=$2`,
			f.resume, id).Scan(&score, &vector, &version); err != nil {
			t.Fatal(err)
		}
		return score, vector, version
	}
	if err := f.repo.UpsertMatchScore(f.ctx, f.resume, job, MatchResult{Score: 40}); err != nil {
		t.Fatal(err)
	}
	if _, _, v := stored(job); v != scorerLexiconV1 {
		t.Fatalf("lexicon row version = %q", v)
	}
	if err := f.repo.UpsertMatchScore(f.ctx, f.resume, job, MatchResult{Score: 71, VectorScore: 90, ScorerVersion: scorerHybridV1}); err != nil {
		t.Fatal(err)
	}
	if err := f.repo.UpsertMatchScore(f.ctx, f.resume, job, MatchResult{Score: 30}); err != nil {
		t.Fatal(err)
	}
	if s, v, ver := stored(job); s != 71 || v != 90 || ver != scorerHybridV1 {
		t.Fatalf("after lexicon write: score %d vector %d version %q, want the blended row kept", s, v, ver)
	}
	if _, err := f.repo.UpsertMatchScores(f.ctx, f.resume, map[string]MatchResult{
		job: {Score: 20}, other: {Score: 60, VectorScore: 70},
	}); err != nil {
		t.Fatal(err)
	}
	if s, _, _ := stored(job); s != 71 {
		t.Fatalf("batch lexicon write replaced blended score: %d", s)
	}
	if _, v, ver := stored(other); v != 70 || ver != scorerHybridV1 {
		t.Fatalf("batch hybrid row = vector %d version %q", v, ver)
	}
	vectors, err := f.repo.MatchVectorScores(f.ctx, f.resume, []string{job, other})
	if err != nil || vectors[job] != 90 || vectors[other] != 70 {
		t.Fatalf("vectors = %v, err = %v", vectors, err)
	}
	page := f.list(t, JobFilter{ResumeID: f.resume, Sort: "match"})
	for _, j := range page.Jobs {
		if j.MatchScorerVersion != scorerHybridV1 {
			t.Fatalf("%s matchScorerVersion = %q", j.Title, j.MatchScorerVersion)
		}
	}
}

func TestEvergreenRankingBeforeLimit(t *testing.T) {
	f := newBoardFixture(t)
	confirmed := f.insertJob(t, boardJob{title: "Confirmed", seenDays: 60, canonical: true})
	stale := f.insertJob(t, boardJob{title: "Stale", seenDays: 35, canonical: true})
	expired := f.insertJob(t, boardJob{title: "Expired", seenDays: 91, canonical: true})
	future := f.insertJob(t, boardJob{title: "Future heartbeat", seenDays: 40, canonical: true})
	f.exec(t, `update linear_job.jobtrace_jobs set last_seen_at = now() where id in ($1, $2)`, confirmed, expired)
	f.exec(t, `update linear_job.jobtrace_jobs set last_seen_at = now() + interval '1 hour' where id = $1`, future)
	for id, score := range map[string]int{confirmed: 70, stale: 90, expired: 85, future: 80} {
		if err := f.repo.UpsertMatchScore(f.ctx, f.resume, id, MatchResult{Score: score}); err != nil {
			t.Fatal(err)
		}
	}
	filter := JobFilter{Sort: "match", ResumeID: f.resume, Limit: 1}
	if ids := pageIDs(f.list(t, filter)); !slices.Equal(ids, []string{confirmed}) {
		t.Errorf("board ranked %v first, want confirmed %s", ids, confirmed)
	}
	filter.ApplyableOnly = true
	page := f.list(t, filter)
	if page.Total != 1 || !slices.Equal(pageIDs(page), []string{confirmed}) {
		t.Errorf("applyable board = %v (total %d), want only %s", pageIDs(page), page.Total, confirmed)
	}
	matches, err := f.repo.ListTopMatchesForResume(f.ctx, f.resume, "", 0, 1)
	if err != nil || len(matches) != 1 || matches[0].Job.ID != confirmed {
		t.Fatalf("top match = %+v, %v, want confirmed %s", matches, err, confirmed)
	}
}

func TestBoardEligibilityFilterIntegration(t *testing.T) {
	f := newBoardFixture(t)
	yes, no := boardPtr(true), boardPtr(false)
	sponsors := f.insertJob(t, boardJob{title: "Sponsors", country: "United States", sponsorship: yes, canonical: true, salary: boardPtr(150000), currency: "USD"})
	unknown := f.insertJob(t, boardJob{title: "Unknown", country: "United States", canonical: true})
	noSponsorUS := f.insertJob(t, boardJob{title: "No sponsor US", country: "United States", sponsorship: no, details: "no_sponsorship", canonical: true})
	noSponsorCA := f.insertJob(t, boardJob{title: "No sponsor Canada", country: "Canada", sponsorship: no, details: "no_sponsorship", canonical: true})
	cleared := f.insertJob(t, boardJob{title: "Cleared", country: "United States", sponsorship: no, details: "clearance_or_citizenship",
		description: "Must pass a full-scope polygraph.", canonical: true, restrictions: []string{"clearance"}})
	stale := f.insertJob(t, boardJob{title: "Stale", country: "United States", sponsorship: yes, seenDays: 45, canonical: true})
	closed := f.insertJob(t, boardJob{title: "Closed", country: "United States", sponsorship: yes, canonical: true, status: "gone"})

	page := f.list(t, JobFilter{Sort: "company", boardFilterExtras: boardFilterExtras{SponsorshipOKCountries: []string{"Canada"}, ExcludeClearance: true}, Sponsorship: sponsorshipNotFalse})
	got := pageIDs(page)
	slices.Sort(got)
	want := []string{sponsors, unknown, noSponsorCA, stale, closed}
	slices.Sort(want)
	if !slices.Equal(got, want) || page.Total != int64(len(want)) {
		titles := make([]string, len(page.Jobs))
		for i, j := range page.Jobs {
			titles[i] = j.Title
		}
		t.Fatalf("eligible = %v (total %d), want %d rows", titles, page.Total, len(want))
	}
	if slices.Contains(got, noSponsorUS) || slices.Contains(got, cleared) {
		t.Fatal("ineligible role listed")
	}
	if page.Facets == nil || page.Facets.Counts == nil || page.Facets.Counts.PayTransparency["disclosed"] != 1 {
		t.Fatalf("pay transparency facet = %+v", page.Facets)
	}

	// Clearance comes from ingest's stored codes, not the text: "Active
	// Secret clearance" in a description ingest read as citizenship only is
	// not a clearance. Only a link-out posting (an excerpt) that ingest has
	// not written codes for yet counts as one unread; a full posting without
	// codes is not held back (a U.S.-citizens-only role, say, for a U.S.
	// citizen with no clearance).
	itar := f.insertJob(t, boardJob{title: "ITAR only", country: "United States", sponsorship: no, details: "clearance_or_citizenship",
		description: "ITAR controlled work. Active Secret clearance a plus.", canonical: true, restrictions: []string{"citizenship:us"}})
	noCodes := f.insertJob(t, boardJob{title: "No codes", country: "United States", sponsorship: no, details: "no_sponsorship_clearance", canonical: true})
	unreadExcerpt := f.insertJob(t, boardJob{title: "Unread excerpt", country: "United States", sponsorship: no, details: "no_sponsorship_clearance",
		canonical: true, linkOut: true})
	unverified := f.insertJob(t, boardJob{title: "Unverified", country: "United States", sponsorship: yes, canonical: true, status: "unverified"})
	page = f.list(t, JobFilter{Sort: "company", SkipAggregates: true, boardFilterExtras: boardFilterExtras{ExcludeClearance: true}})
	if ids := pageIDs(page); !slices.Contains(ids, itar) || !slices.Contains(ids, noCodes) || slices.Contains(ids, cleared) || slices.Contains(ids, unreadExcerpt) {
		t.Fatalf("excludeClearance kept ITAR=%v, kept full posting without codes=%v, hid cleared=%v, hid unread excerpt=%v",
			slices.Contains(ids, itar), slices.Contains(ids, noCodes), !slices.Contains(ids, cleared), !slices.Contains(ids, unreadExcerpt))
	}
	page = f.list(t, JobFilter{Sort: "company", SkipAggregates: true, boardFilterExtras: boardFilterExtras{ApplyableOnly: true}})
	if ids := pageIDs(page); slices.Contains(ids, unverified) || slices.Contains(ids, closed) || slices.Contains(ids, stale) {
		t.Fatalf("applyable-only listed a closed, unverified or stale role: %v", ids)
	}

	page = f.list(t, JobFilter{Sort: "company", SkipAggregates: true, boardFilterExtras: boardFilterExtras{ApplyableOnly: true, PayDisclosed: true}})
	if ids := pageIDs(page); !slices.Equal(ids, []string{sponsors}) {
		t.Fatalf("applyable + pay disclosed = %v", ids)
	}
	if page.Jobs[0].PayTransparency != payTransparencyDisclosed {
		t.Fatalf("payTransparency = %q", page.Jobs[0].PayTransparency)
	}
}

// "Only roles I'm eligible for" hides citizens-only roles of countries the
// vault says the candidate is neither a citizen nor a permanent resident of.
func TestBoardCitizenshipFilterIntegration(t *testing.T) {
	f := newBoardFixture(t)
	no := boardPtr(false)
	restricted := func(title, country, details string, codes ...string) string {
		return f.insertJob(t, boardJob{title: title, country: country, sponsorship: no, details: details, canonical: true, restrictions: codes})
	}
	unreadExcerpt := func(title, country string) string {
		return f.insertJob(t, boardJob{title: title, country: country, sponsorship: no, details: "clearance_or_citizenship", canonical: true, linkOut: true})
	}
	open := f.insertJob(t, boardJob{title: "Open", country: "United States", canonical: true})
	itar := restricted("ITAR", "United States", "clearance_or_citizenship", "citizenship:us")
	ukCitizens := restricted("UK citizens", "United States", "clearance_or_citizenship", "citizenship:uk")
	ownUS := restricted("Citizens, US", "United States", "clearance_or_citizenship", "citizenship:any")
	ownCA := restricted("Citizens, Canada", "Canada", "clearance_or_citizenship", "citizenship:any")
	canadians := restricted("Canadians", "United States", "clearance_or_citizenship", "citizenship:ca")
	clearanceOnly := restricted("Clearance only", "United States", "no_sponsorship_clearance", "clearance")
	// Link-out excerpts ingest has not written codes for count as citizenship
	// of their own country; a full posting without codes does not.
	unreadUS := unreadExcerpt("Unread excerpt US", "United States")
	unreadCA := unreadExcerpt("Unread excerpt Canada", "Canada")
	noCodesUS := restricted("No codes US", "United States", "clearance_or_citizenship")

	listWith := func(vault *ApplicantProfile) []string {
		t.Helper()
		var jf JobFilter
		jf.Sort = "company"
		v := eligibilityFromVault(vault)
		applyEligibility(&jf, eligibilityChoice{explicitSponsorship: true}, vaultEligibility{
			ExcludeCitizenship: v.ExcludeCitizenship, CitizenshipBarred: v.CitizenshipBarred, CitizenOf: v.CitizenOf,
		})
		page := f.list(t, jf)
		if int(page.Total) != len(page.Jobs) {
			t.Fatalf("total %d, rows %d", page.Total, len(page.Jobs))
		}
		ids := pageIDs(page)
		slices.Sort(ids)
		return ids
	}
	sorted := func(ids ...string) []string { slices.Sort(ids); return ids }

	// A Canadian needing sponsorship elsewhere.
	got := listWith(&ApplicantProfile{NeedsSponsorship: boardPtr(true), AuthorizedCountries: []string{"Canada"}})
	if want := sorted(open, ownCA, canadians, clearanceOnly, unreadCA, noCodesUS); !slices.Equal(got, want) {
		t.Fatalf("Canadian sees %v, want %v (hidden: itar %s, uk %s, ownUS %s, unreadUS %s)", got, want, itar, ukCitizens, ownUS, unreadUS)
	}
	// A U.S. national: only other countries' citizens-only roles go.
	got = listWith(&ApplicantProfile{Nationality: "United States", AuthorizedCountries: []string{"United States"}})
	if want := sorted(open, itar, ownUS, clearanceOnly, unreadUS, noCodesUS); !slices.Equal(got, want) {
		t.Fatalf("U.S. national sees %v, want %v", got, want)
	}
	// A vault that does not say where they may work hides nothing.
	got = listWith(&ApplicantProfile{Nationality: "India", NeedsSponsorship: boardPtr(false)})
	if len(got) != 10 {
		t.Fatalf("silent vault sees %d roles, want all 10", len(got))
	}
}

// Score rows written before scorer_version are not backfilled; reads label
// them from vector_score.
func TestLegacyScoreRowsLabelledFromVectorIntegration(t *testing.T) {
	f := newBoardFixture(t)
	blended := f.insertJob(t, boardJob{title: "Legacy blended", canonical: true})
	lexicon := f.insertJob(t, boardJob{title: "Legacy lexicon", canonical: true})
	current := f.insertJob(t, boardJob{title: "Current", canonical: true})
	for _, id := range []string{blended, lexicon} {
		f.exec(t, `insert into linear_job.jobtrace_match_scores (resume_id, job_id, score, vector_score, scorer_version)
values ($1::uuid, $2::uuid, 80, case when $2::uuid = $3::uuid then 60 else 0 end, '')`, f.resume, id, blended)
	}
	if err := f.repo.UpsertMatchScore(f.ctx, f.resume, current, MatchResult{Score: 70, ScorerVersion: scorerLexiconV1}); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{blended: scorerHybridV1, lexicon: scorerLexiconV1, current: scorerLexiconV1}
	page := f.list(t, JobFilter{Sort: "match", ResumeID: f.resume, SkipAggregates: true})
	for _, job := range page.Jobs {
		if job.MatchScorerVersion != want[job.ID] {
			t.Errorf("board %s: scorer %q, want %q", job.Title, job.MatchScorerVersion, want[job.ID])
		}
	}
	top, err := f.repo.ListTopMatchesForResume(f.ctx, f.resume, "", 0, 50)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range top {
		if w, ok := want[m.Job.ID]; ok && m.Match.ScorerVersion != w {
			t.Errorf("top matches %s: scorer %q, want %q", m.Job.Title, m.Match.ScorerVersion, w)
		}
	}
}

func TestBoardKeysetPagingMatchesOffsetOrderIntegration(t *testing.T) {
	f := newBoardFixture(t)
	for i, title := range []string{"Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"} {
		salary := 100000 + (i%3)*10000
		id := f.insertJob(t, boardJob{title: title + " engineer", seenDays: i % 4, canonical: true, salary: &salary, currency: "USD"})
		if i != 6 {
			if err := f.repo.UpsertMatchScore(f.ctx, f.resume, id, MatchResult{Score: 50 + (i%2)*10}); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, sort := range []string{"fresh", "posted", "salary", "match", "company", "ghost", "distance", "relevance", "first_seen_desc"} {
		t.Run(sort, func(t *testing.T) {
			base := JobFilter{Sort: sort, ResumeID: f.resume, SkipAggregates: true}
			want := pageIDs(f.list(t, base))
			if len(want) != 7 {
				t.Fatalf("full list = %d rows", len(want))
			}
			var got []string
			filter := base
			filter.Limit = 2
			filter.Company = f.company
			for range 10 {
				page := f.list(t, filter)
				got = append(got, pageIDs(page)...)
				if page.NextCursor == "" {
					break
				}
				key, err := decodeBoardCursor(filter, page.NextCursor)
				if err != nil {
					t.Fatal(err)
				}
				filter.AfterKey = key
			}
			if !slices.Equal(got, want) {
				t.Fatalf("keyset pages = %v, offset list = %v", got, want)
			}
		})
	}
}

func TestMatchSortIsByScoreWithDismissPenaltyIntegration(t *testing.T) {
	f := newBoardFixture(t)
	otherCompany := uuid.NewString()
	f.exec(t, `insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token) values ($1::uuid,'Penalty other',$1::text,'manual','')`, otherCompany)
	t.Cleanup(func() {
		_, _ = f.db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_jobs where company_id=$1`, otherCompany)
		_, _ = f.db.Pool().Exec(context.Background(), `delete from linear_job.jobtrace_companies where id=$1`, otherCompany)
	})
	dismissed := f.insertJob(t, boardJob{title: "Dismissed role", canonical: true})
	sameCompany := f.insertJob(t, boardJob{title: "Same company role", canonical: true, seenDays: 20})
	otherID := uuid.NewString()
	f.exec(t, `insert into linear_job.jobtrace_jobs(id,company_id,external_id,title,first_seen_at) values ($1::uuid,$2::uuid,$1::text,'Other company role',now() - interval '1 day')`, otherID, otherCompany)
	unscored := f.insertJob(t, boardJob{title: "Unscored role", canonical: true})
	for id, score := range map[string]int{dismissed: 90, sameCompany: 80, otherID: 70} {
		if err := f.repo.UpsertMatchScore(f.ctx, f.resume, id, MatchResult{Score: score}); err != nil {
			t.Fatal(err)
		}
	}
	list := func(mutedBy string) []string {
		page, err := f.repo.ListJobs(f.ctx, JobFilter{Sort: "match", ResumeID: f.resume, MutedBy: mutedBy, SkipAggregates: true, Limit: 50})
		if err != nil {
			t.Fatal(err)
		}
		var mine []string
		for _, j := range page.Jobs {
			if slices.Contains([]string{dismissed, sameCompany, otherID, unscored}, j.ID) {
				mine = append(mine, j.ID)
			}
		}
		return mine
	}
	if got := list(f.owner); !slices.Equal(got, []string{dismissed, sameCompany, otherID, unscored}) {
		t.Fatalf("match order = %v, want by score with unscored last", got)
	}
	var muteID string
	if err := f.db.Pool().QueryRow(f.ctx, `insert into linear_job.jobtrace_mutes(profile_id,kind,target_id,reason) values ($1,'job',$2,'') returning id::text`,
		f.owner, dismissed).Scan(&muteID); err != nil {
		t.Fatal(err)
	}
	if err := f.repo.SetJobMuteReasonCode(f.ctx, muteID, f.owner, "company"); err != nil {
		t.Fatal(err)
	}
	if got := list(f.owner); !slices.Equal(got, []string{otherID, sameCompany, unscored}) {
		t.Fatalf("penalized order = %v, want other company ahead of the dismissed employer", got)
	}
}

func TestToUSDUsesFxRatesIntegration(t *testing.T) {
	f := newBoardFixture(t)
	t.Cleanup(func() {
		_, _ = f.db.Pool().Exec(context.Background(), `delete from linear_job.fx_rates where currency='XTS'`)
	})
	var eur, gbpByCountry *float64
	var unknown *float64
	if err := f.db.Pool().QueryRow(f.ctx, `select linear_job.to_usd(100,'eur',''), linear_job.to_usd(100,'','United Kingdom'), linear_job.to_usd(100,'XTS','')`).
		Scan(&eur, &gbpByCountry, &unknown); err != nil {
		t.Fatal(err)
	}
	if eur == nil || *eur < 50 || *eur > 200 || gbpByCountry == nil || *gbpByCountry < 50 || unknown != nil {
		t.Fatalf("to_usd: eur=%v gbp=%v unknown=%v", eur, gbpByCountry, unknown)
	}
	xts := f.insertJob(t, boardJob{title: "Test currency role", canonical: true, salary: boardPtr(50000), currency: "XTS"})
	filter := JobFilter{Sort: "salary", SalaryMin: 90000, SkipAggregates: true}
	if ids := pageIDs(f.list(t, filter)); slices.Contains(ids, xts) {
		t.Fatal("unknown currency passed a USD salary floor")
	}
	if err := f.repo.UpsertFxRate(f.ctx, "XTS", 2, "test"); err != nil {
		t.Fatal(err)
	}
	if ids := pageIDs(f.list(t, filter)); !slices.Equal(ids, []string{xts}) {
		t.Fatalf("after XTS=2 USD: %v", ids)
	}
	rates, err := f.repo.ListFxRates(f.ctx)
	if err != nil || !slices.ContainsFunc(rates, func(r FxRate) bool { return r.Currency == "XTS" && r.USDPerUnit == 2 }) {
		t.Fatalf("rates = %+v, err = %v", rates, err)
	}
}

func TestTitleSynonymSearchIntegration(t *testing.T) {
	f := newBoardFixture(t)
	swe := f.insertJob(t, boardJob{title: "Software Engineer", canonical: true})
	f.insertJob(t, boardJob{title: "Account Executive", canonical: true})
	page := f.list(t, JobFilter{Q: "SWE", Sort: "relevance", SkipAggregates: true})
	if ids := pageIDs(page); !slices.Equal(ids, []string{swe}) {
		t.Fatalf("SWE search = %v", ids)
	}
}
