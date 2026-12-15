package ingest

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

// Titles as python.org's feed writes them: "<role>, <company>", where the
// role may carry commas and parentheses of its own.
func TestPythonJobTitle(t *testing.T) {
	for _, tc := range []struct{ raw, title, company, location string }{
		{"Junior / Mid-level Python Developer, Pandalogic", "Junior / Mid-level Python Developer", "Pandalogic", ""},
		{"Backend Engineer, Data Pipelines, Adanos Software GmbH", "Backend Engineer, Data Pipelines", "Adanos Software GmbH", ""},
		{"Software Developer Intern (Python / Full-Stack), Nestack Technologies Pvt Ltd", "Software Developer Intern (Python / Full-Stack)", "Nestack Technologies Pvt Ltd", ""},
		{"Research Scientist, Coordinated Networks & Information Integrity, TGScope", "Research Scientist, Coordinated Networks & Information Integrity", "TGScope", ""},
		{"Senior Engineer, Acme, Inc.", "Senior Engineer", "Acme, Inc.", ""},
		{"Python Engineer, PyCo (Remote)", "Python Engineer", "PyCo", "Remote"},
		{"Python Developer", "Python Developer", "Python Community", ""},
		{"  ", "", "Python Community", ""},
	} {
		title, company, location := pythonJobTitle(tc.raw)
		if title != tc.title || company != tc.company || location != tc.location {
			t.Errorf("pythonJobTitle(%q) = %q, %q, %q; want %q, %q, %q", tc.raw, title, company, location, tc.title, tc.company, tc.location)
		}
	}
}

func TestPythonJobDescriptionTakesTheLocationLine(t *testing.T) {
	location, body := pythonJobDescription("Berlin, Berlin, Germany\n<p>Own the data pipeline.</p>")
	if location != "Berlin, Berlin, Germany" || body != "<p>Own the data pipeline.</p>" {
		t.Fatalf("location=%q body=%q", location, body)
	}
	if location, body := pythonJobDescription("Django and Postgres"); location != "" || body != "Django and Postgres" {
		t.Fatalf("plain body read as a location: %q %q", location, body)
	}
}

func TestFetchPythonJobsReadsTheFeedFormat(t *testing.T) {
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(req *http.Request) (*http.Response, error) {
		body := `<rss><channel><item><title>Software Developer Intern (Python / Full-Stack), Nestack Technologies Pvt Ltd</title>` +
			`<link>https://www.python.org/jobs/8239/</link><guid>https://www.python.org/jobs/8239/</guid>` +
			`<description>Hyderabad, Telangana, India&#10;&lt;p&gt;Build Django services.&lt;/p&gt;</description></item></channel></rss>`
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"application/rss+xml"}},
			Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
	})}
	t.Cleanup(func() { httpClient = previous })

	jobs, err := FetchPythonJobs(context.Background(), 10)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("jobs=%+v err=%v", jobs, err)
	}
	got := jobs[0]
	if got.CompanyName != "Nestack Technologies Pvt Ltd" || got.Job.Title != "Software Developer Intern (Python / Full-Stack)" ||
		!strings.Contains(got.Job.Location, "Hyderabad") || strings.Contains(got.Job.Description, "Hyderabad") ||
		!strings.Contains(got.Job.Description, "Build Django services.") {
		t.Fatalf("company=%q title=%q location=%q description=%q", got.CompanyName, got.Job.Title, got.Job.Location, got.Job.Description)
	}
}
