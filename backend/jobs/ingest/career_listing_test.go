package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"testing"
)

func TestCompanyDiscoveryReportsUnsupportedHostedPlatform(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		if req.URL.Host == "agency.example" && req.URL.Path == "/" {
			return makeResponse(200, nil, `<a href="https://tenant.oorwin.com/careers/index.html">Careers</a>`), nil
		}
		return makeResponse(404, nil, ""), nil
	})
	_, err := DiscoverCompanyCareerSource(context.Background(), "https://agency.example/")
	var unsupported *UnsupportedCareerPlatformError
	if !errors.As(err, &unsupported) || unsupported.Platform != "Oorwin" || unsupported.Host != "tenant.oorwin.com" {
		t.Fatalf("lost collection gap diagnosis: %v", err)
	}
	lookalike, _ := url.Parse("https://tenant.oorwin.com.evil.example/")
	if unsupportedCareerPlatform(lookalike) != nil {
		t.Fatal("lookalike classified as trusted platform")
	}
}

func TestCareerJSONLDRetainsLiteralDescriptionLines(t *testing.T) {
	broken := "{\"@type\":\"JobPosting\",\"title\":\"Java Developer\",\"description\":\"First line\nSecond line\twith tab\"}"
	jobs := extractJSONLDJobs([]byte(`<script type="application/ld+json">`+broken+`</script>`), "https://agency.example/job/1")
	if len(jobs) != 1 || jobs[0].Title != "Java Developer" {
		t.Fatalf("literal description controls lost job: %+v", jobs)
	}
	var decoded map[string]any
	if err := json.Unmarshal(escapeJSONStringControls([]byte(broken)), &decoded); err != nil || decoded["description"] != "First line\nSecond line\twith tab" {
		t.Fatalf("description changed: %+v %v", decoded, err)
	}
	malformed := `<script type="application/ld+json">{"@type":"JobPosting","title":"Java","description":"unescaped " quote"}</script>`
	if jobs := extractJSONLDJobs([]byte(malformed), "https://agency.example/job/1"); len(jobs) != 0 {
		t.Fatal("structurally malformed JSON was accepted")
	}
}

func TestCareerListingDiscoversDetailsAndRespectsRobots(t *testing.T) {
	requests := map[string]int{}
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		requests[req.URL.String()]++
		switch req.URL.Path {
		case "/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nDisallow: /job/private"), nil
		case "/":
			return makeResponse(200, http.Header{"Etag": {`"listing-v1"`}}, `<a href="/job/123">Java</a><a href="/job/123#apply">Apply</a><a href="/job/private">Private</a><a href="https://other.example/job/456">Other company</a>`), nil
		case "/job/123":
			return makeResponse(200, nil, `<script type="application/ld+json">{"@type":"JobPosting","title":"Java Developer","identifier":"123","employmentType":"CONTRACTOR"}</script>`), nil
		default:
			t.Errorf("unexpected fetch: %s", req.URL)
			return makeResponse(404, nil, ""), nil
		}
	})
	result, err := FetchCareerJSONLDWithCache(context.Background(), "https://agency.example/", "", "")
	if err != nil || len(result.Jobs) != 1 || result.Method != "listing_jsonld" {
		t.Fatalf("listing collection: %+v %v", result, err)
	}
	if result.ETag != "" || result.LastModified != "" || requests["https://agency.example/job/123"] != 1 {
		t.Fatalf("detail caching or duplicate fetch: %+v %+v", result, requests)
	}
}

func TestCareerDetailLinksAreBoundedAndSameOrigin(t *testing.T) {
	base, _ := url.Parse("https://agency.example/")
	links := careerDetailLinks([]byte(`<a href="http://user@agency.example/job/1">bad</a><a href="https://agency.example.evil.test/job/1">bad</a><a href="/job/2">two</a><a href="/job/3">three</a><a href="/job/4">four</a>`), base, 2)
	if len(links) != 2 || links[0].Path != "/job/2" || links[1].Path != "/job/3" {
		t.Fatalf("unsafe or unbounded links: %+v", links)
	}
}

func TestCompanyHomepageFollowsLinkedManatalBoard(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		if req.URL.Path == "/robots.txt" {
			return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
		}
		switch req.URL.Host + req.URL.Path {
		case "agency.example/":
			return makeResponse(200, nil, `<title>Agency</title><a href="https://agency.careers-page.com/">Careers</a>`), nil
		case "agency.careers-page.com/":
			return makeResponse(200, nil, `<a href="/jobs/req-1">Java</a>`), nil
		case "agency.careers-page.com/jobs/req-1":
			return makeResponse(200, nil, `<script type="application/ld+json">{"@type":"JobPosting","title":"Java Contractor","identifier":"req-1"}</script>`), nil
		default:
			return makeResponse(404, nil, ""), nil
		}
	})
	result, err := DiscoverCompanyCareerSource(context.Background(), "https://agency.example/")
	if err != nil || result.BoardToken != "https://agency.careers-page.com/" || result.LiveJobCount != 1 {
		t.Fatalf("hosted listing not discovered: %+v %v", result, err)
	}
	bad, _ := url.Parse("https://agency.careers-page.com.evil.example/")
	if isHostedCareerListing(bad) {
		t.Fatal("lookalike hosted careers domain accepted")
	}
}

func TestCareerLinkedSourcesRefreshWhenLandingPageUnchanged(t *testing.T) {
	for _, mode := range []string{"rss", "sitemap"} {
		t.Run(mode, func(t *testing.T) {
			calls := 0
			stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
				switch req.URL.Path {
				case "/robots.txt":
					return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
				case "/":
					if req.Header.Get("If-None-Match") != "" {
						return makeResponse(304, nil, ""), nil
					}
					body := `<html>Careers</html>`
					if mode == "rss" {
						body = `<link rel="alternate" type="application/rss+xml" href="/feed.xml">`
					}
					return makeResponse(200, http.Header{"Etag": {`"unchanged"`}}, body), nil
				case "/feed.xml":
					calls++
					return makeResponse(200, nil, `<rss version="2.0"><channel><item><title>Java Developer</title><link>https://agency.example/job/1</link><guid>1</guid></item></channel></rss>`), nil
				case "/sitemap.xml":
					return makeResponse(200, nil, `<urlset><url><loc>https://agency.example/job/1</loc></url></urlset>`), nil
				case "/job/1":
					calls++
					return makeResponse(200, nil, `<script type="application/ld+json">{"@type":"JobPosting","title":"Java Developer","identifier":"1"}</script>`), nil
				default:
					return makeResponse(404, nil, ""), nil
				}
			})
			result := ConditionalFetchResult{}
			for pass := 0; pass < 2; pass++ {
				var err error
				result, err = FetchCareerJSONLDWithCache(context.Background(), "https://agency.example/", result.ETag, result.LastModified)
				if err != nil || len(result.Jobs) != 1 || result.NotModified {
					t.Fatalf("pass %d: %+v %v", pass, result, err)
				}
			}
			if calls != 2 {
				t.Fatalf("linked source refreshed %d times, want 2", calls)
			}
		})
	}
}

func TestCompanyPollPersistsCoverageAcrossFailures(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	var id string
	if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_companies(name,slug,ats_provider,board_token) values('Coverage fixture','coverage-state-fixture','career_jsonld','https://agency.example/') returning id::text`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1::uuid`, id) })
	fail := false
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		if fail {
			return makeResponse(503, nil, "unavailable"), nil
		}
		if req.URL.Path == "/robots.txt" {
			return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
		}
		if req.URL.Host == "boards-api.greenhouse.io" {
			return makeResponse(200, nil, `{"jobs":[]}`), nil
		}
		return makeResponse(200, nil, `<script type="application/ld+json">{"@type":"JobPosting","title":"Java Developer","identifier":"1"}</script>`), nil
	})
	assertCoverage := func(want bool) {
		t.Helper()
		var got *bool
		if err := pool.QueryRow(ctx, `select last_listing_complete from linear_job.jobtrace_companies where id=$1::uuid`, id).Scan(&got); err != nil || got == nil || *got != want {
			t.Fatalf("coverage=%v want=%v err=%v", got, want, err)
		}
	}
	if err := ProcessCompany(ctx, db, id, "career_jsonld", "https://agency.example/"); err != nil {
		t.Fatal(err)
	}
	assertCoverage(false)
	if err := ProcessCompany(ctx, db, id, "greenhouse", "coveragefixture"); err != nil {
		t.Fatal(err)
	}
	assertCoverage(true)
	fail = true
	if err := ProcessCompany(ctx, db, id, "greenhouse", "coveragefixture"); err == nil {
		t.Fatal("expected poll failure")
	}
	assertCoverage(true)
}

func TestCareerDiscoveryIgnoresBlogRSSAndFindsVacancies(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
		case "/":
			return makeResponse(200, nil, `<link rel="alternate" type="application/rss+xml" href="/feed/"><a href="/tech-jobs/chicago/contract/java/123">Java Developer</a>`), nil
		case "/feed/":
			return makeResponse(200, nil, `<rss><channel><item><title>How to hire Java Developers</title><link>https://agency.example/blog/java</link><guid>blog1</guid></item></channel></rss>`), nil
		case "/tech-jobs/chicago/contract/java/123":
			return makeResponse(200, nil, `<script type="application/ld+json">{"@type":"JobPosting","title":"Java Developer","identifier":"123"}</script>`), nil
		default:
			return makeResponse(404, nil, ""), nil
		}
	})
	result, err := FetchCareerJSONLDWithCache(context.Background(), "https://agency.example/", "", "")
	if err != nil || len(result.Jobs) != 1 || result.Jobs[0].Title != "Java Developer" || result.Method != "listing_jsonld" {
		t.Fatalf("blog claimed as job coverage: %+v %v", result, err)
	}
}

func TestCompanyHomepageFollowsSprocketsBoard(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		if req.URL.Path == "/robots.txt" {
			return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
		}
		switch req.URL.Host + req.URL.Path {
		case "agency.example/":
			return makeResponse(200, nil, `<a href="https://jobs.sprockets.ai/en-US/agency/jobs">Consultant careers</a>`), nil
		case "jobs.sprockets.ai/en-US/agency/jobs":
			return makeResponse(200, nil, `<script type="application/ld+json">{"@type":"JobPosting","title":"Java Contractor","identifier":"req-1","url":"https://jobs.sprockets.ai/en-US/agency/jobs/req-1"}</script>`), nil
		default:
			return makeResponse(404, nil, ""), nil
		}
	})
	r, e := DiscoverCompanyCareerSource(context.Background(), "https://agency.example/")
	if e != nil || r.BoardToken != "https://jobs.sprockets.ai/en-US/agency/jobs" || r.LiveJobCount != 1 {
		t.Fatalf("hosted board missing: %+v %v", r, e)
	}
	for _, raw := range []string{"https://jobs.sprockets.ai.evil.example/en-US/agency/jobs", "https://jobs.sprockets.ai/en-US/agency/applicant"} {
		u, _ := url.Parse(raw)
		if isHostedCareerListing(u) {
			t.Fatalf("unsafe host or nonlisting route accepted: %s", raw)
		}
	}
}

func TestMotionNavigationDoesNotConsumeDetailBudget(t *testing.T) {
	base, _ := url.Parse("https://motionrecruitment.com/tech-jobs/contract")
	links := careerDetailLinks([]byte(`<a href="/tech-jobs/data-engineering">Category</a><a href="/tech-jobs/contract">Contract</a><a href="/tech-jobs/chicago/contract/java-developer/123">Java Developer</a>`), base, 1)
	if len(links) != 1 || links[0].Path != "/tech-jobs/chicago/contract/java-developer/123" {
		t.Fatalf("navigation displaced job: %+v", links)
	}
}

func TestUnavailableRobotsNeverStartsCollection(t *testing.T) {
	collectors := map[string]func(context.Context) error{
		"website": func(ctx context.Context) error {
			_, e := FetchCareerJSONLDWithCache(ctx, "https://agency.example/", "", "")
			return e
		},
		"discovery": func(ctx context.Context) error {
			_, e := DiscoverCompanyCareerSource(ctx, "https://agency.example/")
			return e
		},
		"oorwin": func(ctx context.Context) error { _, _, e := FetchOorwin(ctx, "agency"); return e },
		"icims":  func(ctx context.Context) error { _, e := FetchICIMS(ctx, "agency"); return e },
		"taleo":  func(ctx context.Context) error { _, e := FetchTaleo(ctx, "agency.taleo.net/ex"); return e },
	}
	for _, status := range []int{403, 429, 503} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			contentRequests := 0
			stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
				if req.URL.Path == "/robots.txt" {
					return makeResponse(status, nil, "unavailable"), nil
				}
				contentRequests++
				return makeResponse(200, nil, `<script type="application/ld+json">{"@type":"JobPosting","title":"Java Engineer"}</script>`), nil
			})
			for name, collect := range collectors {
				if err := collect(context.Background()); err == nil {
					t.Errorf("%s treated policy HTTP %d as permission", name, status)
				}
			}
			if contentRequests != 0 {
				t.Fatalf("fetched %d pages without source policy", contentRequests)
			}
		})
	}
}
