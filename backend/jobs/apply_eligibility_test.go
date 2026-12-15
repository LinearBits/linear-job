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
			if got := applySkipReason(tc.job, tc.vault, tc.needsClearance); got != tc.want {
				t.Fatalf("applySkipReason = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestPostingRequiresClearance(t *testing.T) {
	if !postingRequiresClearance("Engineer", "An active Secret clearance is required.") {
		t.Fatal("missed a required clearance")
	}
	if postingRequiresClearance("Engineer", "No security clearance required. U.S. citizenship required.") {
		t.Fatal("read citizenship or a waived clearance as a clearance")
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
