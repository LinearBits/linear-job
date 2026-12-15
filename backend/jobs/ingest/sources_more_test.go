package ingest

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/internal/roles"
)

// useRoutedFixtures answers each request with the first fixture whose key the
// URL contains, and fails on anything unrouted.
func useRoutedFixtures(t *testing.T, routes map[string]string) {
	t.Helper()
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		for part, body := range routes {
			if strings.Contains(request.URL.String(), part) {
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"application/json"}},
					Body:       io.NopCloser(strings.NewReader(body)),
					Request:    request,
				}, nil
			}
		}
		t.Fatalf("unrouted request %s", request.URL.String())
		return nil, nil
	})}
	t.Cleanup(func() { httpClient = previous })
}

func withSettings(t *testing.T, s Settings) {
	t.Helper()
	previous := CurrentSettings()
	SetSettings(s)
	t.Cleanup(func() { SetSettings(previous) })
}

func withITOnly(t *testing.T, on bool) {
	t.Helper()
	previous := ITOnly()
	SetITOnly(on)
	t.Cleanup(func() { SetITOnly(previous) })
}

func TestNewATSAdaptersNormalizePublicBoards(t *testing.T) {
	tests := []struct {
		name     string
		routes   map[string]string
		fetch    func(context.Context) ([]RawJob, bool, error)
		title    string
		location string
		remote   bool
		complete bool
		dated    bool
	}{
		{
			name:   "smartrecruiters",
			routes: map[string]string{"api.smartrecruiters.com/v1/companies/Acme/postings": `{"totalFound":1,"content":[{"id":"744","name":"Backend Engineer","releasedDate":"2026-11-01T10:00:00.000Z","location":{"city":"Austin","region":"TX","country":"us","remote":false},"department":{"label":"Engineering"}}]}`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				return FetchSmartRecruiters(ctx, "Acme")
			},
			title: "Backend Engineer", location: "Austin, TX, United States", complete: true, dated: true,
		},
		{
			name:   "workday",
			routes: map[string]string{"acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/jobs": `{"total":2,"jobPostings":[{"title":"Senior Software Engineer","externalPath":"/job/US-CA-Santa-Clara/Senior-Software-Engineer_JR1","locationsText":"2 Locations","postedOn":"Posted 3 Days Ago","bulletFields":["JR1"]},{"title":"Data Engineer","externalPath":"/job/Remote/Data-Engineer_JR2","locationsText":"Remote, USA","postedOn":"Posted Today","bulletFields":["JR2"]}]}`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				return FetchWorkday(ctx, "acme.wd5/External")
			},
			title: "Senior Software Engineer", location: "Santa Clara, CA, United States", complete: true, dated: true,
		},
		{
			name:   "workday-hyphenated-host",
			routes: map[string]string{"osv-rubicon.wd5.myworkdayjobs.com/wday/cxs/osv_rubicon/MagniteCareers/jobs": `{"total":1,"jobPostings":[{"title":"Engineer I","externalPath":"/job/New-York---New-York/Engineer-I_R-01440","locationsText":"New York - New York","postedOn":"Posted Today","bulletFields":["R-01440"]}]}`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				return FetchWorkday(ctx, "osv-rubicon.wd5/MagniteCareers")
			},
			title: "Engineer I", location: "New York - New York", complete: true, dated: true,
		},
		{
			name:   "rippling",
			routes: map[string]string{"api.rippling.com/platform/api/ats/v1/board/acme/jobs": `[{"uuid":"u-1","name":" Platform Engineer ","department":{"label":"Engineering"},"url":"https://ats.rippling.com/acme/jobs/u-1","workLocation":{"label":"Remote (US)"}}]`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				jobs, err := FetchRippling(ctx, "acme")
				return jobs, err == nil, err
			},
			title: "Platform Engineer", location: "Remote (US)", remote: true, complete: true,
		},
		{
			name:   "gem",
			routes: map[string]string{"api.gem.com/job_board/v0/acme/job_posts/": `[{"id":"g-1","title":"ML Engineer","absolute_url":"https://jobs.gem.com/acme/g-1","content_plain":"Train models","first_published_at":"2026-11-02T00:00:00Z","location_type":"remote","location":{"name":"New York, United States"},"departments":[{"name":"AI"}]}]`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				jobs, err := FetchGem(ctx, "acme")
				return jobs, err == nil, err
			},
			title: "ML Engineer", location: "New York, United States", remote: true, complete: true, dated: true,
		},
		{
			name:   "breezy",
			routes: map[string]string{"acme.breezy.hr/json": `[{"id":"b-1","name":"QA Engineer","url":"https://acme.breezy.hr/p/b-1","published_date":"2026-11-03T00:00:00.000Z","department":"Engineering","location":{"name":"Chicago, IL","is_remote":false,"country":{"name":"United States"}}}]`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				jobs, err := FetchBreezy(ctx, "acme")
				return jobs, err == nil, err
			},
			title: "QA Engineer", location: "Chicago, IL, United States", complete: true, dated: true,
		},
		{
			name:   "bamboohr",
			routes: map[string]string{"acme.bamboohr.com/careers/list": `{"meta":{"totalCount":1},"result":[{"id":"42","jobOpeningName":"DevOps Engineer","departmentLabel":"Engineering","isRemote":true,"location":{"city":"Denver","state":"Colorado"},"atsLocation":{"city":"Denver","state":"Colorado","country":"United States"}}]}`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				jobs, err := FetchBambooHR(ctx, "acme")
				return jobs, err == nil, err
			},
			title: "DevOps Engineer", location: "Denver, Colorado, United States", remote: true, complete: true,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			useRoutedFixtures(t, test.routes)
			jobs, complete, err := test.fetch(context.Background())
			if err != nil {
				t.Fatalf("fetch: %v", err)
			}
			if len(jobs) == 0 {
				t.Fatal("no jobs")
			}
			job := jobs[0]
			if job.Title != test.title || job.Location != test.location || job.Remote != test.remote {
				t.Fatalf("normalized job = %#v", job)
			}
			if complete != test.complete {
				t.Fatalf("complete = %v, want %v", complete, test.complete)
			}
			if job.ExternalID == "" || job.ApplyURL == "" || job.ContentHash == "" {
				t.Fatalf("missing canonical fields: %#v", job)
			}
			if test.dated == job.PostedAt.IsZero() {
				t.Fatalf("postedAt = %v, dated = %v", job.PostedAt, test.dated)
			}
		})
	}
}

func TestPersonioReadsXMLFeed(t *testing.T) {
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		if !strings.Contains(request.URL.String(), "acme.jobs.personio.de/xml") {
			t.Fatalf("unexpected request %s", request.URL)
		}
		body := `<?xml version="1.0" encoding="UTF-8"?><workzag-jobs><position><id>99</id><office>Berlin</office><department>Engineering</department><name>Frontend Developer</name><createdAt>2026-11-01T09:00:00+00:00</createdAt><jobDescriptions><jobDescription><name>Your tasks</name><value><![CDATA[<p>Build UI</p>]]></value></jobDescription></jobDescriptions></position></workzag-jobs>`
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Request: request}, nil
	})}
	t.Cleanup(func() { httpClient = previous })
	jobs, err := FetchPersonio(context.Background(), "acme")
	if err != nil || len(jobs) != 1 {
		t.Fatalf("jobs = %v, err = %v", jobs, err)
	}
	job := jobs[0]
	if job.Title != "Frontend Developer" || job.Location != "Berlin" || !strings.Contains(job.Description, "Build UI") ||
		job.ApplyURL != "https://acme.jobs.personio.de/job/99" || job.PostedAt.IsZero() {
		t.Fatalf("personio job = %#v", job)
	}
}

func TestParsePersonioCareerPage(t *testing.T) {
	body := `<ul><li><a class="job-box" href="/job/2873955"><h3 class="jb-title">Senior Platform Engineer &amp; Lead</h3><span class="page_jobMetaText__abc">Remote, Berlin</span></a></li><li><a href="/job/2873955"><h3 class="jb-title">Duplicate</h3></a></li><li><a href="https://elsewhere.example/job/123"><h3 class="jb-title">Unrelated</h3></a></li></ul>`
	jobs, err := parsePersonioCareerPage([]byte(body), "eventfirst")
	if err != nil || len(jobs) != 1 {
		t.Fatalf("parsePersonioCareerPage = (%+v, %v)", jobs, err)
	}
	job := jobs[0]
	if job.ExternalID != "2873955" || job.Title != "Senior Platform Engineer & Lead" || job.Location != "Remote, Berlin" || !job.Remote || job.ApplyURL != "https://eventfirst.jobs.personio.com/job/2873955" {
		t.Fatalf("unexpected Personio job: %+v", job)
	}
	if _, err := parsePersonioCareerPage([]byte(`<html>No positions</html>`), "eventfirst"); err == nil {
		t.Fatal("expected missing public listings to be an error")
	}
}

func TestWorkdayPartialWhenCapped(t *testing.T) {
	page := `{"total":5000,"jobPostings":[` + strings.Repeat(`{"title":"Software Engineer","externalPath":"/job/US-WA-Seattle/SE","locationsText":"Seattle, WA","postedOn":"Posted 30+ Days Ago","bulletFields":["R"]},`, 19) +
		`{"title":"Software Engineer","externalPath":"/job/US-WA-Seattle/SE","locationsText":"Seattle, WA","postedOn":"Posted 30+ Days Ago","bulletFields":["R"]}]}`
	useRoutedFixtures(t, map[string]string{"myworkdayjobs.com": page})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	jobs, complete, _ := FetchWorkday(ctx, "big.wd1/Careers")
	if complete {
		t.Fatalf("a capped Workday listing must be partial (got %d jobs)", len(jobs))
	}
	if len(jobs) > 0 && !jobs[0].PostedAt.IsZero() {
		t.Fatal("30+ days ago must read as unknown")
	}
}

// A role posted between pages pushes the last role read onto the next page.
// Counting that repeat reached the first page's total one role early, so the
// final role was never read yet the listing reported complete.
func TestWorkdayRepeatedRoleDoesNotEndThePollEarly(t *testing.T) {
	posting := func(n int) string {
		return fmt.Sprintf(`{"title":"Engineer %d","externalPath":"/job/Remote/Engineer_R%d","locationsText":"Remote"}`, n, n)
	}
	pageOf := func(total, from, to int) string {
		items := make([]string, 0, to-from)
		for n := from; n < to; n++ {
			items = append(items, posting(n))
		}
		return fmt.Sprintf(`{"total":%d,"jobPostings":[%s]}`, total, strings.Join(items, ","))
	}
	pages := map[float64]string{
		0:                   pageOf(2*workdayPageSize, 0, workdayPageSize),
		workdayPageSize:     pageOf(0, workdayPageSize-1, 2*workdayPageSize-1),
		2 * workdayPageSize: pageOf(0, 2*workdayPageSize-1, 2*workdayPageSize),
	}
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		var body struct {
			Offset float64 `json:"offset"`
		}
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(pages[body.Offset])), Request: request}, nil
	})}
	t.Cleanup(func() { httpClient = previous })

	jobs, complete, err := FetchWorkday(context.Background(), "acme.wd5/External")
	if err != nil || !complete || len(jobs) != 2*workdayPageSize {
		t.Fatalf("jobs=%d complete=%v err=%v, want all %d", len(jobs), complete, err, 2*workdayPageSize)
	}
	if last := jobs[len(jobs)-1]; last.Title != fmt.Sprintf("Engineer %d", 2*workdayPageSize-1) {
		t.Fatalf("last role read = %q", last.Title)
	}
}

func TestWorkdayPostedAtUsesTheUTCCalendarDay(t *testing.T) {
	// 23:30 on the 9th in New York is already the 10th in UTC.
	ny := time.FixedZone("EST", -5*60*60)
	now := time.Date(2026, 11, 9, 23, 30, 0, 0, ny)
	if got, want := workdayPostedAt("Posted Today", now), time.Date(2026, 11, 10, 0, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("workdayPostedAt(today) = %v, want %v", got, want)
	}
}

func TestWorkdayHelpers(t *testing.T) {
	now := time.Date(2026, 11, 10, 15, 0, 0, 0, time.UTC)
	for label, want := range map[string]time.Time{
		"Posted Today":        time.Date(2026, 11, 10, 0, 0, 0, 0, time.UTC),
		"Posted Yesterday":    time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC),
		"Posted 4 Days Ago":   time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC),
		"Posted 30+ Days Ago": {},
		"":                    {},
	} {
		if got := workdayPostedAt(label, now); !got.Equal(want) {
			t.Errorf("workdayPostedAt(%q) = %v, want %v", label, got, want)
		}
	}
	for path, want := range map[string]string{
		"/job/US-CA-Santa-Clara/Engineer_JR1": "Santa Clara, CA, US",
		"/job/China-Shanghai/Manager_JR2":     "China Shanghai",
		"/careers/x":                          "",
	} {
		if got := workdayPathLocation(path); got != want {
			t.Errorf("workdayPathLocation(%q) = %q, want %q", path, got, want)
		}
	}
}

func TestParseATSBoardURLNewProviders(t *testing.T) {
	for raw, want := range map[string]ATSBoardRef{
		"https://jobs.smartrecruiters.com/Visa/744000012345-engineer":                    {Provider: "smartrecruiters", Token: "Visa"},
		"https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US/R1":  {Provider: "workday", Token: "nvidia.wd5/NVIDIAExternalCareerSite"},
		"https://salesforce.wd12.myworkdayjobs.com/External_Career_Site/job/CA/Engineer": {Provider: "workday", Token: "salesforce.wd12/External_Career_Site"},
		"https://ats.rippling.com/rippling/jobs/ef0b7266":                                {Provider: "rippling", Token: "rippling"},
		"https://jobs.gem.com/gem/am9icG9zdDox":                                          {Provider: "gem", Token: "gem"},
		"https://acme.breezy.hr/p/98323abf2296-engineer":                                 {Provider: "breezy", Token: "acme"},
		"https://acme-gmbh.jobs.personio.de/job/1676226":                                 {Provider: "personio", Token: "acme-gmbh"},
		"https://zapier.bamboohr.com/careers/12":                                         {Provider: "bamboohr", Token: "zapier"},
		"https://job-boards.greenhouse.io/stripe/jobs/123":                               {Provider: "greenhouse", Token: "stripe"},
		"https://jobs.ashbyhq.com/mistral.ai/1d2e3f":                                     {Provider: "ashby", Token: "mistral.ai"},
		"https://jobs.lever.co/regal.ai/abc":                                             {Provider: "lever", Token: "regal.ai"},
	} {
		got, ok := ParseATSBoardURL(raw)
		if !ok || got.Provider != want.Provider || got.Token != want.Token {
			t.Errorf("ParseATSBoardURL(%q) = %+v, %v; want %s/%s", raw, got, ok, want.Provider, want.Token)
		}
	}
	for _, raw := range []string{
		"https://www.breezy.hr/pricing",
		"https://nvidia.wd5.myworkdayjobs.com/",
		"https://jobs.smartrecruiters.com/",
		"https://news.ycombinator.com/item?id=1",
	} {
		if got, ok := ParseATSBoardURL(raw); ok {
			t.Errorf("ParseATSBoardURL(%q) = %+v, want no board", raw, got)
		}
	}
}

func TestNewFeedsNormalizePostings(t *testing.T) {
	t.Setenv("ADZUNA_APP_ID", "id")
	t.Setenv("ADZUNA_APP_KEY", "key")
	t.Setenv("ADZUNA_COUNTRY", "")
	t.Setenv("JOOBLE_API_KEY", "jkey")
	t.Setenv("REED_API_KEY", "rkey")
	t.Setenv("FINDWORK_API_KEY", "fkey")
	tests := []struct {
		name    string
		routes  map[string]string
		fetch   func(context.Context) ([]CompanyJob, error)
		company string
		title   string
	}{
		{
			name:    "remotive",
			routes:  map[string]string{"remotive.com/api/remote-jobs": `{"jobs":[{"id":5,"url":"https://remotive.com/remote-jobs/software-dev/5","title":"Go Developer","company_name":"Acme","company_logo":"","category":"Software Development","tags":["go"],"publication_date":"2026-11-08T21:47:58","candidate_required_location":"USA","description":"<p>Go</p>"}]}`},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchRemotive(ctx, 10) },
			company: "Acme", title: "Go Developer",
		},
		{
			name:    "workingnomads",
			routes:  map[string]string{"workingnomads.com/api/exposed_jobs": `[{"url":"https://www.workingnomads.com/job/go/2011124/","title":"Senior .NET Developer","description":"<p>x</p>","company_name":"Lemon.io","category_name":"Development","tags":"dotnet,react","location":"USA","pub_date":"2026-11-10T09:22:05-05:00"}]`},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchWorkingNomads(ctx, 10) },
			company: "Lemon.io", title: "Senior .NET Developer",
		},
		{
			name: "hn_whoishiring",
			routes: map[string]string{
				"hn.algolia.com/api/v1/search_by_date": `{"hits":[{"title":"Ask HN: Who wants to be hired? (November 2026)","objectID":"2"},{"title":"Ask HN: Who is hiring? (November 2026)","objectID":"1"}]}`,
				"hn.algolia.com/api/v1/items/1":        `{"children":[{"id":11,"text":"Synteq | Senior Backend Engineer | Austin, TX | REMOTE (US) | Full-time<p>Apply at https://jobs.lever.co/synteq/abc","created_at":"2026-11-02T17:00:00Z"},{"id":12,"text":"","created_at":"2026-11-02T17:00:00Z"}]}`,
			},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchHNWhoIsHiring(ctx, 10) },
			company: "Synteq", title: "Senior Backend Engineer",
		},
		{
			name: "hn_jobs",
			routes: map[string]string{
				"hacker-news.firebaseio.com/v0/jobstories.json": `[77]`,
				"hacker-news.firebaseio.com/v0/item/77.json":    `{"id":77,"title":"Sava Trust (YC F25) Is Hiring a Founding Engineer in NYC","url":"https://www.ycombinator.com/companies/sava/jobs","time":1794243606,"type":"job"}`,
			},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchHNJobs(ctx, 10) },
			company: "Sava Trust", title: "Founding Engineer",
		},
		{
			name:    "simplify",
			routes:  map[string]string{"SimplifyJobs/New-Grad-Positions": `[{"id":"s-1","company_name":"Shield AI","title":"Software Engineer, New Grad","category":"Software","locations":["Seattle, WA"],"url":"https://jobs.ashbyhq.com/shield/1","active":true,"is_visible":true,"date_posted":1792540800},{"id":"s-2","company_name":"Old","title":"Engineer","locations":["NYC"],"url":"https://x","active":false,"is_visible":true,"date_posted":1}]`},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchSimplifyNewGrad(ctx, 10) },
			company: "Shield AI", title: "Software Engineer, New Grad",
		},
		{
			name:    "landingjobs",
			routes:  map[string]string{"landing.jobs/api/v1/jobs": `[{"id":19066,"title":"Senior Java Software Developer","url":"https://landing.jobs/at/inscale/senior-java","published_at":"2025-02-26T09:38:38.127Z","remote":false,"tags":["Java"],"role_description":"<p>x</p>","gross_salary_low":50000,"gross_salary_high":67000,"currency_code":"EUR","locations":[{"city":"Lisbon","country_code":"PT"}]}]`},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchLandingJobs(ctx, 10) },
			company: "Inscale", title: "Senior Java Software Developer",
		},
		{
			name:    "adzuna",
			routes:  map[string]string{"api.adzuna.com/v1/api/jobs/us/search/1": `{"results":[{"id":"9","title":"Full Stack Developer","description":"x","created":"2026-11-09T12:00:00Z","redirect_url":"https://www.adzuna.com/land/ad/9","salary_min":120000,"salary_max":140000,"salary_is_predicted":"0","company":{"display_name":"Initech"},"location":{"display_name":"Austin, Travis County"},"category":{"label":"IT Jobs"}}]}`},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchAdzuna(ctx, 10) },
			company: "Initech", title: "Full Stack Developer",
		},
		{
			name:    "jooble",
			routes:  map[string]string{"jooble.org/api/jkey": `{"jobs":[{"id":123456789012,"title":"Software Engineer","location":"Boston, MA","snippet":"x","link":"https://jooble.org/desc/1","company":"Globex","updated":"2026-11-09T00:00:00.0000000"}]}`},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchJooble(ctx, 10) },
			company: "Globex", title: "Software Engineer",
		},
		{
			name:    "reed",
			routes:  map[string]string{"reed.co.uk/api/1.0/search": `{"results":[{"jobId":5,"employerName":"Hooli","jobTitle":"Software Developer","locationName":"London","minimumSalary":60000,"maximumSalary":70000,"currency":"GBP","date":"09/11/2026","jobDescription":"x","jobUrl":"https://www.reed.co.uk/jobs/5"}]}`},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchReed(ctx, 10) },
			company: "Hooli", title: "Software Developer",
		},
		{
			name:    "findwork",
			routes:  map[string]string{"findwork.dev/api/jobs/": `{"next":null,"results":[{"id":3,"role":"Backend Developer","company_name":"Umbrella","location":"Remote","remote":true,"url":"https://findwork.dev/3","text":"x","date_posted":"2026-11-08T00:00:00Z","keywords":["python"]}]}`},
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchFindwork(ctx, 10) },
			company: "Umbrella", title: "Backend Developer",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			useRoutedFixtures(t, test.routes)
			jobs, err := test.fetch(context.Background())
			if err != nil {
				t.Fatalf("fetch: %v", err)
			}
			if len(jobs) == 0 {
				t.Fatal("no jobs")
			}
			job := jobs[0]
			if job.CompanyName != test.company || job.Job.Title != test.title {
				t.Fatalf("job = %+v", job)
			}
			if job.Job.ExternalID == "" || job.Job.ApplyURL == "" || job.Job.ContentHash == "" {
				t.Fatalf("missing canonical fields: %#v", job.Job)
			}
		})
	}
}

func TestHNWhoIsHiringPrefersATSLink(t *testing.T) {
	useRoutedFixtures(t, map[string]string{
		"search_by_date": `{"hits":[{"title":"Ask HN: Who is hiring? (November 2026)","objectID":"1"}]}`,
		"items/1":        `{"children":[{"id":11,"text":"Acme | Staff Engineer | REMOTE (US)<p>Apply: <a href=\"https://job-boards.greenhouse.io/acme/jobs/1\">here</a>","created_at":"2026-11-02T17:00:00Z"}]}`,
	})
	jobs, err := FetchHNWhoIsHiring(context.Background(), 10)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("jobs = %v, err = %v", jobs, err)
	}
	if got := jobs[0].Job.ApplyURL; !strings.Contains(got, "greenhouse.io/acme") {
		t.Fatalf("apply URL = %q, want the ATS board link", got)
	}
	if !jobs[0].Job.Remote {
		t.Fatal("REMOTE (US) must read as remote")
	}
}

func TestKeyedFeedsSkipWithoutCredentials(t *testing.T) {
	for _, name := range []string{"ADZUNA_APP_ID", "ADZUNA_APP_KEY", "JOOBLE_API_KEY", "REED_API_KEY", "FINDWORK_API_KEY", "SERPAPI_API_KEY", "JSEARCH_API_KEY"} {
		t.Setenv(name, "")
	}
	useRoutedFixtures(t, map[string]string{})
	for source, fetch := range map[string]aggregatorFetcher{
		"adzuna": FetchAdzuna, "jooble": FetchJooble, "reed": FetchReed,
		"findwork": FetchFindwork, "serpapi": FetchSerpAPI, "jsearch": FetchJSearch,
	} {
		jobs, err := fetch(context.Background(), 10)
		if err != nil || len(jobs) != 0 {
			t.Errorf("%s without credentials = %d jobs, %v", source, len(jobs), err)
		}
		if len(MissingSourceCredentials(source)) == 0 {
			t.Errorf("%s must report its missing credentials", source)
		}
	}
	if len(MissingSourceCredentials("remotive")) != 0 {
		t.Error("a keyless feed needs no credentials")
	}
}

func TestMetaSearchFeedsSerpAPIAndJSearch(t *testing.T) {
	t.Setenv("SERPAPI_API_KEY", "serp-test-key")
	t.Setenv("SERPAPI_QUERY", "backend engineer")
	t.Setenv("JSEARCH_API_KEY", "jsearch-test-key")
	t.Setenv("JSEARCH_QUERY", "staff engineer")
	useRoutedFixtures(t, map[string]string{
		"serpapi.com/search.json": `{
			"jobs_results": [{
				"job_id": "g-1",
				"title": "Senior Backend Engineer",
				"company_name": "Acme Cloud",
				"location": "Austin, TX",
				"description": "Build distributed storage.",
				"detected_extensions": {
					"posted_at": "2 days ago",
					"schedule_type": "Full-time",
					"salary": "$160,000 - $195,000 a year",
					"work_from_home": false
				},
				"apply_options": [
					{"title": "LinkedIn", "link": "https://www.linkedin.com/jobs/view/999"},
					{"title": "Greenhouse", "link": "https://boards.greenhouse.io/acme/jobs/12345"}
				]
			}]
		}`,
		"jsearch.p.rapidapi.com/search-v2": `{
			"status": "OK",
			"data": {"jobs": [{
				"job_id": "js-1",
				"employer_name": "Globex",
				"job_title": "Staff Platform Engineer",
				"job_apply_link": "https://jobs.lever.co/globex/abc-123",
				"job_description": "<p>Operate Kubernetes clusters.</p>",
				"job_is_remote": true,
				"job_employment_type": "FULLTIME",
				"job_city": "London",
				"job_country": "GB",
				"job_min_salary": 130000,
				"job_max_salary": 160000,
				"job_salary_currency": "GBP",
				"job_salary_period": "YEAR",
				"job_required_skills": ["Kubernetes", "Go"],
				"job_highlights": {"Benefits": ["Private healthcare", "Equity"]}
			}], "cursor": null}
		}`,
	})
	serpJobs, err := FetchSerpAPI(context.Background(), 10)
	if err != nil || len(serpJobs) != 1 {
		t.Fatalf("FetchSerpAPI = %d jobs, err=%v", len(serpJobs), err)
	}
	sj := serpJobs[0].Job
	if sj.ApplyURL != "https://boards.greenhouse.io/acme/jobs/12345" || sj.EmploymentType != "Full-time" || sj.SalaryMin != 160000 || sj.SalaryMax != 195000 || sj.PostedAt.IsZero() {
		t.Fatalf("unexpected SerpAPI normalized job: %+v", sj)
	}

	jJobs, err := FetchJSearch(context.Background(), 10)
	if err != nil || len(jJobs) != 1 {
		t.Fatalf("FetchJSearch = %d jobs, err=%v", len(jJobs), err)
	}
	jj := jJobs[0].Job
	if !jj.Remote || !strings.Contains(jj.Location, "United Kingdom") || len(jj.Benefits) != 2 || jj.SalaryCurrency != "GBP" {
		t.Fatalf("unexpected JSearch normalized job: %+v", jj)
	}
}

func TestHNParsers(t *testing.T) {
	company, title, location, remote, ok := hnPosting("Open Education / Neon | Senior Frontend Engineer | Utrecht, The Netherlands | HYBRID | DUTCH REQUIRED")
	if !ok || company != "Open Education / Neon" || title != "Senior Frontend Engineer" || remote || !strings.Contains(location, "Utrecht") {
		t.Fatalf("hnPosting = %q %q %q %v %v", company, title, location, remote, ok)
	}
	if _, _, _, _, ok := hnPosting("We are hiring, email us"); ok {
		t.Fatal("a post without a pipe-separated header is not a posting")
	}
	if _, title, _, _, ok := hnPosting("Shayne Co | Onsite Software engineer. Insurance space. ping me @ someone@example.com | Boston, MA"); !ok || title != "Software engineer" {
		t.Fatalf("hnPosting kept the aside: %q %v", title, ok)
	}
	if _, title, _, _, ok := hnPosting("Zed | https://zed.dev/ Zed is a company for developers, by developers. All 3 of our founders have spent years in the trenches | Remote"); ok {
		t.Fatalf("a prose segment is not a title, got %q", title)
	}
	if _, title, _, _, ok := hnPosting("Acme | Sr. Software Engineer | Remote (US)"); !ok || title != "Sr. Software Engineer" {
		t.Fatalf("an abbreviation is not a sentence end, got %q %v", title, ok)
	}
	if _, title, _, _, ok := hnPosting("Acme | Early-Career AI Engineers – Full-Stack, Data Science, Infrastructure/DevOps (10 openings) | NYC"); !ok || title == "" {
		t.Fatalf("a long but real role must survive, got %q %v", title, ok)
	}
	company, title, location, ok = hnJobTitle("Bitmovin (YC S15) Is Hiring Technical Graduates in Denver (Engineering/CS Focus)")
	if !ok || company != "Bitmovin" || title == "" {
		t.Fatalf("hnJobTitle = %q %q %q %v", company, title, location, ok)
	}
	company, title, location, ok = hnJobTitle("Sava Trust (YC F25) Is Hiring a Founding Engineer in NYC")
	if !ok || company != "Sava Trust" || title != "Founding Engineer" || location != "NYC" {
		t.Fatalf("hnJobTitle = %q %q %q %v", company, title, location, ok)
	}
	if _, title, _, ok := hnJobTitle("Hazel (YC W24) Is Hiring"); !ok || title != "Open roles" {
		t.Fatalf("bare hiring title = %q %v", title, ok)
	}
}

func TestSimplifyInternshipRepos(t *testing.T) {
	if got := simplifyInternshipRepos(time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)); got[0] != "Summer2027-Internships" {
		t.Fatalf("November recruits for next summer: %v", got)
	}
	if got := simplifyInternshipRepos(time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)); got[0] != "Summer2026-Internships" {
		t.Fatalf("March recruits for this summer: %v", got)
	}
}

func TestIngestFiltersMarketAndCategories(t *testing.T) {
	withITOnly(t, true)
	jobs := []RawJob{
		{ExternalID: "1", Title: "Backend Engineer", Location: "Austin, TX"},
		{ExternalID: "2", Title: "Frontend Engineer", Location: "Berlin, Germany"},
		{ExternalID: "3", Title: "Account Executive", Location: "New York, NY"},
		{ExternalID: "4", Title: "Data Engineer", Location: "Remote", Remote: true},
		{ExternalID: "5", Title: "Security Engineer", Location: "Remote, USA", Remote: true},
	}

	withSettings(t, Settings{Market: MarketUS}.Normalized())
	kept, stats := applyIngestFilters(append([]RawJob(nil), jobs...), nil)
	if stats.Fetched != 5 || stats.OutOfMarket != 2 || stats.NotTech != 1 || stats.Kept != 2 || len(kept) != 2 {
		t.Fatalf("us market stats = %+v kept = %v", stats, kept)
	}

	withSettings(t, DefaultSettings())
	keptGlobal, statsGlobal := applyIngestFilters(append([]RawJob(nil), jobs...), nil)
	if statsGlobal.Fetched != 5 || statsGlobal.OutOfMarket != 0 || statsGlobal.NotTech != 1 || statsGlobal.Kept != 4 || len(keptGlobal) != 4 {
		t.Fatalf("global default stats = %+v kept = %v", statsGlobal, keptGlobal)
	}

	withSettings(t, Settings{Market: MarketGlobal, RoleCategories: []roles.Category{roles.Backend, roles.Frontend}})
	kept, stats = applyIngestFilters(append([]RawJob(nil), jobs...), nil)
	if stats.OutOfMarket != 0 || stats.Kept != 2 || stats.NotTech != 3 {
		t.Fatalf("global backend+frontend stats = %+v kept = %v", stats, kept)
	}
	for _, job := range kept {
		if job.ExternalID != "1" && job.ExternalID != "2" {
			t.Fatalf("kept %q outside the chosen categories", job.Title)
		}
	}

	kept, _ = applyIngestFilters([]RawJob{{ExternalID: "9", Title: "Recruiter", Location: "Paris, France"}}, map[string]bool{"9": true})
	if len(kept) != 1 {
		t.Fatal("an operator-kept posting survives the tech filter")
	}
}

func TestSettingsNormalized(t *testing.T) {
	s := Settings{Market: "mars", RoleCategories: []roles.Category{roles.AI, "nope", roles.Software, roles.AI}}.Normalized()
	if s.Market != MarketGlobal {
		t.Fatalf("unknown market = %q, want %q", s.Market, MarketGlobal)
	}
	if len(s.RoleCategories) != 2 || s.RoleCategories[0] != roles.Software || s.RoleCategories[1] != roles.AI {
		t.Fatalf("categories = %v", s.RoleCategories)
	}
	if got := (Settings{}).Normalized().RoleCategories; len(got) != len(roles.ITCategories) {
		t.Fatalf("empty categories must read as all: %v", got)
	}
	if DefaultSettings().KeepsCategory(roles.Other) {
		t.Fatal("other is never a kept category")
	}
}

func TestBoardsToDiscover(t *testing.T) {
	withITOnly(t, true)
	withSettings(t, Settings{Market: MarketUS}.Normalized())
	jobs := []CompanyJob{
		{CompanyName: "Acme Inc", Job: RawJob{Title: "Backend Engineer", Location: "Austin, TX", ApplyURL: "https://jobs.lever.co/acme/1"}},
		{CompanyName: "Acme Inc", Job: RawJob{Title: "Frontend Engineer", Location: "Austin, TX", ApplyURL: "https://jobs.lever.co/ACME/2"}},
		{CompanyName: "Shop", Job: RawJob{Title: "Store Manager", Location: "Austin, TX", ApplyURL: "https://boards.greenhouse.io/shop/jobs/3"}},
		{CompanyName: "", Job: RawJob{Title: "Data Engineer", Location: "Remote, USA", Remote: true, ApplyURL: "https://jobs.ashbyhq.com/data-co/4"}},
		{CompanyName: "Paused", Job: RawJob{Title: "Data Engineer", Location: "Austin, TX", ApplyURL: "https://acme.breezy.hr/p/5"}},
		{CompanyName: "Elsewhere", Job: RawJob{Title: "Data Engineer", Location: "Austin, TX", ApplyURL: "https://example.com/careers/6"}},
		{CompanyName: "Berlin Co", Job: RawJob{Title: "Data Engineer", Location: "Berlin, Germany", ApplyURL: "https://jobs.ashbyhq.com/berlin-co/7"}},
	}
	got := boardsToDiscover(jobs, map[string]bool{"breezy": true})
	if len(got) != 2 {
		t.Fatalf("us boards = %+v", got)
	}
	if got[0].ref.Provider != "lever" || got[0].name != "Acme Inc" {
		t.Fatalf("first board = %+v", got[0])
	}
	if got[1].ref.Provider != "ashby" || got[1].name != "Data Co" {
		t.Fatalf("second board = %+v (name falls back to the token)", got[1])
	}

	withSettings(t, DefaultSettings())
	gotGlobal := boardsToDiscover(jobs, map[string]bool{"breezy": true})
	if len(gotGlobal) != 3 {
		t.Fatalf("global boards = %+v, want 3 including Berlin Co", gotGlobal)
	}
}

func TestEnabledSourceDue(t *testing.T) {
	now := time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC)
	never := enabledSource{Interval: time.Hour}
	recent := enabledSource{Interval: 6 * time.Hour, LastPolledAt: now.Add(-time.Hour)}
	hourly := enabledSource{Interval: time.Hour, LastPolledAt: now.Add(-58 * time.Minute)}
	if !never.due(now) || recent.due(now) || !hourly.due(now) {
		t.Fatalf("due: never=%v recent=%v hourly=%v", never.due(now), recent.due(now), hourly.due(now))
	}
}

func TestFeedErrorsNeverCarryKeys(t *testing.T) {
	t.Setenv("ADZUNA_APP_ID", "app-id-1234")
	t.Setenv("ADZUNA_APP_KEY", "secret/key+5678")
	t.Setenv("JOOBLE_API_KEY", "jooble-key-9999")
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusUnauthorized, Body: io.NopCloser(strings.NewReader("{}")), Request: request}, nil
	})}
	t.Cleanup(func() { httpClient = previous })
	for name, fetch := range map[string]aggregatorFetcher{"adzuna": FetchAdzuna, "jooble": FetchJooble} {
		_, err := fetch(context.Background(), 10)
		if err == nil {
			t.Fatalf("%s: want an error for HTTP 401", name)
		}
		message := scrubSecrets(err.Error())
		for _, secret := range []string{"app-id-1234", "secret/key+5678", "secret%2Fkey%2B5678", "jooble-key-9999", "app_key"} {
			if strings.Contains(message, secret) {
				t.Errorf("%s error %q leaks %q", name, message, secret)
			}
		}
	}
	if got := scrubSecrets("GET https://jooble.org/api/jooble-key-9999 failed"); strings.Contains(got, "jooble-key-9999") {
		t.Fatalf("scrubbed = %q", got)
	}
}

func TestStrictPacingOverridesAShorterInterval(t *testing.T) {
	now := time.Date(2026, 11, 10, 12, 0, 0, 0, time.UTC)
	remotive := enabledSource{Source: "remotive", Interval: 15 * time.Minute, LastPolledAt: now.Add(-2 * time.Hour)}
	if remotive.due(now) {
		t.Fatal("Remotive allows a poll every 6 h whatever the configured interval")
	}
	remotive.LastPolledAt = now.Add(-6 * time.Hour)
	if !remotive.due(now) {
		t.Fatal("Remotive is due after 6 h")
	}
}

func TestPersonioRefusesAPageThatIsNotItsFeed(t *testing.T) {
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		body := `<?xml version="1.0"?><html><head><title>Personio</title></head><body><p>Something went wrong</p></body></html>`
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Request: request}, nil
	})}
	t.Cleanup(func() { httpClient = previous })
	jobs, complete, err := FetchBoardListing(context.Background(), "personio", "acme")
	if err == nil || complete || len(jobs) != 0 {
		t.Fatalf("FetchBoardListing = (len=%d, complete=%v, err=%v); an error page must not read as an empty board", len(jobs), complete, err)
	}
}
