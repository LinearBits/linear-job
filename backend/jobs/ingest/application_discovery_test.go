package ingest

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestApplicationDiscoveryCandidate(t *testing.T) {
	for _, raw := range []string{"https://www.linkedin.com/jobs/view/123", "https://devitjobs.com/job/1", "https://user:secret@example.com", "file:///tmp/jobs", "https://indeed.com/viewjob?jk=1"} {
		if got := discoveryCandidate(raw); got != "" {
			t.Errorf("candidate %q accepted as %q", raw, got)
		}
	}
	for _, raw := range []string{"https://jobs.lever.co/acme/123", "https://example.com/careers", "example.com"} {
		if got := discoveryCandidate(raw); got == "" {
			t.Errorf("candidate %q rejected", raw)
		}
	}
	if discoveryRetryDelay(1) != time.Hour || discoveryRetryDelay(100) != 7*24*time.Hour {
		t.Fatal("retry budget not bounded")
	}
}
func TestApplicationDiscoveryRejectsAmbiguousCompanySearch(t *testing.T) {
	for _, results := range []string{
		`{"search":[{"id":"Q1","label":"Unrelated","description":"software company"}]}`,
		`{"search":[{"id":"Q1","label":"Acme","description":"software company"},{"id":"Q2","label":"Acme","description":"manufacturing company"}]}`,
	} {
		t.Run(results, func(t *testing.T) {
			stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
				if !strings.Contains(r.URL.Path, "api.php") {
					t.Fatal("ambiguous match fetched an entity")
				}
				return makeResponse(200, nil, results), nil
			})
			site, err := discoverOfficialWebsite(context.Background(), "Acme")
			if err != nil || site != "" {
				t.Fatalf("got %q %v", site, err)
			}
		})
	}
}

func TestApplicationDiscoveryUsesCompanySiteNotOneJob(t *testing.T) {
	if got := companyDiscoverySeed("https://careers.acme.example/jobs/one?tracking=123"); got != "https://careers.acme.example/" {
		t.Fatalf("single job became a board: %s", got)
	}
	if got := companyDiscoverySeed("https://jobs.lever.co/acme/one"); got != "https://jobs.lever.co/acme/one" {
		t.Fatalf("ATS board identity lost: %s", got)
	}
	if got := companyDiscoverySeed("https://www.linkedin.com/jobs/view/123"); got != "" {
		t.Fatalf("job board treated as employer: %s", got)
	}
}

func TestApplicationDiscoveryPrefersCareersOverHomepageJobSample(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
		case "/":
			return makeResponse(200, nil, `<title>Acme</title><a href="/careers">Careers</a><script type="application/ld+json">{"@type":"JobPosting","title":"Featured Java Engineer","identifier":"one"}</script>`), nil
		case "/careers":
			return makeResponse(200, nil, `<title>Acme Careers</title><script type="application/ld+json">[{"@type":"JobPosting","title":"Java Engineer","identifier":"one"},{"@type":"JobPosting","title":"Backend Engineer","identifier":"two"}]</script>`), nil
		default:
			return makeResponse(404, nil, ""), nil
		}
	})
	result, err := DiscoverCompanyCareerSource(context.Background(), "https://acme.example/")
	if err != nil || result.CareersURL != "https://acme.example/careers" || result.LiveJobCount != 2 {
		t.Fatalf("selected homepage sample: %+v %v", result, err)
	}
}

func TestApplicationDiscoveryExactOfficialWebsite(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
		if strings.Contains(r.URL.Path, "api.php") {
			return makeResponse(200, nil, `{"search":[{"id":"Q1","label":"Acme Corporation","description":"software company"}]}`), nil
		}
		return makeResponse(200, nil, `{"entities":{"Q1":{"claims":{"P856":[{"mainsnak":{"datavalue":{"value":"https://acme.example/","type":"string"}}}]}}}}`), nil
	})
	site, err := discoverOfficialWebsite(context.Background(), "Acme")
	if err != nil || site != "https://acme.example/" {
		t.Fatalf("exact official website: %q %v", site, err)
	}
}
