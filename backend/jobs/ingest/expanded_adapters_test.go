package ingest

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestDedupeAndSanitizationHelpers(t *testing.T) {
	if got := SanitizeText("hello\x00world"); got != "helloworld" {
		t.Fatalf("SanitizeText NUL = %q", got)
	}
	if SourcePriority("greenhouse") <= SourcePriority("career_jsonld") ||
		SourcePriority("career_jsonld") <= SourcePriority("yc_jobs") ||
		SourcePriority("yc_jobs") <= SourcePriority("arbeitnow") {
		t.Fatalf("unexpected source priority ordering")
	}
	u1 := CanonicalizeApplyURL("https://jobs.lever.co/acme/1234?utm_source=linkedin&gh_src=xyz&ref=hn#apply")
	u2 := CanonicalizeApplyURL("http://www.jobs.lever.co/acme/1234/")
	if u1 == "" || u1 != u2 {
		t.Fatalf("CanonicalizeApplyURL mismatch: %q vs %q", u1, u2)
	}
	fp1 := BuildDedupeFingerprint("acme", "Senior Software Engineer (Remote)", "San Francisco, CA", true)
	fp2 := BuildDedupeFingerprint("acme", "Senior Software Engineer", "San Francisco, California", true)
	if fp1 == "" || fp1 != fp2 {
		t.Fatalf("BuildDedupeFingerprint mismatch: %q vs %q", fp1, fp2)
	}
	// Specialty parentheticals and distinct onsite cities must NOT false-merge.
	fpFE := BuildDedupeFingerprint("acme", "Senior Software Engineer (Frontend)", "San Francisco, CA", false)
	fpBE := BuildDedupeFingerprint("acme", "Senior Software Engineer (Backend)", "San Francisco, CA", false)
	if fpFE == fpBE {
		t.Fatalf("role parentheticals collapsed into same fingerprint: %q", fpFE)
	}
	fpSF := BuildDedupeFingerprint("acme", "Senior Software Engineer", "San Francisco, CA", false)
	fpNY := BuildDedupeFingerprint("acme", "Senior Software Engineer", "New York, NY", false)
	if fpSF == fpNY {
		t.Fatalf("distinct cities collapsed into same fingerprint: %q vs %q", fpSF, fpNY)
	}
	// Remote roles with conflicting country restrictions must stay separate.
	fpRemUS := BuildDedupeFingerprint("acme", "Staff Engineer", "Remote - US", true)
	fpRemUK := BuildDedupeFingerprint("acme", "Staff Engineer", "Remote - UK", true)
	if fpRemUS == fpRemUK {
		t.Fatalf("remote country restrictions collapsed: %q vs %q", fpRemUS, fpRemUK)
	}
	if LocationsCompatibleForFuzzy("Remote - US", true, "Remote - UK", true) {
		t.Fatal("LocationsCompatibleForFuzzy must keep Remote - US and Remote - UK separate")
	}
	if LocationsCompatibleForFuzzy("Cambridge, MA", false, "Cambridge, United Kingdom", false) {
		t.Fatal("LocationsCompatibleForFuzzy must keep Cambridge US and Cambridge UK separate")
	}
	if !LocationsCompatibleForFuzzy("Chicago, IL", false, "Chicago, Illinois, United States", false) {
		t.Fatal("LocationsCompatibleForFuzzy should match equivalent city+country variants")
	}

	bFalse, dFalse := ExtractSponsorshipDetails("Backend Engineer", "Must be authorized to work in the US without sponsorship.", nil)
	if !bFalse.Valid || bFalse.Bool || dFalse == "" {
		t.Fatalf("expected explicit no sponsorship: %+v %q", bFalse, dFalse)
	}
	bTrue, dTrue := ExtractSponsorshipDetails("Staff Engineer", "Visa sponsorship available including H-1B transfer.", nil)
	if !bTrue.Valid || !bTrue.Bool || dTrue == "" {
		t.Fatalf("expected explicit yes sponsorship: %+v %q", bTrue, dTrue)
	}
}

func TestParseATSBoardURLExpandedProviders(t *testing.T) {
	cases := []struct {
		url      string
		provider string
		token    string
	}{
		{"https://acme.pinpointhq.com/en/postings/123", "pinpoint", "acme"},
		{"https://careers.acme.teamtailor.com/jobs/456", "teamtailor", "acme"},
		{"https://app.dover.com/apply/acme-co/job-1", "dover", "acme-co"},
		{"https://acme.applytojob.com/apply/abc/Eng", "jazzhr", "acme"},
		{"https://jobs.jobvite.com/acme/job/o123", "jobvite", "acme"},
		{"https://www.comeet.com/jobs/acme/12.345", "comeet", "acme/12.345"},
	}
	for _, tc := range cases {
		ref, ok := ParseATSBoardURL(tc.url)
		if !ok || ref.Provider != tc.provider || ref.Token != tc.token {
			t.Fatalf("ParseATSBoardURL(%q) = (%+v, %v), want (%s, %s)", tc.url, ref, ok, tc.provider, tc.token)
		}
	}
}

func TestNewATSAdaptersAndJSONLD(t *testing.T) {
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(req *http.Request) (*http.Response, error) {
		u := req.URL.String()
		var body, ct string
		ct = "application/json"
		switch {
		case strings.Contains(u, "pinpointhq.com/postings.json"):
			body = `{"data":[{"id":"p1","title":"Platform Engineer","url":"https://acme.pinpointhq.com/en/postings/p1","workplace_type":"remote","location":{"name":"London, UK"},"job":{"department":{"name":"Engineering"}},"description":"<p>Go and Postgres</p>","compensation":"£120,000 - £150,000 / year","compensation_minimum":120000,"compensation_maximum":150000,"compensation_currency":"GBP","compensation_frequency":"year","compensation_visible":true}]}`
		case strings.Contains(u, "teamtailor.com/jobs.rss"):
			ct = "application/rss+xml"
			body = `<rss><channel><item><guid>tt-1</guid><title>ML Engineer</title><link>https://acme.teamtailor.com/jobs/1</link><description>Train models</description><pubDate>Tue, 21 Jul 2026 10:00:00 +0000</pubDate></item></channel></rss>`
		case strings.Contains(u, "app.dover.com/api/v1/careers-page/"):
			body = `{"results":[{"id":"dv-1","title":"Founding Engineer","locations":[{"name":"Remote"}],"is_remote":true,"apply_url":"https://app.dover.com/apply/acme/dv-1"}]}`
		case strings.Contains(u, "applytojob.com"):
			ct = "application/rss+xml"
			body = `<rss><channel><item><guid>jz-1</guid><title>QA Engineer</title><link>https://acme.applytojob.com/apply/1</link><description>Test apps</description></item></channel></rss>`
		case strings.Contains(u, "jobs.jobvite.com/"):
			ct = "text/html"
			body = `<table class="jv-job-list"><tr><td class="jv-job-list-name"><a href="/acme/job/jv-1">Site Reliability Engineer</a></td><td class="jv-job-list-location">Toronto, Canada</td></tr></table>`
		case strings.Contains(u, "comeet.com/jobs/"):
			ct = "text/html"
			body = `<script>var COMPANY_POSITIONS_DATA = [{"uid":"cm-1","name":"Security Architect","location":{"name":"Tel Aviv","is_remote":false},"department":"Security","position_url":"https://www.comeet.com/jobs/acme/1.2/cm-1"}];</script>`
		default:
			body = `{}`
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{ct}},
			Body:       io.NopCloser(strings.NewReader(body)),
			Request:    req,
		}, nil
	})}
	t.Cleanup(func() { httpClient = previous })

	ctx := context.Background()
	for _, tc := range []struct {
		provider  string
		token     string
		wantTitle string
	}{
		{"pinpoint", "acme", "Platform Engineer"},
		{"teamtailor", "acme", "ML Engineer"},
		{"dover", "acme", "Founding Engineer"},
		{"jazzhr", "acme", "QA Engineer"},
		{"jobvite", "acme", "Site Reliability Engineer"},
		{"comeet", "acme/1.2", "Security Architect"},
	} {
		jobs, complete, err := FetchBoardListing(ctx, tc.provider, tc.token)
		if !complete || err != nil || len(jobs) != 1 || jobs[0].Title != tc.wantTitle {
			t.Fatalf("FetchBoardListing(%s) = (len=%d, complete=%v, err=%v, jobs=%+v)", tc.provider, len(jobs), complete, err, jobs)
		}
		if tc.provider == "pinpoint" && (jobs[0].Department != "Engineering" || jobs[0].SalaryMin != 120000 || jobs[0].SalaryMax != 150000 || jobs[0].SalaryCurrency != "GBP" || jobs[0].SalaryUnit != "year") {
			t.Fatalf("Pinpoint compensation or department missing: %+v", jobs[0])
		}
	}

	// SSRF protection must reject loopback/private/metadata targets.
	for _, bad := range []string{"http://localhost/careers", "http://127.0.0.1/careers", "http://169.254.169.254/latest/meta-data/"} {
		if _, err := validatePublicCareerURL(ctx, bad); err == nil {
			t.Fatalf("validatePublicCareerURL(%q) must fail", bad)
		}
	}

	// JSON-LD HTML extraction check.
	htmlDoc := []byte(`<html><head><script type="application/ld+json">{"@type":"JobPosting","title":"Staff Rust Engineer","identifier":{"value":"rust-1"},"url":"https://example.com/jobs/rust-1","hiringOrganization":{"name":"RustCorp"},"jobLocation":{"address":{"addressLocality":"Zurich","addressCountry":"Switzerland"}}}</script></head></html>`)
	ldJobs := extractJSONLDJobs(htmlDoc, "https://example.com/careers")
	if len(ldJobs) != 1 || ldJobs[0].Title != "Staff Rust Engineer" || !strings.Contains(ldJobs[0].Location, "Zurich") {
		t.Fatalf("extractJSONLDJobs = %+v", ldJobs)
	}
}

func TestParseJobviteFeaturedListing(t *testing.T) {
	body := `<div class="jv-featured-job"><a href="/acme/job/featured-1"><div class="jv-featured-job-title">Applications Engineer II</div><div class="jv-featured-job-location">Melville, New York</div></a></div><a href="https://elsewhere.example/job/unsafe"><div class="jv-featured-job-title">Unrelated</div><div class="jv-featured-job-location">Remote</div></a>`
	jobs := parseJobviteListing(body, "acme")
	if len(jobs) != 1 || jobs[0].ExternalID != "featured-1" || jobs[0].Title != "Applications Engineer II" || jobs[0].Location != "Melville, New York" || jobs[0].ApplyURL != "https://jobs.jobvite.com/acme/job/featured-1" {
		t.Fatalf("parseJobviteListing = %+v", jobs)
	}
}

func TestExpandedPublicFeeds(t *testing.T) {
	ctx := context.Background()
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(req *http.Request) (*http.Response, error) {
		u := req.URL.String()
		var body, ct string
		ct = "application/json"
		switch {
		case strings.Contains(u, "themuse.com"):
			body = `{"page_count":1,"results":[{"id":1,"name":"Backend Engineer","contents":"Go","publication_date":"2026-07-20T00:00:00Z","refs":{"landing_page":"https://themuse.com/1"},"company":{"name":"MuseCo"},"locations":[{"name":"London, UK"}],"categories":[{"name":"Software Engineering"}],"levels":[{"name":"Senior"}] }]}`
		case strings.Contains(u, "builtin.com"):
			body = `{"jobs":[{"id":2,"title":"Data Engineer","company_name":"BuiltCo","location":"Remote","remote":true,"url":"https://builtin.com/2","salary_min":140000,"salary_max":170000}]}`
		case strings.Contains(u, "golang.cafe"):
			body = `{"jobs":[{"id":"3","title":"Senior Go Developer","company":"GopherCo","location":"Berlin, Germany","remote":true,"url":"https://golang.cafe/3"}]}`
		case strings.Contains(u, "python.org"):
			ct = "application/rss+xml"
			body = `<rss><channel><item><guid>py-4</guid><title>Python Engineer, PyCo (Remote)</title><link>https://python.org/jobs/4</link><description>Django</description></item></channel></rss>`
		case strings.Contains(u, "devitjobs.com"):
			body = `[{"_id":"5","name":"Cloud Architect","company":"EuroCloud","actualCity":"Warsaw","country":"Poland","workplace":"hybrid","companySize":"50-200","jobType":"Full-Time","hasVisaSponsorship":"Yes","perkKeys":["Remote budget","Health care"],"annualSalaryFrom":90000,"annualSalaryTo":120000,"salaryCurrency":"EUR","jobUrl":"cloud-architect-5","technologies":["AWS","Terraform"]},{"_id":"paused-6","isPaused":true,"name":"Paused Role","company":"EuroCloud","actualCity":"Warsaw","country":"Poland","jobUrl":"paused-6"}]`
		case strings.Contains(u, "4dayweek.io"):
			body = `{"data":[{"id":"6","title":"Staff Frontend Engineer","company":{"name":"CalmCo"},"url":"https://4dayweek.io/job/frontend","posted_at":"2026-01-12T12:00:00Z"}]}`
		default:
			body = `{}`
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{ct}},
			Body:       io.NopCloser(strings.NewReader(body)),
			Request:    req,
		}, nil
	})}
	t.Cleanup(func() { httpClient = previous })

	checks := []struct {
		fn   func(context.Context, int) ([]CompanyJob, error)
		want string
	}{
		{FetchTheMuse, "Backend Engineer"},
		{FetchBuiltIn, "Data Engineer"},
		{FetchGolangCafe, "Senior Go Developer"},
		{FetchPythonJobs, "Python Engineer"},
		{FetchDevITJobs, "Cloud Architect"},
		{FetchFourDayWeek, "Staff Frontend Engineer"},
	}
	for _, c := range checks {
		got, err := c.fn(ctx, 10)
		if err != nil || len(got) != 1 || got[0].Job.Title != c.want {
			t.Fatalf("expanded feed %q -> err=%v len=%d got=%+v", c.want, err, len(got), got)
		}
		if c.want == "Cloud Architect" {
			j := got[0].Job
			if j.CompanySize != "50-200" || len(j.Benefits) != 2 || j.Sponsorship == nil || !*j.Sponsorship || j.Description == "" || j.WorkMode != "hybrid" {
				t.Fatalf("expected enriched DevITJobs metadata, got %+v", j)
			}
		}
	}
}

func TestRSSBoardRefusesBodiesThatAreNotFeeds(t *testing.T) {
	previous := httpClient
	var body string
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(req *http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"text/html"}},
			Body:       io.NopCloser(strings.NewReader(body)),
			Request:    req,
		}, nil
	})}
	t.Cleanup(func() { httpClient = previous })

	for _, tc := range []struct{ name, body string }{
		{"empty body", ""},
		{"whitespace body", "  \n"},
		{"html page", `<html><head><title>Down for maintenance</title></head><body><p>Back soon</p></body></html>`},
	} {
		body = tc.body
		jobs, complete, err := FetchBoardListing(context.Background(), "teamtailor", "acme")
		if err == nil || complete || len(jobs) != 0 {
			t.Fatalf("%s: FetchBoardListing = (len=%d, complete=%v, err=%v); a non-feed body must fail the poll so it cannot close every role", tc.name, len(jobs), complete, err)
		}
	}

	body = `<?xml version="1.0"?><rss version="2.0"><channel><title>Jobs</title></channel></rss>`
	jobs, complete, err := FetchBoardListing(context.Background(), "jazzhr", "acme")
	if err != nil || !complete || len(jobs) != 0 {
		t.Fatalf("an empty RSS channel is a real empty board: (len=%d, complete=%v, err=%v)", len(jobs), complete, err)
	}
	body = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Jobs</title></feed>`
	if jobs, complete, err := FetchBoardListing(context.Background(), "jazzhr", "acme"); err != nil || !complete || len(jobs) != 0 {
		t.Fatalf("an empty Atom feed is a real empty board: (len=%d, complete=%v, err=%v)", len(jobs), complete, err)
	}
}
