package ingest

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

// A feed that fails on a later page keeps the roles it already read and
// returns the page error, so the poll records a partial run instead of a
// clean one.
func TestFeedPageFailureKeepsRolesAndReportsTheError(t *testing.T) {
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(req *http.Request) (*http.Response, error) {
		if req.URL.Query().Get("page") != "0" {
			return &http.Response{StatusCode: http.StatusBadGateway, Body: io.NopCloser(strings.NewReader("bad gateway")), Request: req}, nil
		}
		body := `{"page_count":5,"results":[{"id":7,"name":"Backend Engineer","contents":"<p>Go</p>","publication_date":"2026-12-01T00:00:00Z",` +
			`"refs":{"landing_page":"https://www.themuse.com/jobs/acme/backend-engineer"},"company":{"name":"Acme"},"locations":[{"name":"New York, NY"}]}]}`
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"application/json"}},
			Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
	})}
	t.Cleanup(func() { httpClient = previous })

	jobs, err := FetchTheMuse(context.Background(), 10)
	if len(jobs) != 1 || jobs[0].Job.Title != "Backend Engineer" {
		t.Fatalf("kept roles = %+v", jobs)
	}
	if err == nil || !strings.Contains(err.Error(), "themuse: page 1") {
		t.Fatalf("page error = %v, want the page 1 failure", err)
	}
}
