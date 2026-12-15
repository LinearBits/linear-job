package ingest

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestUnavailablePublicJobFeeds(t *testing.T) {
	for _, tc := range []struct {
		source string
		host   string
		path   string
	}{
		{"themuse", "www.themuse.com", "/api/public/jobs"},
		{"builtin", "builtin.com", "/api/jobs"},
		{"fourdayweek", "4dayweek.io", "/api/v2/jobs"},
	} {
		t.Run(tc.source, func(t *testing.T) {
			previous := httpClient
			t.Cleanup(func() { httpClient = previous })
			status, calls := http.StatusNotFound, 0
			httpClient = &http.Client{Transport: fixtureRoundTripper(func(req *http.Request) (*http.Response, error) {
				calls++
				if req.Method != http.MethodGet || req.URL.Scheme != "https" || req.URL.Host != tc.host || req.URL.Path != tc.path {
					t.Fatalf("unexpected request to %s", req.URL)
				}
				return &http.Response{StatusCode: status, Request: req, Body: io.NopCloser(strings.NewReader("untrusted body"))}, nil
			})}
			for _, code := range []int{http.StatusNotFound, http.StatusForbidden, http.StatusServiceUnavailable} {
				status, calls = code, 0
				jobs, err := FetchAggregator(context.Background(), tc.source, 1)
				if calls != 1 || len(jobs) != 0 || err == nil {
					t.Fatalf("HTTP %d gave %d calls, %d jobs and error %v", code, calls, len(jobs), err)
				}
				message := err.Error()
				if !strings.Contains(message, tc.source) || strings.Contains(message, "untrusted body") {
					t.Errorf("unexpected diagnostic %q", message)
				}
				if strings.Contains(message, "Disable this source") != (code == http.StatusNotFound) {
					t.Errorf("incorrect operator guidance for HTTP %d: %s", code, message)
				}
				if code == http.StatusNotFound && !strings.Contains(message, "HTTP 404") {
					t.Errorf("missing upstream status: %s", message)
				}
			}
		})
	}
}

func TestFourDayWeekPublicAPI(t *testing.T) {
	previous := httpClient
	t.Cleanup(func() { httpClient = previous })
	const first = `{"id":"abc","title":"A &amp; B","company":{"name":"CalmCo"},"locations":[{"country":"Canada"},{"country":"Canada"}],"url":"https://4dayweek.io/job/abc","posted_at":"2026-01-12T12:00:00Z"}`
	const second = `{"id":"def","title":"Second","company":{"name":"Other"},"url":"https://4dayweek.io/job/def","posted_at":"2026-01-11T12:00:00Z"}`
	calls := 0
	later := `{"data":[` + first + `,` + second + `],"has_more":true}`
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(r *http.Request) (*http.Response, error) {
		calls++
		q := r.URL.Query()
		if q.Get("limit") != "2" || q.Get("category") != "engineering" || q.Get("work_arrangement") != "remote" || q.Get("schedule") != "4_day_week" {
			t.Fatalf("unexpected query %s", r.URL)
		}
		body := later
		if calls == 1 && q.Get("page") == "1" {
			body = `{"data":[{"id":"bad","title":"unsafe","company":{"name":"Example"},"url":"https://example.org/job/link"},` + first + `],"has_more":true}`
		} else if calls != 2 || q.Get("page") != "2" {
			t.Fatalf("unexpected page %s", r.URL)
		}
		return &http.Response{StatusCode: http.StatusOK, Request: r, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	jobs, err := FetchFourDayWeek(context.Background(), 2)
	if err != nil || len(jobs) != 2 || calls != 2 || jobs[0].Job.ExternalID != "4dw-abc" || jobs[1].Job.ExternalID != "4dw-def" {
		t.Fatalf("page merge %v %v", jobs, err)
	}
	job := jobs[0]
	if job.CompanyName != "CalmCo" || job.Job.Title != "A & B" || job.Job.Location != "Remote (Canada)" || !job.Job.Remote {
		t.Fatalf("bad normalized job %+v", job)
	}
	later = `{"error":"temporarily unavailable"}`
	calls = 0
	jobs, err = FetchFourDayWeek(context.Background(), 2)
	if err == nil || len(jobs) != 1 || jobs[0].Job.ExternalID != "4dw-abc" {
		t.Fatalf("partial page %v %v", jobs, err)
	}
}
