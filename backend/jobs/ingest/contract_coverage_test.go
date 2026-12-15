package ingest

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestContractPostingLabels(t *testing.T) {
	for _, tc := range []struct{ hint, title, description, want string }{
		{"", "Senior Java Full Stack Developer", "Position Type: Contract\nInterview Mode: In-person", "contract"},
		{"", "Golang Developer", "Duration: 12+ Months Contract", "contract"},
		{"", "Python Developer", "Job Type: Part-Time (20 hours/week)", "part_time"},
		{"", "Java Developer (Fixed-Term)", "", "temporary"},
		{"", "Full Stack Developer", "Job Type: Temporary", "temporary"},
		{"C2C", "Java Developer", "", "contract"},
		{"Full-time and Contractor", "Java Technical Lead", "", "contract"},
		{"Part-time, Contract", "Java Developer", "", "contract"},
		{"1099", "Python Developer", "", "contract"},
		{"", "Engineer", "Benefits for full-time and part-time employees. Work on contract management software.", ""},
		{"", "Engineer", "This is not a contract role.", ""},
		{"", "Engineer", "Review a customer's contract type: contractor agreements.", ""},
		{"FullTime", "Engineer", "Support temporary assignments for clients.", "full_time"},
		{"FullTime", "Java Software Engineer - Contract to Hire", "", "contract"},
		{"FullTime", "Sr. Java Developer", "Type: Contract-to-hire", "contract"},
		{"FullTime", "Contract Manager", "Manage vendor contracts.", "full_time"},
		{"FullTime", "Part-Time Java Developer: Impactful Tools", "", "part_time"},
		{"FullTime", "Golang Developer", "6-month W2 contract, then conversion to full-time", "contract"},
		{"FullTime", "Java Backend Developer", "This is a 06+months contract opportunity.", "contract"},
		{"FullTime", "Senior Full Stack Developer", "ANTICIPATED START DATE: Immediate- contract position through 7/17/2027", "contract"},
		{"FullTime", "Java Developer", "Collaborate with part-time employees.", "full_time"},
		{"FullTime", "Engineer", "This is not a contract role. Previous experience: 6 months contract work.", "full_time"},
	} {
		if got := DeriveEmploymentType(tc.hint, tc.title, tc.description); got != tc.want {
			t.Errorf("%q / %q: got %q, want %q", tc.title, tc.description, got, tc.want)
		}
	}
}

func TestJSearchCursorAndContractFilters(t *testing.T) {
	t.Setenv("JSEARCH_MAX_PAGES", "5")
	t.Setenv("JSEARCH_API_KEY", "fixture-key")
	t.Setenv("JSEARCH_QUERY", "Java developer;Golang developer")
	t.Setenv("JSEARCH_COUNTRY", "us")
	t.Setenv("JSEARCH_DATE_POSTED", "month")
	t.Setenv("JSEARCH_EMPLOYMENT_TYPES", "CONTRACTOR, PARTTIME")
	previous := httpClient
	t.Cleanup(func() { httpClient = previous })
	calls := 0
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(req *http.Request) (*http.Response, error) {
		calls++
		q := req.URL.Query()
		if req.URL.Path != "/search-v2" || q.Get("page") != "" || q.Get("date_posted") != "month" || q.Get("employment_types") != "CONTRACTOR,PARTTIME" || q.Get("country") != "us" {
			t.Fatalf("unexpected request: %s", req.URL)
		}
		if req.Header.Get("X-RapidAPI-Key") != "fixture-key" {
			t.Fatal("missing authentication")
		}
		id := q.Get("query") + q.Get("cursor")
		body := fmt.Sprintf(`{"status":"OK","data":{"cursor":"next","jobs":[{"job_id":%q,"employer_name":"Acme","job_title":"Java Developer","job_apply_link":"https://example.com/job","job_employment_type":"CONTRACTOR"}]}}`, id)
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
	})}
	jobs, err := FetchJSearch(context.Background(), 10)
	if err != nil || len(jobs) != 4 || calls != 4 {
		t.Fatalf("jobs=%d calls=%d err=%v; expected two pages per query and repeated-cursor stop", len(jobs), calls, err)
	}
	calls = 0
	t.Setenv("JSEARCH_MAX_PAGES", "1")
	jobs, err = FetchJSearch(context.Background(), 10)
	if err != nil || len(jobs) != 2 || calls != 2 {
		t.Fatalf("page budget: jobs=%d calls=%d err=%v", len(jobs), calls, err)
	}
	calls = 0
	jobs, err = FetchJSearch(context.Background(), 1)
	if err != nil || len(jobs) != 1 || calls != 1 {
		t.Fatalf("cap: jobs=%d calls=%d err=%v", len(jobs), calls, err)
	}
	t.Setenv("JSEARCH_DATE_POSTED", "invalid")
	if _, err := FetchJSearch(context.Background(), 1); err == nil {
		t.Fatal("invalid date filter must fail")
	}
}

func TestMetaSearchPageLimit(t *testing.T) {
	for _, value := range []string{"0", "6", "no", "-1"} {
		t.Setenv("JSEARCH_MAX_PAGES", value)
		if _, err := metaSearchPageLimit("JSEARCH_MAX_PAGES"); err == nil {
			t.Fatalf("accepted invalid page budget %q", value)
		}
	}
	t.Setenv("JSEARCH_MAX_PAGES", "")
	if pages, err := metaSearchPageLimit("JSEARCH_MAX_PAGES"); err != nil || pages != 5 {
		t.Fatalf("default pages=%d err=%v", pages, err)
	}
}

func TestSerpAPIPageBudget(t *testing.T) {
	t.Setenv("SERPAPI_API_KEY", "fixture-key")
	t.Setenv("SERPAPI_QUERY", "Java contract;Python contract")
	t.Setenv("SERPAPI_MAX_PAGES", "1")
	previous := httpClient
	t.Cleanup(func() { httpClient = previous })
	calls := 0
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(req *http.Request) (*http.Response, error) {
		calls++
		body := fmt.Sprintf(`{"jobs_results":[{"job_id":%q,"title":"Developer","company_name":"Acme","apply_options":[{"link":"https://example.com/job"}]}],"serpapi_pagination":{"next_page_token":"next"}}`, req.URL.Query().Get("q"))
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
	})}
	jobs, err := FetchSerpAPI(context.Background(), 10)
	if err != nil || len(jobs) != 2 || calls != 2 {
		t.Fatalf("jobs=%d calls=%d err=%v", len(jobs), calls, err)
	}
}
