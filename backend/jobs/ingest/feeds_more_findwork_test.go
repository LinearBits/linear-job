package ingest

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestFetchFindworkAcceptsStringAndNumericIDs(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Token test-key" {
			t.Errorf("unexpected Findwork authorization scheme")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"next":null,"results":[
			{"id":"abc123","role":"Engineer","company_name":"Example","url":"https://example.com/a"},
			{"id":456,"role":"Designer","company_name":"Example","url":"https://example.com/b"},
			{"id":"empty-role","role":null,"company_name":"Example","url":"https://example.com/c"}
		]}`))
	}))
	defer server.Close()

	previousBase := findworkBase
	findworkBase = server.URL + "/"
	previousClient := httpClient
	httpClient = server.Client()
	t.Cleanup(func() {
		findworkBase = previousBase
		httpClient = previousClient
	})
	t.Setenv("FINDWORK_API_KEY", "test-key")

	jobs, err := FetchFindwork(context.Background(), 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 2 || jobs[0].Job.ExternalID != "findwork-abc123" || jobs[1].Job.ExternalID != "findwork-456" {
		t.Fatalf("unexpected Findwork IDs: %#v", jobs)
	}
}

func TestIsValidLogoDomainAndRedirectPolicy(t *testing.T) {
	if !isValidLogoDomain("acme-corp.example.com") {
		t.Fatal("valid domain rejected")
	}
	for _, bad := range []string{"", "localhost", "evil.com/path", "evil.com?x=1", "user@evil.com", "../etc/passwd", "evil.com#frag"} {
		if isValidLogoDomain(bad) {
			t.Fatalf("invalid domain accepted: %q", bad)
		}
	}
	req, _ := http.NewRequest(http.MethodGet, "file:///etc/passwd", nil)
	if err := ingestRedirectPolicy(req, nil); err == nil {
		t.Fatal("non-http(s) redirect accepted")
	}
	okReq, _ := http.NewRequest(http.MethodGet, "https://example.com/next", nil)
	if err := ingestRedirectPolicy(okReq, make([]*http.Request, 5)); err == nil {
		t.Fatal("excessive redirects accepted")
	}
}
