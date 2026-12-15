package ingest

import (
	"html"
	"net/http"
	"testing"
)

func TestYCJobsReadsPublicListingWithoutFollowingApplyLinks(t *testing.T) {
	const apply = "https://account.ycombinator.com/authenticate?continue=https%3A%2F%2Fwww.workatastartup.com%2Fapplication"
	const data = `{"props":{"jobs":[
		{"id":3,"title":"Invalid","companyName":"Sample","applyUrl":"https://account.ycombinator.com/authenticate?continue=https://other.example/"},
		{"id":4,"title":"Infrastructure Engineer","companyName":"Sample Labs","roleType":"Engineering","jobType":"full_time","location":"Remote","applyUrl":"` + apply + `"},
		{"id":4,"title":"Duplicate","companyName":"Sample Labs","applyUrl":"https://www.workatastartup.com/jobs/4"},
		{"id":5,"title":"Designer","companyName":"Example","applyUrl":"https://www.workatastartup.com/jobs/5"}
	]}}`
	requests := 0
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		requests++
		switch req.URL.String() {
		case "https://www.workatastartup.com/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /jobs"), nil
		case "https://www.workatastartup.com/jobs":
			return makeResponse(200, nil, `<div data-page="`+html.EscapeString(data)+`"></div>`), nil
		default:
			t.Fatalf("unexpected request to %s", req.URL)
			return nil, nil
		}
	})
	jobs, err := FetchAggregator(t.Context(), "yc_jobs", 2)
	if err != nil || len(jobs) != 2 || requests != 2 {
		t.Fatalf("unexpected listing: %d jobs in %d requests, err=%v", len(jobs), requests, err)
	}
	first := jobs[0].Job
	if jobs[0].CompanyName != "Sample Labs" || first.ExternalID != "yc-4" || first.Title != "Infrastructure Engineer" ||
		first.ApplyURL != apply || first.Department != "Engineering" || !first.Remote || jobs[1].Job.ExternalID != "yc-5" {
		t.Fatalf("incorrect public jobs: %+v", jobs)
	}
}

func TestYCJobsRejectsCorruptListingsAndRetainsJSONLD(t *testing.T) {
	for _, data := range []string{`<div data-page='{'>`, `<div data-page='{"props":{"jobs":[{"id":10,"companyName":"Bad","title":"Bad","applyUrl":"javascript:void(0)"}]}}'>`} {
		if _, found, err := parseYCPage([]byte(data)); !found || err == nil {
			t.Fatalf("invalid listing accepted: %s", data)
		}
	}
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /jobs"), nil
		case "/jobs":
			return makeResponse(200, nil, `<script type="application/ld+json">{"@type":"JobPosting","identifier":"42","title":"Engineer"}</script>`), nil
		default:
			t.Fatalf("unexpected request to %s", req.URL)
			return nil, nil
		}
	})
	jobs, err := FetchYCJobs(t.Context(), 1)
	if err != nil || len(jobs) != 1 || jobs[0].Job.ExternalID != "yc-42" {
		t.Fatalf("JSON-LD fallback = %+v, err=%v", jobs, err)
	}
}
