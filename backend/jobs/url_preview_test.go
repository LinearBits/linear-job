package jobs

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestValidatePreviewURLBlocksUnsafeTargets(t *testing.T) {
	t.Parallel()
	blocked := []string{
		"",
		"ftp://example.com/job",
		"javascript:alert(1)",
		"https://user:pass@example.com/job",
		"http://127.0.0.1/job",
		"http://localhost:8080/job",
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.5/internal",
		"http://192.168.1.10/job",
		"http://[::1]/job",
		"http://internal/job",
		"https://example.com:8443/job",
		"http://0x7f.0.0.1/job",
	}
	for _, raw := range blocked {
		t.Run(raw, func(t *testing.T) {
			t.Parallel()
			if _, err := validatePreviewURL(raw); err == nil {
				t.Fatalf("expected %q to be blocked", raw)
			}
		})
	}
	if _, err := validatePreviewURL("https://jobs.lever.co/example/12345"); err != nil {
		t.Fatalf("expected public https URL to pass: %v", err)
	}
}

func TestParseJobPreviewHTML_JSONLD(t *testing.T) {
	t.Parallel()
	doc := `<!doctype html><html><head>
	<title>Fallback Title</title>
	<script type="application/ld+json">
	{
	  "@context": "https://schema.org",
	  "@graph": [
	    {"@type": "WebPage", "name": "Careers"},
	    {
	      "@type": "JobPosting",
	      "title": "Staff Go Engineer",
	      "hiringOrganization": {"@type": "Organization", "name": "LinearBits"},
	      "jobLocationType": "TELECOMMUTE",
	      "employmentType": ["FULL_TIME"],
	      "datePosted": "2026-12-20",
	      "description": "<p>Build distributed <b>Go</b> APIs.</p>",
	      "baseSalary": {"currency": "USD", "value": {"minValue": 180000, "maxValue": "220,000"}}
	    }
	  ]
	}
	</script></head><body></body></html>`
	got := parseJobPreviewHTML(doc, "https://careers.example.com/jobs/1")
	if got.Source != "jsonld" || got.Title != "Staff Go Engineer" || got.Company != "LinearBits" {
		t.Fatalf("unexpected preview: %+v", got)
	}
	if got.WorkMode != "remote" || got.Location != "Remote" {
		t.Fatalf("unexpected workMode/location: %+v", got)
	}
	if got.SalaryMin == nil || *got.SalaryMin != 180000 || got.SalaryMax == nil || *got.SalaryMax != 220000 || got.SalaryCurrency != "USD" {
		t.Fatalf("unexpected salary: %+v", got)
	}
	if got.DescriptionExcerpt != "Build distributed Go APIs." {
		t.Fatalf("unexpected excerpt: %q", got.DescriptionExcerpt)
	}
}

func TestParseJobPreviewHTML_OpenGraphFallback(t *testing.T) {
	t.Parallel()
	doc := `<html><head>
	<meta property="og:title" content="Product Designer &amp; Researcher">
	<meta property="og:site_name" content="Acme Corp">
	<meta name="description" content="Lead design systems for web &amp; mobile.">
	</head><body></body></html>`
	got := parseJobPreviewHTML(doc, "https://acme.example/roles/design")
	if got.Source != "meta" || got.Title != "Product Designer & Researcher" || got.Company != "Acme Corp" {
		t.Fatalf("unexpected meta preview: %+v", got)
	}
}

func TestFetchURLPreviewRejectsNonHTML(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/pdf")
		_, _ = w.Write([]byte("%PDF-1.4"))
	}))
	t.Cleanup(srv.Close)
	u, err := validatePreviewURL("https://example.com/role")
	if err != nil {
		t.Fatal(err)
	}
	// Swap scheme/host for the test transport by fetching srv directly via parse-safe helper.
	reqClient := srv.Client()
	parsed, _ := u.Parse(srv.URL)
	if _, err := fetchURLPreview(context.Background(), reqClient, parsed); !errors.Is(err, errURLPreviewType) {
		t.Fatalf("err = %v, want errURLPreviewType", err)
	}
}
