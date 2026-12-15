package ingest

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func stubPublicDNSAndHTTP(t *testing.T, handler func(req *http.Request) (*http.Response, error)) {
	t.Helper()
	prevLookup := lookupPublicIPs
	prevHTTP := httpClient
	lookupPublicIPs = func(ctx context.Context, host string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	}
	httpClient = &http.Client{Transport: fixtureRoundTripper(handler)}
	t.Cleanup(func() {
		lookupPublicIPs = prevLookup
		httpClient = prevHTTP
	})
}

func makeResponse(status int, header http.Header, body string) *http.Response {
	if header == nil {
		header = make(http.Header)
	}
	return &http.Response{
		StatusCode: status,
		Header:     header,
		Body:       io.NopCloser(bytes.NewBufferString(body)),
	}
}

func TestDiscoverCompanyCareerSourceEmbeddedATSFromHomepage(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		switch req.URL.Host + req.URL.Path {
		case "www.allstate.com/":
			return makeResponse(200, nil, `<html><head><title>Allstate Insurance | Official Site</title></head><body><a href="/careers">Careers</a></body></html>`), nil
		case "www.allstate.com/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /\n"), nil
		case "www.allstate.com/careers":
			return makeResponse(200, nil, `<html><body><iframe src="https://boards.greenhouse.io/embed/job_board?for=allstate"></iframe></body></html>`), nil
		case "boards-api.greenhouse.io/v1/boards/allstate/jobs":
			return makeResponse(200, nil, `{"jobs":[{"id":101,"title":"Senior Software Engineer","absolute_url":"https://boards.greenhouse.io/allstate/jobs/101","location":{"name":"Chicago, IL"},"updated_at":"2026-11-10T10:00:00Z","content":"<p>Go and Kubernetes</p>"}]}`), nil
		default:
			return makeResponse(404, nil, "not found"), nil
		}
	})

	res, err := DiscoverCompanyCareerSource(context.Background(), "https://www.allstate.com/")
	if err != nil {
		t.Fatalf("DiscoverCompanyCareerSource error: %v", err)
	}
	if res.Provider != "greenhouse" || res.BoardToken != "allstate" {
		t.Fatalf("got (%s, %s), want (greenhouse, allstate)", res.Provider, res.BoardToken)
	}
	if res.Method != "embedded_ats" {
		t.Fatalf("method = %q, want embedded_ats", res.Method)
	}
	if res.LiveJobCount != 1 {
		t.Fatalf("LiveJobCount = %d, want 1", res.LiveJobCount)
	}
}

func TestFetchCareerJSONLDWithCacheRefreshesSitemap(t *testing.T) {
	var sawIfNoneMatch string
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		key := req.URL.Host + req.URL.Path
		switch key {
		case "careers.acme.com/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /\nSitemap: https://careers.acme.com/sitemap.xml\n"), nil
		case "careers.acme.com/jobs":
			h := make(http.Header)
			h.Set("ETag", `"v1"`)
			h.Set("Last-Modified", "Wed, 11 Nov 2026 00:00:00 GMT")
			if inm := req.Header.Get("If-None-Match"); inm != "" {
				sawIfNoneMatch = inm
				return makeResponse(304, h, ""), nil
			}
			return makeResponse(200, h, `<html><body><h1>Careers at Acme</h1></body></html>`), nil
		case "careers.acme.com/sitemap.xml":
			return makeResponse(200, nil, `<?xml version="1.0" encoding="UTF-8"?><urlset><url><loc>https://careers.acme.com/jobs/staff-backend-1</loc></url><url><loc>https://careers.acme.com/about</loc></url></urlset>`), nil
		case "careers.acme.com/jobs/staff-backend-1":
			return makeResponse(200, nil, `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Staff Backend Engineer","identifier":{"value":"req-42"},"datePosted":"2026-11-10","jobLocationType":"TELECOMMUTE","baseSalary":{"currency":"USD","value":{"minValue":180000,"maxValue":220000,"unitText":"YEAR"}}}</script></head></html>`), nil
		default:
			return makeResponse(404, nil, ""), nil
		}
	})

	first, err := FetchCareerJSONLDWithCache(context.Background(), "https://careers.acme.com/jobs", "", "")
	if err != nil {
		t.Fatalf("first fetch failed: %v", err)
	}
	if first.NotModified || len(first.Jobs) != 1 || first.ETag != "" || first.LastModified != "" {
		t.Fatalf("unexpected first result: %+v", first)
	}
	if first.Jobs[0].SalaryMin != 180000 || !first.Jobs[0].Remote {
		t.Fatalf("expected salary 180000 and remote=true, got %+v", first.Jobs[0])
	}

	second, err := FetchCareerJSONLDWithCache(context.Background(), "https://careers.acme.com/jobs", first.ETag, first.LastModified)
	if err != nil {
		t.Fatalf("conditional fetch failed: %v", err)
	}
	if second.NotModified || len(second.Jobs) != 1 || sawIfNoneMatch != "" {
		t.Fatalf("sitemap must refresh independently of landing page: %+v (header=%q)", second, sawIfNoneMatch)
	}
}

func TestFetchICIMSRespectsRobotsDisallowAndParsesJSONLD(t *testing.T) {
	t.Run("robots disallow", func(t *testing.T) {
		stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
			if req.URL.Path == "/robots.txt" {
				return makeResponse(200, nil, "User-agent: *\nDisallow: /\n"), nil
			}
			t.Fatalf("unexpected non-robots request %s", req.URL.String())
			return nil, nil
		})
		_, err := FetchICIMS(context.Background(), "careers-acme.icims.com")
		if err == nil || !strings.Contains(err.Error(), "robots.txt") {
			t.Fatalf("expected robots refusal, got %v", err)
		}
	})

	t.Run("allowed detail links", func(t *testing.T) {
		stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
			switch req.URL.Path {
			case "/robots.txt":
				return makeResponse(200, nil, "User-agent: *\nAllow: /jobs\n"), nil
			case "/jobs/search":
				return makeResponse(200, nil, `<a class="iCIMS_Anchor" href="/jobs/9912/platform-engineer/job">Platform Engineer</a>`), nil
			case "/jobs/9912/platform-engineer/job":
				return makeResponse(200, nil, `<script type="application/ld+json">{"@type":"JobPosting","title":"Platform Engineer","identifier":{"value":"9912"},"jobLocation":{"address":{"addressLocality":"Austin","addressRegion":"TX","addressCountry":"US"}}}</script>`), nil
			default:
				return makeResponse(404, nil, ""), nil
			}
		})
		jobs, err := FetchICIMS(context.Background(), "careers-acme.icims.com")
		if err != nil {
			t.Fatalf("FetchICIMS error: %v", err)
		}
		if len(jobs) != 1 || jobs[0].Title != "Platform Engineer" {
			t.Fatalf("unexpected iCIMS jobs: %+v", jobs)
		}
	})
}

func TestFetchPhenomAndTaleoAndParseATSURLs(t *testing.T) {
	ref, ok := ParseATSBoardURL("https://allstate.taleo.net/careersection/ex/jobsearch.ftl")
	if !ok || ref.Provider != "taleo" || ref.Token != "allstate.taleo.net/ex" {
		t.Fatalf("ParseATSBoardURL taleo = (%+v, %v)", ref, ok)
	}
	icimsRef, ok := ParseATSBoardURL("https://careers-acme.icims.com/jobs/search")
	if !ok || icimsRef.Provider != "icims" || icimsRef.Token != "careers-acme.icims.com" {
		t.Fatalf("ParseATSBoardURL icims = (%+v, %v)", icimsRef, ok)
	}

	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		switch req.URL.Host + req.URL.Path {
		case "allstate.taleo.net/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /\n"), nil
		case "allstate.taleo.net/careersection/ex/jobsearch.ftl":
			if req.URL.Query().Get("rss") == "true" {
				return makeResponse(200, nil, `<rss><channel><item><guid>taleo-1</guid><title>Cloud Security Engineer</title><link>https://allstate.taleo.net/careersection/ex/jobdetail.ftl?job=1</link><category>Engineering</category></item></channel></rss>`), nil
			}
			return makeResponse(200, nil, `<html></html>`), nil
		case "careers.phenom-acme.com/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /\n"), nil
		case "careers.phenom-acme.com/":
			return makeResponse(200, nil, `<html><script>phApp.ddo = {"eagerLoadRefineSearch":{"data":{"jobs":[{"title":"Site Reliability Engineer","reqId":"REQ-7","location":"Remote - US","jobSlug":"sre-7"}]}}};</script></html>`), nil
		default:
			return makeResponse(404, nil, ""), nil
		}
	})

	taleoJobs, err := FetchTaleo(context.Background(), "allstate.taleo.net/ex")
	if err != nil || len(taleoJobs) != 1 || taleoJobs[0].Title != "Cloud Security Engineer" {
		t.Fatalf("FetchTaleo = (%+v, %v)", taleoJobs, err)
	}
	phenomJobs, err := FetchPhenom(context.Background(), "https://careers.phenom-acme.com/")
	if err != nil || len(phenomJobs) != 1 || phenomJobs[0].Title != "Site Reliability Engineer" {
		t.Fatalf("FetchPhenom = (%+v, %v)", phenomJobs, err)
	}
}

func TestValidatePublicCareerURLBlocksPrivateTargets(t *testing.T) {
	prev := lookupPublicIPs
	lookupPublicIPs = func(ctx context.Context, host string) ([]net.IPAddr, error) {
		if host == "internal.acme.com" {
			return []net.IPAddr{{IP: net.ParseIP("10.0.0.5")}}, nil
		}
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	}
	t.Cleanup(func() { lookupPublicIPs = prev })

	for _, bad := range []string{
		"http://localhost/careers",
		"http://127.0.0.1/careers",
		"http://169.254.169.254/latest/meta-data",
		"https://internal.acme.com/careers",
	} {
		if _, err := validatePublicCareerURL(context.Background(), bad); err == nil {
			t.Errorf("expected SSRF rejection for %q", bad)
		}
	}
}

func TestExtractEmbeddedATSRefsJSONEscapedURLs(t *testing.T) {
	pageURL, _ := url.Parse("https://www.allstate.com/careers")
	body := []byte(`<script id="__NEXT_DATA__" type="application/json">{"boardUrl":"https:\/\/allstate.wd5.myworkdayjobs.com\u002Fallstate_careers"}</script>`)
	refs := extractEmbeddedATSRefs(body, pageURL)
	if len(refs) == 0 || refs[0].Provider != "workday" || refs[0].Token != "allstate.wd5/allstate_careers" {
		t.Fatalf("expected workday ref from JSON-escaped script, got %+v", refs)
	}
}

func TestSameRegistrableBrandRespectsMultiPartSuffixes(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{
		{"jobs.hays.co.uk", "www.acme.co.uk", false},
		{"careers.acme.co.uk", "www.acme.co.uk", true},
		{"jobs.acme.com", "acme.com", true},
		{"acme.com", "other.com", false},
		{"shop.acme.com.au", "careers.acme.com.au", true},
	}
	for _, tc := range cases {
		if got := sameRegistrableBrand(tc.a, tc.b); got != tc.want {
			t.Errorf("sameRegistrableBrand(%q, %q) = %v, want %v", tc.a, tc.b, got, tc.want)
		}
	}
}
