package ingest

import (
	"context"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
)

type fixtureRoundTripper func(*http.Request) (*http.Response, error)

func (fn fixtureRoundTripper) RoundTrip(request *http.Request) (*http.Response, error) {
	return fn(request)
}

func useSourceFixture(t *testing.T, expectedURLPart, fixture, contentType string) {
	t.Helper()
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		if !strings.Contains(request.URL.String(), expectedURLPart) {
			t.Fatalf("request URL %q does not contain %q", request.URL.String(), expectedURLPart)
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{contentType}},
			Body:       io.NopCloser(strings.NewReader(fixture)),
			Request:    request,
		}, nil
	})}
	t.Cleanup(func() { httpClient = previous })
}

func TestNormalizeRemoteOKAnnualSalary(t *testing.T) {
	tests := []struct {
		name  string
		value float64
		want  int
	}{
		{name: "zero", value: 0, want: 0},
		{name: "below shorthand floor", value: 9, want: 9},
		{name: "shorthand floor", value: 10, want: 10_000},
		{name: "fractional shorthand", value: 55.5, want: 55_500},
		{name: "shorthand ceiling", value: 999, want: 999_000},
		{name: "outside shorthand ceiling", value: 1000, want: 1000},
		{name: "below annual floor", value: 9999, want: 9999},
		{name: "annual floor", value: 10_000, want: 10_000},
		{name: "already annual", value: 175_000, want: 175_000},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := normalizeRemoteOKAnnualSalary(test.value); got != test.want {
				t.Fatalf("normalizeRemoteOKAnnualSalary(%v) = %d, want %d", test.value, got, test.want)
			}
		})
	}
}

func TestAggregatorAdaptersNormalizePublicFeeds(t *testing.T) {
	tests := []struct {
		name        string
		urlPart     string
		content     string
		contentType string
		fetch       func(context.Context) ([]CompanyJob, error)
		company     string
		title       string
		remote      bool
		salaryMin   int
		salaryMax   int
		currency    string
		salaryUnit  string
	}{
		{
			name: "arbeitnow", urlPart: "arbeitnow.com/api/job-board-api", contentType: "application/json",
			content: `{"data":[{"slug":"a-1","company_name":"Acme","title":"Platform Engineer","description":"<p>Build systems</p>","remote":true,"url":"https://example.com/a-1","tags":["Engineering"],"location":"Berlin","created_at":1784600000}]}`,
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchArbeitnow(ctx, 10) },
			company: "Acme", title: "Platform Engineer", remote: true,
		},
		{
			name: "jobicy", urlPart: "jobicy.com/api/v2/remote-jobs", contentType: "application/json",
			content: `{"jobs":[{"id":7,"url":"https://example.com/j-7","jobTitle":"Product Designer","companyName":"Orbit","companyLogo":"https://example.com/logo.png","jobGeo":"Worldwide","jobIndustry":["Design"],"jobDescription":"<p>Design products</p>","pubDate":"2026-07-20T10:00:00Z","salaryMin":120000,"salaryMax":150000,"salaryCurrency":"USD","salaryPeriod":"yearly"}]}`,
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchJobicy(ctx, 10) },
			company: "Orbit", title: "Product Designer", remote: true,
			salaryMin: 120000, salaryMax: 150000, currency: "USD", salaryUnit: "yearly",
		},
		{
			name: "remoteok", urlPart: "remoteok.com/api", contentType: "application/json",
			content: `[{"legal":"notice"},{"id":"r-9","company":"Nova","company_logo":"https://example.com/nova.png","position":"Backend Engineer","description":"<p>Own APIs</p>","location":"USA","tags":["Go","USA"],"url":"https://example.com/r-9","date":"2026-07-20T09:00:00Z","salary_min":55,"salary_max":70}]`,
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchRemoteOK(ctx, 10) },
			company: "Nova", title: "Backend Engineer", remote: true,
			salaryMin: 55_000, salaryMax: 70_000, currency: "USD", salaryUnit: "year",
		},
		{
			name: "usajobs", urlPart: "data.usajobs.gov/api/search", contentType: "application/json",
			content: `{"SearchResult":{"SearchResultCount":1,"SearchResultCountAll":1,"SearchResultItems":[{"MatchedObjectId":"fj-1","MatchedObjectDescriptor":{"PositionID":"fj-1","PositionTitle":"IT Specialist","PositionURI":"https://www.usajobs.gov/job/1","ApplyURI":["https://www.usajobs.gov/job/1"],"PositionLocationDisplay":"Washington, DC","OrganizationName":"Department of Commerce","DepartmentName":"Commerce","PublicationStartDate":"2026-07-20","UserArea":{"Details":{"JobSummary":"<p>Build federal systems</p>"}}}}]}}`,
			fetch: func(ctx context.Context) ([]CompanyJob, error) {
				t.Setenv("USAJOBS_API_KEY", "test-key")
				t.Setenv("USAJOBS_USER_AGENT", "test@example.com")
				return FetchUSAJOBS(ctx, 10)
			},
			company: "Department of Commerce", title: "IT Specialist", remote: false,
		},
		{
			name: "himalayas", urlPart: "himalayas.app/jobs/api", contentType: "application/json",
			content: `{"jobs":[{"title":"Data Engineer","companyName":"Peak","companyLogo":"https://example.com/peak.png","locationRestrictions":["US","Canada"],"categories":["Data"],"description":"<p>Build pipelines</p>","applicationLink":"https://example.com/h-2","guid":"h-2","pubDate":1784600000,"minSalary":165564,"maxSalary":188089.2,"currency":"USD","salaryPeriod":"annual"}]}`,
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchHimalayas(ctx, 10) },
			company: "Peak", title: "Data Engineer", remote: true,
			salaryMin: 165564, salaryMax: 188089, currency: "USD", salaryUnit: "annual",
		},
		{
			name: "we work remotely", urlPart: "weworkremotely.com/", contentType: "application/rss+xml",
			content: `<rss xmlns:media="http://search.yahoo.com/mrss"><channel><item><media:content url="https://example.com/wwr.png"/><title>Atlas: Product Manager</title><region>Anywhere</region><country>US</country><category>Product</category><description>&lt;p&gt;Lead product&lt;/p&gt;</description><pubDate>Tue, 21 Jul 2026 15:00:47 +0000</pubDate><guid>wwr-1</guid><link>https://example.com/wwr-1</link></item></channel></rss>`,
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchWeWorkRemotely(ctx, 10) },
			company: "Atlas", title: "Product Manager", remote: true,
		},
		{
			name: "remotely", urlPart: "tryremotely.com/api/v1", contentType: "application/json",
			content: `{"jobs":[{"title":"Security Engineer","mainCategory":"Security","companyName":"Guard","companyLogo":"https://example.com/guard.png","workModel":"Remote","locations":["EMEA"],"description":"<p>Protect systems</p>","pubDate":1784600000,"applicationLink":"https://example.com/t-1","guid":"t-1"}]}`,
			fetch:   func(ctx context.Context) ([]CompanyJob, error) { return FetchRemotely(ctx, 10) },
			company: "Guard", title: "Security Engineer", remote: true,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			useSourceFixture(t, test.urlPart, test.content, test.contentType)
			jobs, err := test.fetch(context.Background())
			if err != nil {
				t.Fatalf("fetch: %v", err)
			}
			if len(jobs) != 1 {
				t.Fatalf("jobs = %d, want 1", len(jobs))
			}
			job := jobs[0]
			if job.CompanyName != test.company || job.Job.Title != test.title || job.Job.Remote != test.remote {
				t.Fatalf("normalized job = %#v", job)
			}
			if job.Job.ExternalID == "" || job.Job.ApplyURL == "" || job.Job.Description == "" || job.Job.ContentHash == "" || job.Job.PostedAt.IsZero() {
				t.Fatalf("normalized job missing canonical fields: %#v", job.Job)
			}
			if job.Job.SalaryMin != test.salaryMin || job.Job.SalaryMax != test.salaryMax ||
				job.Job.SalaryCurrency != test.currency || job.Job.SalaryUnit != test.salaryUnit {
				t.Fatalf("normalized salary = %d-%d %s/%s, want %d-%d %s/%s",
					job.Job.SalaryMin, job.Job.SalaryMax, job.Job.SalaryCurrency, job.Job.SalaryUnit,
					test.salaryMin, test.salaryMax, test.currency, test.salaryUnit)
			}
			if test.salaryMin > 0 || test.salaryMax > 0 {
				comp, ok := compRangeForRawJob(job.Job)
				if !ok || comp.Min != test.salaryMin || comp.Max != test.salaryMax ||
					comp.Currency != test.currency || comp.Unit != "year" {
					t.Fatalf("persistence-ready structured salary = %+v, ok=%v", comp, ok)
				}
				wantAnnualMax := test.salaryMax
				if wantAnnualMax == 0 {
					wantAnnualMax = test.salaryMin
				}
				if annualizedMax(comp) != wantAnnualMax {
					t.Fatalf("annualized max = %d, want %d", annualizedMax(comp), wantAnnualMax)
				}
			}
		})
	}
}

func TestAggregatorCatalog(t *testing.T) {
	if len(aggregatorSources) != len(aggregatorRegistry) {
		t.Fatalf("aggregator source count = %d, registry = %d", len(aggregatorSources), len(aggregatorRegistry))
	}
	seen := map[string]bool{}
	for _, source := range aggregatorSources {
		if seen[source] {
			t.Errorf("aggregator source %q listed twice", source)
		}
		seen[source] = true
		if !aggregatorSourceImplemented(source) {
			t.Errorf("aggregator source %q has no client", source)
		}
		if IsATSProvider(source) {
			t.Errorf("aggregator source %q collides with an ATS provider", source)
		}
	}
	for _, unknown := range []string{"", "linkedin", "indeed", "greenhouse"} {
		if AggregatorSourceAllowed(unknown) {
			t.Errorf("unknown aggregator %q should not be pollable", unknown)
		}
	}
}

func TestLiveAggregatorSources(t *testing.T) {
	if os.Getenv("LIVE_JOB_SOURCE_TEST") != "1" {
		t.Skip("LIVE_JOB_SOURCE_TEST not enabled")
	}
	for _, source := range aggregatorSources {
		t.Run(source, func(t *testing.T) {
			if missing := MissingSourceCredentials(source); len(missing) > 0 {
				t.Skipf("needs %v", missing)
			}
			jobs, err := FetchAggregator(context.Background(), source, 2)
			if err != nil {
				t.Fatalf("live fetch: %v", err)
			}
			if len(jobs) == 0 {
				t.Fatal("live fetch returned no jobs")
			}
			for _, job := range jobs {
				if job.CompanyName == "" || job.Job.Title == "" || job.Job.ExternalID == "" || job.Job.ApplyURL == "" {
					t.Fatalf("live job missing canonical fields: %#v", job)
				}
			}
		})
	}
}

func TestATSAdaptersNormalizePublicBoards(t *testing.T) {
	tests := []struct {
		name    string
		urlPart string
		content string
		fetch   func(context.Context) ([]RawJob, error)
		title   string
		remote  bool
	}{
		{
			name: "greenhouse", urlPart: "boards-api.greenhouse.io/v1/boards/acme/jobs?content=true",
			content: `{"jobs":[{"id":1,"title":"Frontend Engineer","absolute_url":"https://example.com/g-1","content":"&lt;p&gt;Build UI&lt;/p&gt;","first_published":"2026-07-20T10:00:00Z","location":{"name":"Remote"},"departments":[{"name":"Engineering"}]}]}`,
			fetch:   func(ctx context.Context) ([]RawJob, error) { return FetchGreenhouse(ctx, "acme") }, title: "Frontend Engineer", remote: true,
		},
		{
			name: "lever", urlPart: "api.lever.co/v0/postings/acme?mode=json",
			content: `[{"id":"l-1","text":"Staff Engineer","hostedUrl":"https://example.com/l-1","descriptionPlain":"Build platforms","createdAt":1784600000000,"categories":{"department":"Engineering","location":"New York","workplaceType":"hybrid"}}]`,
			fetch:   func(ctx context.Context) ([]RawJob, error) { return FetchLever(ctx, "acme") }, title: "Staff Engineer", remote: false,
		},
		{
			name: "ashby", urlPart: "api.ashbyhq.com/posting-api/job-board/acme",
			content: `{"jobs":[{"id":"as-1","title":"ML Engineer","location":"Remote","department":"AI","isRemote":true,"isListed":true,"jobUrl":"https://example.com/as-1","publishedAt":"2026-07-20T10:00:00Z","descriptionPlain":"Build models"}]}`,
			fetch:   func(ctx context.Context) ([]RawJob, error) { return FetchAshby(ctx, "acme") }, title: "ML Engineer", remote: true,
		},
		{
			name: "workable", urlPart: "workable.com/api/accounts/acme?details=true",
			content: `{"jobs":[{"title":"QA Engineer","code":"w-1","shortcode":"qa-1","country":"US","state":"TX","city":"Austin","department":"Quality","telecommuting":false,"published_on":"2026-07-20","application_url":"https://example.com/w-1","description":"<p>Own quality</p>","workplace_type":"hybrid"}]}`,
			fetch:   func(ctx context.Context) ([]RawJob, error) { return FetchWorkable(ctx, "acme") }, title: "QA Engineer", remote: false,
		},
		{
			name: "recruitee", urlPart: "acme.recruitee.com/api/offers/",
			content: `{"offers":[{"id":22,"guid":"rec-22","title":"Product Engineer","department":"Product","location":"Rotterdam, Netherlands","remote":false,"hybrid":true,"careers_url":"https://acme.recruitee.com/o/product-engineer","careers_apply_url":"https://acme.recruitee.com/o/product-engineer/c/new","description":"<p>Build product</p>","requirements":"<p>Ship safely</p>","published_at":"2026-07-20 10:00:00 UTC"}]}`,
			fetch:   func(ctx context.Context) ([]RawJob, error) { return FetchRecruitee(ctx, "acme") }, title: "Product Engineer", remote: false,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			useSourceFixture(t, test.urlPart, test.content, "application/json")
			jobs, err := test.fetch(context.Background())
			if err != nil {
				t.Fatalf("fetch: %v", err)
			}
			if len(jobs) != 1 {
				t.Fatalf("jobs = %d, want 1", len(jobs))
			}
			job := jobs[0]
			if job.Title != test.title || job.Remote != test.remote {
				t.Fatalf("normalized job = %#v", job)
			}
			if job.ExternalID == "" || job.ApplyURL == "" || job.Description == "" || job.ContentHash == "" || job.PostedAt.IsZero() {
				t.Fatalf("normalized job missing canonical fields: %#v", job)
			}
		})
	}
}

func TestLiveATSAdapters(t *testing.T) {
	if os.Getenv("LIVE_JOB_SOURCE_TEST") != "1" {
		t.Skip("LIVE_JOB_SOURCE_TEST not enabled")
	}
	tests := []struct {
		provider string
		token    string
	}{
		{provider: "greenhouse", token: "stripe"},
		{provider: "lever", token: "palantir"},
		{provider: "ashby", token: "notion"},
		{provider: "workable", token: "sumble-inc"},
		{provider: "recruitee", token: "aihr"},
		{provider: "workday", token: "nvidia.wd5/NVIDIAExternalCareerSite"},
		{provider: "rippling", token: "rippling"},
		{provider: "gem", token: "gem"},
		{provider: "breezy", token: "breezy"},
		{provider: "personio", token: "personio-gmbh"},
	}
	for _, test := range tests {
		t.Run(test.provider, func(t *testing.T) {
			jobs, err := FetchBoard(context.Background(), test.provider, test.token)
			if err != nil {
				t.Fatalf("live fetch: %v", err)
			}
			if len(jobs) == 0 {
				t.Fatal("live fetch returned no jobs")
			}
			job := jobs[0]
			if job.Title == "" || job.ExternalID == "" || job.ApplyURL == "" {
				t.Fatalf("live job missing canonical fields: %#v", job)
			}
		})
	}
}

// FetchBoard dispatches to the right ATS by provider string and returns the
// board's listing (see FetchBoardListing for whether it is complete).
func FetchBoard(ctx context.Context, atsProvider, boardToken string) ([]RawJob, error) {
	jobs, _, err := FetchBoardListing(ctx, atsProvider, boardToken)
	return jobs, err
}
