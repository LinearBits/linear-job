package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func boolRef(v bool) *bool { return &v }

func TestApplySkipReason(t *testing.T) {
	remote := func(country, location string) JobSummary {
		return JobSummary{ID: "j", Title: "Backend Engineer", WorkMode: "remote", Remote: true, Country: country, Location: location}
	}
	onsite := JobSummary{ID: "j", Title: "Backend Engineer", WorkMode: "on_site", Country: "Canada", Location: "Toronto"}
	noSponsor := remote("United States", "Remote - US")
	noSponsor.Sponsorship = boolRef(false)
	noSponsor.SponsorshipDetails = "no_sponsorship"
	cleared := remote("United States", "Remote - US")
	cleared.Sponsorship, cleared.SponsorshipDetails = boolRef(false), "clearance_or_citizenship"
	clearanceTitle := remote("United States", "Remote - US")
	clearanceTitle.Title = "Engineer (Top Secret clearance)"

	cases := []struct {
		name           string
		job            JobSummary
		vault          *ApplicantProfile
		needsClearance bool
		want           string
	}{
		{"no vault", remote("Canada", "Remote - Canada"), nil, false, ""},
		{"empty vault", remote("Canada", "Remote - Canada"), &ApplicantProfile{}, false, ""},
		{"remote outside listed countries", remote("Canada", "Remote - Canada"), &ApplicantProfile{AuthorizedCountries: []string{"United States"}}, false, applySkipCountry},
		{"remote in a listed country by alias", remote("United States", "Remote - US"), &ApplicantProfile{AuthorizedCountries: []string{"USA"}}, false, ""},
		{"remote in a listed country by code", remote("Germany", "Remote - Berlin"), &ApplicantProfile{AuthorizedCountries: []string{"de"}}, false, ""},
		{"EU covers a member state", remote("Germany", "Remote - Berlin"), &ApplicantProfile{AuthorizedCountries: []string{"EU"}}, false, ""},
		{"EU does not cover the UK", remote("United Kingdom", "Remote - London"), &ApplicantProfile{AuthorizedCountries: []string{"EU"}}, false, applySkipCountry},
		{"remote anywhere stays allowed", remote("Canada", "Remote - Worldwide"), &ApplicantProfile{AuthorizedCountries: []string{"United States"}}, false, ""},
		{"unknown country stays allowed", remote("", "Remote"), &ApplicantProfile{AuthorizedCountries: []string{"United States"}}, false, ""},
		{"on-site roles are not the country rule's", onsite, &ApplicantProfile{AuthorizedCountries: []string{"United States"}}, false, ""},
		{"work authorized at home only", remote("Canada", "Remote - Canada"), &ApplicantProfile{WorkAuthorized: boolRef(true), Country: "United States"}, false, applySkipCountry},
		{"work authorized at home, role at home", remote("United States", "Remote - US"), &ApplicantProfile{WorkAuthorized: boolRef(true), Country: "US"}, false, ""},
		{"not work authorized lists nothing", remote("Canada", "Remote - Canada"), &ApplicantProfile{WorkAuthorized: boolRef(false), Country: "United States"}, false, ""},
		{"needs sponsorship, role offers none", noSponsor, &ApplicantProfile{NeedsSponsorship: boolRef(true)}, false, applySkipSponsorship},
		{"needs sponsorship elsewhere, authorized here", noSponsor, &ApplicantProfile{NeedsSponsorship: boolRef(true), AuthorizedCountries: []string{"United States"}}, false, ""},
		{"sponsorship unknown", remote("United States", "Remote - US"), &ApplicantProfile{NeedsSponsorship: boolRef(true)}, false, ""},
		{"no sponsorship needed", noSponsor, &ApplicantProfile{NeedsSponsorship: boolRef(false)}, false, ""},
		{"clearance required, candidate has none", cleared, &ApplicantProfile{SecurityClearance: "None"}, true, applySkipClearance},
		{"clearance in the title", clearanceTitle, &ApplicantProfile{SecurityClearance: "no"}, true, applySkipClearance},
		{"citizenship only, not clearance", cleared, &ApplicantProfile{SecurityClearance: "None"}, false, ""},
		{"candidate holds a clearance", cleared, &ApplicantProfile{SecurityClearance: "Top Secret"}, true, ""},
		{"clearance left blank", cleared, &ApplicantProfile{}, true, ""},
		{"country wins over sponsorship", func() JobSummary { j := noSponsor; j.Country, j.Location = "Canada", "Remote - Canada"; return j }(),
			&ApplicantProfile{AuthorizedCountries: []string{"United States"}, NeedsSponsorship: boolRef(true)}, false, applySkipCountry},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := applySkipReason(tc.job, tc.vault, postingNeeds{clearance: tc.needsClearance}); got != tc.want {
				t.Fatalf("applySkipReason = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestPostingRequiresClearance(t *testing.T) {
	job := JobSummary{Country: "United States"}
	if !postingRequirements(job, "Engineer", "An active Secret clearance is required.", storedRestrictions{}).clearance {
		t.Fatal("missed a required clearance")
	}
	needs := postingRequirements(job, "Engineer", "No security clearance required. U.S. citizenship required.", storedRestrictions{})
	if needs.clearance {
		t.Fatal("read citizenship or a waived clearance as a clearance")
	}
	if strings.Join(needs.citizenOf, ",") != "US" {
		t.Fatalf("citizenOf = %v, want US", needs.citizenOf)
	}
}

func TestApplySkipReasonCitizenship(t *testing.T) {
	onsite := func(country string) JobSummary {
		return JobSummary{ID: "j", Title: "Engineer", WorkMode: "on_site", Country: country, Location: country,
			Sponsorship: boolRef(false), SponsorshipDetails: "clearance_or_citizenship"}
	}
	canadaOnly := []string{"Canada"}
	cases := []struct {
		name, posting string
		job           JobSummary
		vault         *ApplicantProfile
		want          string
	}{
		{"ITAR, candidate works in Canada only", "This role is subject to ITAR; you must be a U.S. person.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, applySkipCitizenship},
		{"ITAR, candidate works in the US", "This role is subject to ITAR; you must be a U.S. person.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: []string{"USA"}}, ""},
		{"US citizen only, nationality is US", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly, Nationality: "United States"}, ""},
		{"US citizen only, candidate needs sponsorship", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{NeedsSponsorship: boolRef(true)}, applySkipCitizenship},
		{"US citizen only, vault states nothing", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{}, ""},
		{"US citizen only, nationality alone", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{Nationality: "India"}, ""},
		{"US citizen only, sponsorship not needed", "Must be a U.S. citizen.", onsite("United States"),
			&ApplicantProfile{NeedsSponsorship: boolRef(false)}, ""},
		{"sole UK nationals, candidate works in the EU", "Sole UK nationals only.", onsite("United Kingdom"),
			&ApplicantProfile{AuthorizedCountries: []string{"EU"}}, applySkipCitizenship},
		{"Australian citizens, candidate works in Australia", "Applicants must be Australian citizens.", onsite("Australia"),
			&ApplicantProfile{AuthorizedCountries: []string{"Australia"}}, ""},
		{"Canadian citizens, remote role in Canada", "Canadian citizenship is required.",
			func() JobSummary { j := onsite("Canada"); j.WorkMode, j.Remote = "remote", true; return j }(),
			&ApplicantProfile{AuthorizedCountries: []string{"United States", "Canada"}, Nationality: "Mexico"}, ""},
		{"US persons, role in Canada", "ITAR-controlled; U.S. persons only.", onsite("Canada"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, applySkipCitizenship},
		{"citizenship of the job's country", "Citizenship required.", onsite("Australia"),
			&ApplicantProfile{AuthorizedCountries: []string{"New Zealand"}}, applySkipCitizenship},
		{"citizenship of an unknown country", "Citizenship required.", onsite(""),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, ""},
		{"citizenship not required", "U.S. citizenship is not required.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, ""},
		{"citizenship in the title only", "Build satellites.",
			func() JobSummary {
				j := onsite("United States")
				j.Title, j.SponsorshipDetails = "Engineer (US Citizens Only)", ""
				return j
			}(),
			&ApplicantProfile{AuthorizedCountries: canadaOnly}, applySkipCitizenship},
		{"clearance wins over citizenship", "Active Secret clearance and U.S. citizenship required.", onsite("United States"),
			&ApplicantProfile{AuthorizedCountries: canadaOnly, SecurityClearance: "none"}, applySkipClearance},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			needs := postingRequirements(tc.job, tc.job.Title, tc.posting, storedRestrictions{})
			if got := applySkipReason(tc.job, tc.vault, needs); got != tc.want {
				t.Fatalf("applySkipReason = %q, want %q (needs %+v)", got, tc.want, needs)
			}
		})
	}
}

func TestLinkOutPostingsKeepStoredRestrictions(t *testing.T) {
	job := JobSummary{ID: "j", Title: "Engineer", WorkMode: "on_site", Country: "United States",
		Sponsorship: boolRef(false), SponsorshipDetails: "clearance_or_citizenship"}
	excerpt := "Join our avionics team building flight software."
	cases := []struct {
		name, text string
		stored     storedRestrictions
		clearance  bool
		citizenOf  string
	}{
		{"link-out, stored citizenship", excerpt, storedRestrictions{linkOut: true, codes: []string{"citizenship:us"}}, false, "US"},
		{"link-out, stored clearance only", excerpt, storedRestrictions{linkOut: true, codes: []string{"clearance"}}, true, ""},
		{"link-out, stored any is the job's country", excerpt, storedRestrictions{linkOut: true, codes: []string{"citizenship:any"}}, false, "US"},
		{"link-out, excerpt adds to stored", "Sole UK nationals only.", storedRestrictions{linkOut: true, codes: []string{"clearance", "citizenship:us"}}, true, "GB,US"},
		{"link-out, nothing stored yet", excerpt, storedRestrictions{linkOut: true}, true, "US"},
		{"link-out, stored never weakens the excerpt", "Active Secret clearance required.", storedRestrictions{linkOut: true, codes: []string{"citizenship:us"}}, true, "US"},
		{"full posting ignores stored codes", excerpt, storedRestrictions{codes: []string{"clearance", "citizenship:us"}}, false, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			needs := postingRequirements(job, job.Title, tc.text, tc.stored)
			if needs.clearance != tc.clearance || strings.Join(needs.citizenOf, ",") != tc.citizenOf {
				t.Fatalf("needs = %+v, want clearance %v citizenOf %q", needs, tc.clearance, tc.citizenOf)
			}
		})
	}
	unrestricted := job
	unrestricted.SponsorshipDetails = "no_sponsorship"
	if needs := postingRequirements(unrestricted, job.Title, excerpt, storedRestrictions{linkOut: true}); needs.clearance || len(needs.citizenOf) > 0 {
		t.Fatalf("an unrestricted link-out posting needs %+v", needs)
	}
	if needs := unreadPostingNeeds(job, storedRestrictions{codes: []string{"citizenship:ca"}}); needs.clearance || strings.Join(needs.citizenOf, ",") != "CA" {
		t.Fatalf("unread with stored codes = %+v", needs)
	}
	vault := &ApplicantProfile{AuthorizedCountries: []string{"Canada"}}
	needs := postingRequirements(job, job.Title, excerpt, storedRestrictions{linkOut: true, codes: []string{"citizenship:us"}})
	if got := applySkipReason(job, vault, needs); got != applySkipCitizenship {
		t.Fatalf("applySkipReason = %q, want %q", got, applySkipCitizenship)
	}
}

// restrictionCandidateStore adds stored work restrictions to the fixed page.
type restrictionCandidateStore struct {
	*eligibilityCandidateStore
	stored map[string]storedRestrictions
}

func (s *restrictionCandidateStore) JobWorkRestrictions(_ context.Context, ids []string) (map[string]storedRestrictions, error) {
	out := map[string]storedRestrictions{}
	for _, id := range ids {
		if r, ok := s.stored[id]; ok {
			out[id] = r
		}
	}
	return out, nil
}

func TestApplyCandidatesReadStoredRestrictionsForLinkOutJobs(t *testing.T) {
	job := func(id string) JobSummary {
		return JobSummary{ID: id, Title: "Software Engineer", Status: "active", WorkMode: "on_site", Country: "United States",
			Location: "Huntsville, AL", Sponsorship: boolRef(false), SponsorshipDetails: "clearance_or_citizenship"}
	}
	excerpt := "Build flight software for our avionics team."
	store := &restrictionCandidateStore{
		eligibilityCandidateStore: &eligibilityCandidateStore{
			applyCandidateStore: &applyCandidateStore{vault: &ApplicantProfile{AuthorizedCountries: []string{"United States"}, SecurityClearance: "none"}},
			jobs:                []JobSummary{job("citizen"), job("cleared"), job("full")},
			postings:            map[string]string{"citizen": excerpt, "cleared": excerpt, "full": excerpt},
		},
		stored: map[string]storedRestrictions{
			"citizen": {linkOut: true, codes: []string{"citizenship:us"}},
			"cleared": {linkOut: true, codes: []string{"clearance", "citizenship:us"}},
			"full":    {codes: []string{"clearance"}},
		},
	}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	got, skipped, err := h.listApplyCandidates(context.Background(), "", "owner", "", ApplyPreferences{Titles: []string{"Software Engineer"}}, map[string]bool{})
	if err != nil {
		t.Fatal(err)
	}
	var ids, skips []string
	for _, j := range got {
		ids = append(ids, j.ID)
	}
	for _, s := range skipped {
		skips = append(skips, s.Job.ID+":"+s.Reason)
	}
	if strings.Join(ids, ",") != "citizen,full" || strings.Join(skips, ",") != "cleared:"+applySkipClearance {
		t.Fatalf("candidates = %v, skipped = %v", ids, skips)
	}
}

func TestApplyCandidatesHoldBackCitizenOnlyJobs(t *testing.T) {
	job := func(id string) JobSummary {
		return JobSummary{ID: id, Title: "Software Engineer", Status: "active", WorkMode: "on_site", Country: "United States",
			Location: "Huntsville, AL", Sponsorship: boolRef(false), SponsorshipDetails: "clearance_or_citizenship"}
	}
	open := job("open")
	open.Sponsorship, open.SponsorshipDetails = nil, ""
	store := &eligibilityCandidateStore{
		applyCandidateStore: &applyCandidateStore{vault: &ApplicantProfile{AuthorizedCountries: []string{"Canada"}}},
		jobs:                []JobSummary{open, job("itar"), job("negated"), job("unread")},
		postings: map[string]string{
			"itar":    "Work on ITAR-controlled hardware. Applicants must be U.S. persons.",
			"negated": "U.S. citizenship is not required for this role.",
		},
	}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	got, skipped, err := h.listApplyCandidates(context.Background(), "", "owner", "", ApplyPreferences{Titles: []string{"Software Engineer"}}, map[string]bool{})
	if err != nil {
		t.Fatal(err)
	}
	var ids, skips []string
	for _, j := range got {
		ids = append(ids, j.ID)
	}
	for _, s := range skipped {
		skips = append(skips, s.Job.ID+":"+s.Reason)
	}
	if strings.Join(ids, ",") != "open,negated" {
		t.Fatalf("candidates = %v", ids)
	}
	if strings.Join(skips, ",") != "itar:"+applySkipCitizenship+",unread:"+applySkipCitizenship {
		t.Fatalf("skipped = %v", skips)
	}
}

// eligibilityCandidateStore lists a fixed page and serves postings by id.
type eligibilityCandidateStore struct {
	*applyCandidateStore
	jobs     []JobSummary
	postings map[string]string
}

func (s *eligibilityCandidateStore) ListJobs(context.Context, JobFilter) (JobsPage, error) {
	return JobsPage{Jobs: s.jobs, Total: int64(len(s.jobs))}, nil
}

func (s *eligibilityCandidateStore) ListJobsForMatch(_ context.Context, ids []string) ([]JobMatchData, error) {
	out := []JobMatchData{}
	for _, id := range ids {
		if desc, ok := s.postings[id]; ok {
			out = append(out, JobMatchData{ID: id, Title: "Engineer", Description: desc})
		}
	}
	return out, nil
}

func TestApplyCandidatesHoldBackIneligibleJobs(t *testing.T) {
	job := func(id, country string) JobSummary {
		return JobSummary{ID: id, Title: "Software Engineer", Status: "active", WorkMode: "remote", Remote: true, Country: country, Location: "Remote - " + country}
	}
	clearance := job("clearance", "United States")
	clearance.Sponsorship, clearance.SponsorshipDetails = boolRef(false), "clearance_or_citizenship"
	citizenOnly := job("citizen-only", "United States")
	citizenOnly.Sponsorship, citizenOnly.SponsorshipDetails = boolRef(false), "clearance_or_citizenship"
	unread := job("unread", "United States")
	unread.Sponsorship, unread.SponsorshipDetails = boolRef(false), "no_sponsorship_clearance"
	store := &eligibilityCandidateStore{
		applyCandidateStore: &applyCandidateStore{vault: &ApplicantProfile{AuthorizedCountries: []string{"United States"}, SecurityClearance: "none"}},
		jobs:                []JobSummary{job("ok", "United States"), job("abroad", "Canada"), clearance, citizenOnly, unread},
		postings: map[string]string{
			"clearance":    "Requires an active Secret clearance.",
			"citizen-only": "U.S. citizenship required. No security clearance required.",
		},
	}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	got, skipped, err := h.listApplyCandidates(context.Background(), "", "owner", "", ApplyPreferences{Titles: []string{"Software Engineer"}}, map[string]bool{})
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, j := range got {
		ids = append(ids, j.ID)
	}
	var skips []string
	for _, s := range skipped {
		skips = append(skips, s.Job.ID+":"+s.Reason)
	}
	if strings.Join(ids, ",") != "ok,citizen-only" {
		t.Fatalf("candidates = %v", ids)
	}
	if strings.Join(skips, ",") != "abroad:"+applySkipCountry+",clearance:"+applySkipClearance+",unread:"+applySkipClearance {
		t.Fatalf("skipped = %v", skips)
	}
}

func TestReviewDeckCardsCarrySkipReasonAndSortLast(t *testing.T) {
	candidates, reasons := withSkippedCandidates([]JobSummary{{ID: "ok"}}, []skippedApplyCandidate{{Job: JobSummary{ID: "abroad"}, Reason: applySkipCountry}})
	if len(candidates) != 2 || reasons["abroad"] != applySkipCountry || reasons["ok"] != "" {
		t.Fatalf("candidates=%v reasons=%v", candidates, reasons)
	}
	skipped := reviewDeckCard{ReviewCard: ReviewCard{Job: JobSummary{ID: "abroad"}, Rank: ReviewRank{Score: 99}}, SkipReason: applySkipCountry}
	eligible := reviewDeckCard{ReviewCard: ReviewCard{Job: JobSummary{ID: "ok"}, Rank: ReviewRank{Score: 1}}}
	if !reviewDeckOrder(eligible, skipped) || reviewDeckOrder(skipped, eligible) {
		t.Fatal("a skipped card must sort after every card AI Apply may take")
	}
	raw, err := json.Marshal([]reviewDeckCard{skipped, eligible})
	if err != nil {
		t.Fatal(err)
	}
	var out []map[string]json.RawMessage
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	if string(out[0]["skipReason"]) != `"`+applySkipCountry+`"` || out[0]["job"] == nil || out[0]["match"] == nil {
		t.Fatalf("skipped card JSON = %s", raw)
	}
	if _, ok := out[1]["skipReason"]; ok {
		t.Fatalf("eligible card JSON carries a skip reason: %s", raw)
	}
}

type reviewSkipStore struct {
	*commercialTestStore
	decisions []string
	queued    int
}

func (s *reviewSkipStore) ListJobsForMatch(_ context.Context, ids []string) ([]JobMatchData, error) {
	return []JobMatchData{{ID: ids[0], Title: "Engineer", CompanyName: "Acme"}}, nil
}

func (s *reviewSkipStore) RecordReviewDecision(_ context.Context, _, jobID, decision, _ string) error {
	s.decisions = append(s.decisions, jobID+":"+decision)
	return nil
}

func (s *reviewSkipStore) ReserveAIApplyRun(context.Context, AIApplyRunInput, int, int) (AIApplyRun, bool, error) {
	s.queued++
	return AIApplyRun{ID: "run", Status: aiRunQueued}, true, nil
}

func (s *reviewSkipStore) CreateAIApplyRun(context.Context, AIApplyRunInput) (AIApplyRun, bool, error) {
	s.queued++
	return AIApplyRun{ID: "run", Status: aiRunQueued}, true, nil
}

func TestReviewApprovalDoesNotQueueAnIneligibleJob(t *testing.T) {
	const jobID = "11111111-1111-4111-8111-111111111111"
	for _, tc := range []struct{ country, want string }{{"Canada", applySkipCountry}, {"United States", ""}} {
		store := &reviewSkipStore{commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{jobDetail: &JobDetail{JobSummary: JobSummary{ID: jobID, Title: "Engineer",
				WorkMode: "remote", Remote: true, Country: tc.country, Location: "Remote - " + tc.country, Status: "active"}}},
			aiSettings:       AIApplySettings{Enabled: true, Mode: "hybrid"},
			applicantProfile: &ApplicantProfile{AuthorizedCountries: []string{"United States"}},
		}}
		h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, aiApplyProfiles{p: proProfile()}, nil, nil)
		rec := httptest.NewRecorder()
		h.handleReviewDecision(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/review/decision",
			strings.NewReader(`{"jobId":"`+jobID+`","decision":"apply","queueAiApply":true}`)))
		var out map[string]any
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
			t.Fatalf("%s: decision = %d %s", tc.country, rec.Code, rec.Body.String())
		}
		got, _ := out["skipReason"].(string)
		if got != tc.want || len(store.decisions) != 1 {
			t.Fatalf("%s: skipReason = %q decisions=%v, want %q (%s)", tc.country, got, store.decisions, tc.want, rec.Body.String())
		}
		if tc.want != "" && (out["run"] != nil || store.queued != 0) {
			t.Fatalf("%s: queued an ineligible job: %s", tc.country, rec.Body.String())
		}
	}
}
