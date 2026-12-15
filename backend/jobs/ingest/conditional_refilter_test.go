package ingest

import (
	"context"
	"net/http"
	"testing"
	"time"
)

// A career page that answers 304 must still be filtered again after the
// operator changes the market, and the roles the new market drops must stop
// being refreshed by later 304s so they can expire.
func TestUnchangedCareerPageIsRefilteredAfterTheMarketChanges(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		companyID = "e8c00000-0000-4000-8000-0000000000f1"
		pageURL   = "https://careers.refilter-review.com/jobs"
	)
	previous := CurrentSettings()
	t.Cleanup(func() { SetSettings(previous) })
	cleanup := func() {
		_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_companies where id = $1::uuid`, companyID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values ($1::uuid, 'Refilter', 'refilter-review', 'career_jsonld', $2)`, companyID, pageURL); err != nil {
		t.Fatal(err)
	}
	page := `<html><head><script type="application/ld+json">[
 {"@context":"https://schema.org","@type":"JobPosting","title":"Backend Engineer","identifier":{"value":"rf-us"},"url":"https://careers.refilter-review.com/jobs/rf-us","jobLocation":{"address":{"addressLocality":"Austin","addressRegion":"TX","addressCountry":"US"}}},
 {"@context":"https://schema.org","@type":"JobPosting","title":"Backend Engineer","identifier":{"value":"rf-de"},"url":"https://careers.refilter-review.com/jobs/rf-de","jobLocation":{"address":{"addressLocality":"Berlin","addressCountry":"Germany"}}}
]</script></head><body></body></html>`
	var conditional, full int
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /\n"), nil
		case "/jobs":
			h := make(http.Header)
			h.Set("ETag", `"page-v1"`)
			if req.Header.Get("If-None-Match") == `"page-v1"` {
				conditional++
				return makeResponse(304, h, ""), nil
			}
			full++
			return makeResponse(200, h, page), nil
		}
		return makeResponse(404, nil, ""), nil
	})
	status := func(externalID string) (string, time.Time) {
		t.Helper()
		var st string
		var seen time.Time
		if err := pool.QueryRow(ctx, `select status, last_seen_at from linear_job.jobtrace_jobs where company_id = $1::uuid and external_id = $2`, companyID, externalID).Scan(&st, &seen); err != nil {
			t.Fatalf("read %s: %v", externalID, err)
		}
		return st, seen
	}

	SetSettings(Settings{Market: MarketGlobal})
	if err := ProcessCompany(ctx, db, companyID, "career_jsonld", pageURL); err != nil {
		t.Fatal(err)
	}
	if st, _ := status("rf-de"); st != "active" || full != 1 {
		t.Fatalf("global market: Berlin role %s after %d full fetches", st, full)
	}

	SetSettings(Settings{Market: MarketUS})
	if err := ProcessCompany(ctx, db, companyID, "career_jsonld", pageURL); err != nil {
		t.Fatal(err)
	}
	if full != 2 || conditional != 0 {
		t.Fatalf("after the market change: %d full and %d conditional fetches, want the page fetched and filtered again", full, conditional)
	}

	// Two days pass; the page is unchanged and answers 304 from now on.
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_jobs set last_seen_at = last_seen_at - interval '48 hours' where company_id = $1::uuid`, companyID); err != nil {
		t.Fatal(err)
	}
	fingerprint := ingestFilterFingerprint()
	validators := func() listingValidators {
		t.Helper()
		var etag, lastMod string
		if err := pool.QueryRow(ctx, `select http_etag, http_last_modified from linear_job.jobtrace_companies where id = $1::uuid`, companyID).Scan(&etag, &lastMod); err != nil {
			t.Fatal(err)
		}
		return readListingValidators(fingerprint, etag, lastMod)
	}
	listed := validators()
	if listed.etag != `"page-v1"` || listed.listedAt.IsZero() {
		t.Fatalf("stored validators = %+v, want the page ETag stamped with its listing time", listed)
	}
	listedAt := listed.listedAt.Add(-48 * time.Hour)
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_companies set http_etag = $2, last_polled_at = last_polled_at - interval '48 hours' where id = $1::uuid`,
		companyID, storedValidator(fingerprint, listedAt, listed.etag)); err != nil {
		t.Fatal(err)
	}
	if err := ProcessCompany(ctx, db, companyID, "career_jsonld", pageURL); err != nil {
		t.Fatal(err)
	}
	if conditional != 1 {
		t.Fatalf("conditional fetches = %d, want the unchanged page answered with 304", conditional)
	}
	_, usSeen := status("rf-us")
	deStatus, deSeen := status("rf-de")
	if time.Since(usSeen) > time.Hour {
		t.Fatalf("the listed US role was not refreshed by the 304 (last seen %s)", usSeen)
	}
	var deHidden bool
	if err := pool.QueryRow(ctx, `select hidden from linear_job.jobtrace_jobs where company_id = $1::uuid and external_id = 'rf-de'`, companyID).Scan(&deHidden); err != nil {
		t.Fatal(err)
	}
	if deStatus != "active" || !deHidden || time.Since(deSeen) > time.Hour {
		t.Fatalf("the Berlin role should remain hidden while the source confirms it is active: status=%s hidden=%t last seen=%s", deStatus, deHidden, deSeen)
	}
	if got := validators().listedAt; !got.Equal(listedAt) {
		t.Fatalf("the 304 moved the listing stamp to %s, want it kept at %s", got, listedAt)
	}

	// A second 304 within the hour rewrites nothing, and still knows the listing.
	if err := ProcessCompany(ctx, db, companyID, "career_jsonld", pageURL); err != nil {
		t.Fatal(err)
	}
	if _, again := status("rf-us"); conditional != 2 || !again.Equal(usSeen) {
		t.Fatalf("second 304: %d conditional fetches, US role last seen %s (was %s); want no rewrite inside the hour", conditional, again, usSeen)
	}
}
