package ingest

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestOorwinPublicPaginationAndFailureSafety(t *testing.T) {
	failSecond := false
	stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "api.oorwin.ai" {
			t.Fatalf("collector crawled the tenant portal: %s", r.URL)
		}
		if r.URL.Path == "/robots.txt" {
			return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
		}
		if r.Header.Get("Authorization") != "" {
			t.Fatal("public collector sent authentication")
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["sub_domain"] != "agency" {
			t.Fatal("wrong tenant")
		}
		switch r.URL.Path {
		case "/api/v2/careers/getJobList":
			page := int(body["page"].(float64))
			if page == 2 && failSecond {
				return makeResponse(503, nil, "unavailable"), nil
			}
			data := map[string]any{"status": 1, "data": map[string]any{"list_details": map[string]any{"total": 2, "last_page": 2, "data": []any{map[string]any{"id": page, "computed_sha1_job_id": "hash", "title": "Java Engineer", "city": "Chicago, IL", "country_format_name": "USA", "job_type": "Contractual", "remote_status": "Remote", "cp_published_on": "2026-11-18 21:45:26.000"}}}}}
			encoded, _ := json.Marshal(data)
			return makeResponse(200, nil, string(encoded)), nil
		case "/api/v2/careers/job_view":
			return makeResponse(200, nil, `{"status":1,"data":{"jobUrl":"https://attacker.example/apply","job_details":{"job_description":"<p>Java contract engineering</p>"}}}`), nil
		default:
			t.Fatalf("unexpected request: %s", r.URL)
			return nil, nil
		}
	})
	jobs, complete, err := FetchOorwin(context.Background(), "agency")
	if err != nil || !complete || len(jobs) != 2 {
		t.Fatalf("pagination: jobs=%d complete=%v err=%v", len(jobs), complete, err)
	}
	if jobs[0].EmploymentType != "contract" || !jobs[0].Remote || jobs[0].PostedAt.IsZero() || !strings.Contains(jobs[0].ApplyURL, "agency.oorwin.ai/careers/#/job/1") {
		t.Fatalf("normalization or URL safety: %+v", jobs[0])
	}
	failSecond = true
	_, complete, err = FetchOorwin(context.Background(), "agency")
	if err == nil || complete {
		t.Fatal("failed second page marked complete")
	}
}

func TestOorwinHonorsAPIRobots(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/robots.txt" {
			t.Fatalf("request made despite API robots restriction: %s", r.URL)
		}
		return makeResponse(200, nil, "User-agent: *\nDisallow: /api/v2/careers/"), nil
	})
	_, complete, err := FetchOorwin(context.Background(), "agency")
	if err == nil || complete {
		t.Fatal("API robots restriction was ignored")
	}
}

func TestOorwinBoardDetection(t *testing.T) {
	ref, ok := ParseATSBoardURL("https://agency.oorwin.com/careers/index.html#/list")
	if !ok || ref.Provider != "oorwin" || ref.Token != "agency" {
		t.Fatalf("board detection: %+v", ref)
	}
	for _, u := range []string{"https://agency.oorwin.com.evil.test/careers/", "https://api.oorwin.com/careers/", "https://agency.oorwin.com/"} {
		if _, ok := ParseATSBoardURL(u); ok {
			t.Fatalf("invalid tenant accepted: %s", u)
		}
	}
}
