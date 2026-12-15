package ingest

import (
	"slices"
	"testing"
)

func jsonLDPage(scripts ...string) []byte {
	page := "<html><head>"
	for _, s := range scripts {
		page += `<script type="application/ld+json">` + s + `</script>`
	}
	return []byte(page + "</head></html>")
}

func jsonLDIDs(page []byte, pageURL string) []string {
	var ids []string
	for _, j := range extractJSONLDJobs(page, pageURL) {
		ids = append(ids, j.ExternalID)
	}
	return ids
}

// A posting keeps its id when the page around it changes, so a re-crawl
// updates it instead of adding a copy.
func TestJSONLDPostingIDsSurviveAChangedPage(t *testing.T) {
	const listing = "https://acme.example/careers?utm_source=feed"
	backend := `{"@type":"JobPosting","title":"Backend Engineer","jobLocation":{"@type":"Place","address":{"addressLocality":"Berlin"}}}`
	data := `{"@type":"JobPosting","title":"Data Engineer"}`
	before := jsonLDIDs(jsonLDPage(backend, data), listing)
	after := jsonLDIDs(jsonLDPage(`{"@type":"Organization","name":"Acme"}`, `{"@type":"BreadcrumbList"}`, backend, data), listing)
	want := []string{"acme.example/careers#backend-engineer@berlin", "acme.example/careers#data-engineer"}
	if !slices.Equal(before, want) || !slices.Equal(after, want) {
		t.Fatalf("ids before=%q after=%q, want %q", before, after, want)
	}

	// The same title and place twice on one page stay two postings.
	twice := jsonLDIDs(jsonLDPage(data, data), listing)
	if !slices.Equal(twice, []string{"acme.example/careers#data-engineer", "acme.example/careers#data-engineer~2"}) {
		t.Fatalf("repeated postings = %q", twice)
	}
}

func TestJSONLDPostingIDsUseIdentifierThenURL(t *testing.T) {
	page := jsonLDPage(`[` +
		`{"@type":"JobPosting","title":"SRE","identifier":{"@type":"PropertyValue","name":"Acme","value":"REQ-9"}},` +
		`{"@type":"JobPosting","title":"Designer","url":"/jobs/42?gclid=x"},` +
		`{"@type":"JobPosting","title":"Analyst","url":"https://www.acme.example/jobs/43/"}]`)
	got := jsonLDIDs(page, "https://acme.example/careers")
	if want := []string{"REQ-9", "acme.example/jobs/42", "acme.example/jobs/43"}; !slices.Equal(got, want) {
		t.Fatalf("ids = %q, want %q", got, want)
	}

	// A detail page with one posting is that page.
	detail := jsonLDIDs(jsonLDPage(`{"@type":"JobPosting","title":"Platform Engineer"}`), "https://acme.example/jobs/7#apply")
	if !slices.Equal(detail, []string{"acme.example/jobs/7"}) {
		t.Fatalf("detail id = %q", detail)
	}
}

func TestJSONLDPostingApplyURLsResolveAgainstListing(t *testing.T) {
	page := jsonLDPage(`[` +
		`{"@type":"JobPosting","title":"SRE","identifier":"REQ-9","url":"jobs/9#apply"},` +
		`{"@type":"JobPosting","title":"Designer","url":"/jobs/42?tracking=abc&gclid=x"},` +
		`{"@type":"JobPosting","title":"Analyst","url":"https://apply.acme.example/openings/43"}]`)
	jobs := extractJSONLDJobs(page, "https://acme.example/careers/")
	want := []string{
		"https://acme.example/careers/jobs/9#apply",
		"https://acme.example/jobs/42?tracking=abc&gclid=x",
		"https://apply.acme.example/openings/43",
	}
	got := make([]string, 0, len(jobs))
	for _, job := range jobs {
		got = append(got, job.ApplyURL)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("apply URLs = %q, want %q", got, want)
	}
}

func TestJSONLDPostingApplyURLFallsBackToTheSourcePage(t *testing.T) {
	const pageURL = "https://acme.example/careers/"
	page := jsonLDPage(`[` +
		`{"@type":"JobPosting","title":"Malformed URL","identifier":"1","url":"/jobs/%zz"},` +
		`{"@type":"JobPosting","title":"Unsupported URL","identifier":"2","url":"mailto:jobs@acme.example"},` +
		`{"@type":"JobPosting","title":"Credentialed URL","identifier":"3","url":"https://user@acme.example/jobs/3"},` +
		`{"@type":"JobPosting","title":"External board","identifier":"4","url":"//apply.example/job/4"}]`)
	jobs := extractJSONLDJobs(page, pageURL)
	var got []string
	for _, job := range jobs {
		got = append(got, job.ApplyURL)
	}
	want := []string{pageURL, pageURL, pageURL, "https://apply.example/job/4"}
	if !slices.Equal(got, want) {
		t.Fatalf("apply URLs = %q, want %q", got, want)
	}
	if jobs := extractJSONLDJobs(page, "invalid source"); len(jobs) != 0 {
		t.Fatalf("without a usable apply URL or source page, got %d postings", len(jobs))
	}
}
