package ingest

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestBoardProviderRegistration(t *testing.T) {
	links := map[string]string{
		"greenhouse":      "https://boards.greenhouse.io/acme",
		"lever":           "https://jobs.lever.co/acme.io",
		"ashby":           "https://jobs.ashbyhq.com/acme",
		"workable":        "https://apply.workable.com/acme",
		"recruitee":       "https://acme.recruitee.com/",
		"smartrecruiters": "https://careers.smartrecruiters.com/Acme",
		"workday":         "https://acme.wd5.myworkdayjobs.com/en-US/External",
		"rippling":        "https://ats.rippling.com/acme",
		"gem":             "https://jobs.gem.com/acme",
		"breezy":          "https://acme.breezy.hr/",
		"personio":        "https://acme.jobs.personio.de/",
		"bamboohr":        "https://acme.bamboohr.com/",
		"oraclehcm":       "https://acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/123",
		"pinpoint":        "https://acme.pinpointhq.com/",
		"teamtailor":      "https://careers.acme.teamtailor.com/",
		"dover":           "https://app.dover.com/apply/acme",
		"jazzhr":          "https://acme.applytojob.com/",
		"jobvite":         "https://jobs.jobvite.com/acme",
		"comeet":          "https://www.comeet.com/jobs/acme/12.345",
		"icims":           "https://careers-acme.icims.com/jobs/",
		"taleo":           "https://acme.taleo.net/careersection/external/jobsearch.ftl",
		"oorwin":          "https://acme.oorwin.com/careers/index.html",
		"bullhorn":        bullhornFixturePortal,
		"career_jsonld":   "https://www.jobdiva.com/portal/jobs?a=12345678",
	}
	manual := map[string]string{
		"eightfold": "qualcomm.eightfold.ai/qualcomm.com", "amazon": "amazon", "atlassian": "atlassian",
		"successfactors": "careers.acme.co.uk", "phenom": "careers.acme.com",
	}
	if len(ATSProviders) != len(links)+len(manual) || len(providersByName) != len(ATSProviders) {
		t.Fatalf("mismatched registry %v", ATSProviders)
	}
	for _, name := range ATSProviders {
		p := providersByName[name]
		if !IsATSProvider(name) || p.valid == nil || p.fetch == nil {
			t.Fatalf("incomplete registration for %s", name)
		}
		if token, ok := manual[name]; ok {
			if p.parse != nil || !ValidBoardToken(name, token) {
				t.Errorf("invalid manual registration for %s", name)
			}
			continue
		}
		ref, ok := ParseATSBoardURL(links[name])
		if !ok || ref.Provider != name || !ValidBoardToken(name, ref.Token) {
			t.Errorf("%s returned %#v, %t", name, ref, ok)
		}
	}
}

func TestBoardProviderPrecedenceAndUnknown(t *testing.T) {
	ref, ok := ParseATSBoardURL("https://boards.greenhouse.io/acme?next=https://jobs.lever.co/other")
	if !ok || ref.Provider != "greenhouse" || ref.Token != "acme" {
		t.Fatalf("wrong precedence %#v", ref)
	}
	if _, ok = ParseATSBoardURL("https://boards.greenhouse.io/embed/job_app?next=https://jobs.lever.co/other"); ok {
		t.Fatal("invalid embedded board should stop recognition")
	}
	_, complete, unchanged, _, _, err := FetchBoardListingConditional(t.Context(), "unknown", "acme", "", "")
	if IsATSProvider("unknown") || err == nil || !strings.Contains(err.Error(), "unsupported ATS provider") || complete || unchanged {
		t.Errorf("unknown provider returned %v", err)
	}
}

func TestBoardProviderListingCompleteness(t *testing.T) {
	var failure error
	fetch := func(context.Context, string) ([]RawJob, error) { return []RawJob{{}}, failure }
	for _, tc := range []struct {
		fn       boardFetch
		complete bool
		err      error
	}{
		{fullBoard(fetch), true, nil},
		{sampledBoard(fetch), false, nil},
		{fullBoard(fetch), false, errors.New("incomplete")},
		{pagedBoard(func(context.Context, string) ([]RawJob, bool, error) { return []RawJob{{}}, false, nil }), false, nil},
	} {
		failure = tc.err
		jobs, complete, unchanged, tag, modified, err := tc.fn(t.Context(), "acme", "old", "then")
		if len(jobs) != 1 || complete != tc.complete || unchanged || tag != "" || modified != "" || err != tc.err {
			t.Errorf("unexpected fetch result %v %v %q %q %v", complete, unchanged, tag, modified, err)
		}
	}
}
