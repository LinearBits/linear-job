// Package ingest — company-logo enrichment.
//
// Every tracked company should surface a real logo for the board's big
// company-logo cards, but aggregator feeds only carry a logo some of the time
// and curated ATS boards carry none. This file resolves a best-effort domain
// for a company and fetches a logo for it from free logo/favicon providers,
// returning the validated image bytes so the worker can self-host them (the
// stored logo_url points at our own /api/jobs/companies/{id}/logo endpoint, so
// end users never hotlink a third party). All writes go through the guarded,
// upgrade-only SetJobtraceCompanyLogo query, so a logo is only ever added where
// one is missing (or was a low-confidence guess) — a real logo is never blanked
// or downgraded. Network I/O here never runs inside a DB transaction.
package ingest

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// logoDomainDenylist holds hosts that are ATS/aggregator/shortener infrastructure
// rather than an employer's own domain. A domain parsed out of a job's apply URL
// is rejected if it (or its registrable parent) is in here, because a logo for
// "boards.greenhouse.io" is the ATS's logo, not the hiring company's.
var logoDomainDenylist = map[string]bool{
	"greenhouse.io":        true,
	"boards.greenhouse.io": true,
	"lever.co":             true,
	"jobs.lever.co":        true,
	"ashbyhq.com":          true,
	"jobs.ashbyhq.com":     true,
	"arbeitnow.com":        true,
	"jobicy.com":           true,
	"remoteok.com":         true,
	"remoteok.io":          true,
	"himalayas.app":        true,
	"weworkremotely.com":   true,
	"tryremotely.com":      true,
	"usajobs.gov":          true,
	"www.usajobs.gov":      true,
	"data.usajobs.gov":     true,
	"recruitee.com":        true,
	"myworkdayjobs.com":    true,
	"oraclecloud.com":      true,
	"eightfold.ai":         true,
	"smartrecruiters.com":  true,
	"workable.com":         true,
	"rippling.com":         true,
	"gem.com":              true,
	"breezy.hr":            true,
	"personio.de":          true,
	"personio.com":         true,
	"bamboohr.com":         true,
	"remotive.com":         true,
	"workingnomads.com":    true,
	"ycombinator.com":      true,
	"simplify.jobs":        true,
	"landing.jobs":         true,
	"jobspresso.co":        true,
	"adzuna.com":           true,
	"adzuna.co.uk":         true,
	"jooble.org":           true,
	"reed.co.uk":           true,
	"findwork.dev":         true,
	"google.com":           true,
	"bit.ly":               true,
	"t.co":                 true,
	// Shared apply hosts: one registrable domain serves thousands of
	// employers ("peraton.icims.com", "chewy.wd5.myworkdaysite.com").
	"icims.com":          true,
	"myworkdaysite.com":  true,
	"applytojob.com":     true,
	"theresumator.com":   true,
	"paylocity.com":      true,
	"jibeapply.com":      true,
	"avature.net":        true,
	"taleo.net":          true,
	"successfactors.com": true,
	"successfactors.eu":  true,
	"sapsf.com":          true,
	"jobvite.com":        true,
	"ultipro.com":        true,
	"ukg.net":            true,
	"adp.com":            true,
	"dayforcehcm.com":    true,
	"brassring.com":      true,
	"phenompeople.com":   true,
	"csod.com":           true,
	"paycomonline.net":   true,
	"paycor.com":         true,
	"applicantpro.com":   true,
	"isolvedhire.com":    true,
	"hrmdirect.com":      true,
	"governmentjobs.com": true,
	"teamtailor.com":     true,
	"pinpointhq.com":     true,
	"zohorecruit.com":    true,
	"trakstar.com":       true,
	"wellfound.com":      true,
	"linkedin.com":       true,
	"indeed.com":         true,
	"ziprecruiter.com":   true,
	"glassdoor.com":      true,
	"github.com":         true,
	"notion.site":        true,
	"typeform.com":       true,
	"forms.gle":          true,
}

var nonAlnumRe = regexp.MustCompile(`[^a-z0-9]+`)

// resolveDomain derives the best company domain to look a logo up against, with
// a confidence tier:
//   - "high":   the company already has an explicit domain on file.
//   - "medium": a registrable domain parsed from a real posting's apply URL
//     (rejected when it's ATS/aggregator infrastructure — see the denylist).
//   - "guess":  a "{slug}.com" fallback built from the company name.
func resolveDomain(domainField, companyName, sampleApplyURL string) (domain string, confidence string) {
	if d := strings.ToLower(strings.TrimSpace(domainField)); d != "" {
		return d, "high"
	}
	if raw := strings.TrimSpace(sampleApplyURL); raw != "" {
		if u, err := url.Parse(raw); err == nil {
			host := strings.ToLower(strings.TrimPrefix(u.Hostname(), "www."))
			if reg := registrableDomain(host); reg != "" &&
				!logoDomainDenylist[reg] && !logoDomainDenylist[host] {
				return reg, "medium"
			}
		}
	}
	if slug := slugifyForDomain(companyName); slug != "" {
		return slug + ".com", "guess"
	}
	return "", "guess"
}

// registrableDomain reduces a hostname to its last two labels. This is a naive
// heuristic: it's wrong for multi-part public suffixes (e.g. "acme.co.uk"
// collapses to "co.uk"), but a proper eTLD+1 needs the full public-suffix list,
// which is overkill for best-effort logo lookups. The denylist catches the
// infrastructure hosts that matter most.
// multiPartPublicSuffixes holds common 2-label public suffixes so eTLD+1 extraction
// does not collapse hosts like "jobs.acme.co.uk" into "co.uk".
var multiPartPublicSuffixes = map[string]bool{
	"co.uk": true, "org.uk": true, "gov.uk": true, "ac.uk": true, "me.uk": true, "net.uk": true,
	"com.au": true, "net.au": true, "org.au": true, "edu.au": true, "gov.au": true,
	"co.jp": true, "ne.jp": true, "or.jp": true, "ac.jp": true, "go.jp": true,
	"co.nz": true, "org.nz": true, "net.nz": true, "govt.nz": true, "ac.nz": true,
	"co.za": true, "org.za": true, "gov.za": true,
	"com.br": true, "org.br": true, "net.br": true, "gov.br": true,
	"com.mx": true, "org.mx": true, "gob.mx": true,
	"com.sg": true, "org.sg": true, "edu.sg": true, "gov.sg": true,
	"com.hk": true, "org.hk": true, "edu.hk": true, "gov.hk": true,
	"co.in": true, "org.in": true, "net.in": true, "gov.in": true, "ac.in": true,
	"co.il": true, "org.il": true, "ac.il": true,
	"com.tr": true, "co.kr": true, "com.tw": true, "com.cn": true, "com.ar": true, "com.pl": true,
	"co.id": true, "or.id": true, "com.my": true, "com.ph": true, "com.vn": true, "co.th": true,
}

func registrableDomain(host string) string {
	host = strings.ToLower(strings.TrimSpace(host))
	host = strings.TrimPrefix(host, "www.")
	if i := strings.IndexByte(host, ':'); i >= 0 {
		host = host[:i]
	}
	host = strings.TrimSuffix(host, ".")
	labels := strings.Split(host, ".")
	if len(labels) < 2 {
		return ""
	}
	lastTwo := strings.Join(labels[len(labels)-2:], ".")
	if multiPartPublicSuffixes[lastTwo] {
		if len(labels) < 3 {
			return ""
		}
		return strings.Join(labels[len(labels)-3:], ".")
	}
	return lastTwo
}

// slugifyForDomain compacts a company name into a bare domain label: lowercase,
// legal suffix (Inc/LLC/…) dropped, all non-alphanumerics removed. "Acme Corp"
// becomes "acme" → the caller appends ".com".
func slugifyForDomain(name string) string {
	n := strings.ToLower(strings.TrimSpace(name))
	n = legalSuffixRe.ReplaceAllString(n, "")
	n = nonAlnumRe.ReplaceAllString(n, "")
	return n
}

// placeholderLogoHashes is the set of SHA-256 hex digests (lowercase, no
// separators — matching fmt "%x") of known provider "miss" placeholder images.
// The Google favicon service serves a generic globe and DuckDuckGo serves a
// blank/default icon when they have no real favicon for a domain; both are
// valid image/* payloads well over the size floor, so without this check a fake
// logo could be self-hosted for a company that has none.
//
// Derived 2026-07-19 by fetching each provider for a definitely-nonexistent
// domain (stable across several nonexistent .invalid/.com domains):
//   - https://www.google.com/s2/favicons?domain=nonexistent-brand-xyzzy-do-not-exist.invalid&sz=128
//   - https://icons.duckduckgo.com/ip3/nonexistent-brand-xyzzy-do-not-exist.invalid.ico
//
// Under current provider behavior a miss also comes back non-200 (already
// rejected by fetchBytesLimit's status check), so this is defense-in-depth: if a
// provider regresses to returning its placeholder body with HTTP 200, the hash
// match still keeps it out. The image/* + >512-byte checks remain as backstops.
var placeholderLogoHashes = map[string]bool{
	"59bfe9bc385ad69f50793ce4a53397316d7a875a7148a63c16df9b674c6cda64": true, // google s2/favicons generic globe
	"e5db88ea2322863ca17817b99d60006c625a31cff0dad49cf05d3c6d16a75c17": true, // duckduckgo ip3 blank/default icon
}

// fetchLogo tries the free logo/favicon providers in preference order and
// returns the first whose response passes validateImage, along with a source
// tag recording which provider it came from and the validated image bytes +
// content type so the caller can self-host them (validateImage already fetched
// the bytes — they are threaded through here rather than fetched a second time).
func isValidLogoDomain(domain string) bool {
	if domain == "" || len(domain) > 253 || strings.HasPrefix(domain, ".") || strings.HasSuffix(domain, ".") {
		return false
	}
	if !strings.Contains(domain, ".") {
		return false
	}
	for _, r := range domain {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '.':
		default:
			return false
		}
	}
	return true
}

func fetchLogo(ctx context.Context, domain string) (logoURL, source string, body []byte, contentType string, ok bool) {
	domain = strings.ToLower(strings.TrimSpace(domain))
	if !isValidLogoDomain(domain) {
		return "", "", nil, "", false
	}
	escaped := url.PathEscape(domain)
	providers := []struct{ url, source string }{
		{"https://logo.clearbit.com/" + escaped, "clearbit"},
		{"https://icons.duckduckgo.com/ip3/" + escaped + ".ico", "duckduckgo"},
		{"https://www.google.com/s2/favicons?domain=" + url.QueryEscape(domain) + "&sz=128", "google"},
	}
	for _, p := range providers {
		if b, ct, valid := validateImage(ctx, p.url); valid {
			return p.url, p.source, b, ct, true
		}
	}
	return "", "", nil, "", false
}

// validateImage confirms a URL actually serves a real, non-placeholder image and
// returns the validated bytes + content type (so the caller can self-host them
// without re-fetching). Requirements: HTTP 200, an image/* content type, a body
// over 512 bytes (rejecting empty/1px placeholder responses), and a body whose
// SHA-256 is not a known provider "miss" placeholder (see placeholderLogoHashes).
// The body read is capped so a hostile endpoint can't stream unbounded data.
// safeLogoContentTypes is the allowlist of raster image types we accept and
// re-serve. image/svg+xml is deliberately EXCLUDED: an SVG can embed executable
// script, and once cached and re-served from our own API origin it would run as
// a document on direct navigation — a stored-XSS vector on the session origin.
var safeLogoContentTypes = map[string]bool{
	"image/png":                true,
	"image/jpeg":               true,
	"image/jpg":                true,
	"image/gif":                true,
	"image/webp":               true,
	"image/bmp":                true,
	"image/x-icon":             true,
	"image/vnd.microsoft.icon": true,
}

// SafeLogoContentType normalizes a Content-Type (lowercased, parameters stripped)
// and reports whether it is an accepted raster image type. Non-raster types —
// notably image/svg+xml — return ok=false so callers can refuse them at ingest
// or downgrade them to a non-executable type when serving.
func SafeLogoContentType(ct string) (normalized string, ok bool) {
	base := strings.ToLower(strings.TrimSpace(ct))
	if i := strings.IndexByte(base, ';'); i >= 0 {
		base = strings.TrimSpace(base[:i])
	}
	return base, safeLogoContentTypes[base]
}

func validateImage(ctx context.Context, imageURL string) (body []byte, contentType string, ok bool) {
	b, ct, fetched := fetchBytesLimit(ctx, imageURL, 1<<20)
	if !fetched {
		return nil, "", false
	}
	// Allowlist raster types only — reject image/svg+xml and any non-image type
	// so a hostile SVG can never be stored and later served as a document.
	normCt, safe := SafeLogoContentType(ct)
	if !safe {
		return nil, "", false
	}
	if len(b) <= 512 {
		return nil, "", false
	}
	if placeholderLogoHashes[fmt.Sprintf("%x", sha256.Sum256(b))] {
		return nil, "", false
	}
	return b, normCt, true
}

// companyLogoPath is where the API serves a company's self-hosted logo bytes.
func companyLogoPath(companyID string) string {
	return "/api/jobs/companies/" + companyID + "/logo"
}

// logoETag derives a strong HTTP validator for a cached logo body — a quoted
// hex SHA-256 — stored alongside the bytes and echoed by the serve endpoint so
// conditional (If-None-Match) requests can be answered with 304.
func logoETag(body []byte) string {
	return fmt.Sprintf("\"%x\"", sha256.Sum256(body))
}

// fetchBytesLimit GETs a URL with the shared client + User-Agent and returns
// the body (at most limit bytes) plus its Content-Type. ok is false on any
// transport error, non-200 status, or a body larger than limit.
func fetchBytesLimit(ctx context.Context, rawURL string, limit int64) (body []byte, contentType string, ok bool) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, "", false
	}
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	res, err := httpClient.Do(req)
	if err != nil {
		return nil, "", false
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, "", false
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	// A body past the limit is refused, not cut: a truncated image was stored
	// and served as the company logo, rendering broken or half drawn.
	if err != nil || int64(len(b)) > limit {
		return nil, "", false
	}
	return b, res.Header.Get("Content-Type"), true
}
