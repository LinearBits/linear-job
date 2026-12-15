package ingest

import (
	"bytes"
	"context"
	"encoding/xml"
	"fmt"
	"github.com/LinearBits/linear-bits/shared/netguard"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

var (
	jsonLDScriptRe    = regexp.MustCompile(`(?is)<script[^>]+type=["']application/ld\+json["'][^>]*>(.*?)</script>`)
	alternateFeedRe   = regexp.MustCompile(`(?is)<link[^>]+rel=["'][^"']*alternate[^"']*["'][^>]*>`)
	sitemapLinkRe     = regexp.MustCompile(`(?is)<link[^>]+rel=["'][^"']*sitemap[^"']*["'][^>]*>`)
	htmlAttrHrefRe    = regexp.MustCompile(`(?is)\bhref\s*=\s*["']([^"']+)["']`)
	htmlAttrTypeRe    = regexp.MustCompile(`(?is)\btype\s*=\s*["']([^"']+)["']`)
	robotsSitemapRe   = regexp.MustCompile(`(?im)^sitemap:\s*(\S+)`)
	numericJobIDRe    = regexp.MustCompile(`^[0-9]+$`)
	maxSitemapDetails = 20
)

// lookupPublicIPs wraps DNS lookup so unit tests can stub DNS without hitting the network.
var lookupPublicIPs = func(ctx context.Context, host string) ([]net.IPAddr, error) {
	return net.DefaultResolver.LookupIPAddr(ctx, host)
}

// ConditionalFetchResult captures extracted postings plus HTTP caching validators.
type ConditionalFetchResult struct {
	Jobs         []RawJob
	NotModified  bool
	ETag         string
	LastModified string
	Method       string
}

// validatePublicCareerURL verifies that rawURL is http(s) and resolves only to
// globally routable public IPs (preventing SSRF against loopback, RFC1918, or cloud metadata).
func validatePublicCareerURL(ctx context.Context, rawURL string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" {
		return nil, fmt.Errorf("invalid careers URL")
	}
	host := u.Hostname()
	if strings.EqualFold(host, "localhost") || strings.HasSuffix(strings.ToLower(host), ".local") {
		return nil, fmt.Errorf("refusing non-public host %q", host)
	}
	if ip := net.ParseIP(host); ip != nil {
		if !isPublicIP(ip) {
			return nil, fmt.Errorf("refusing private/reserved IP %q", host)
		}
		return u, nil
	}
	ips, err := lookupPublicIPs(ctx, host)
	if err != nil || len(ips) == 0 {
		return nil, fmt.Errorf("dns resolution failed for %q", host)
	}
	for _, ipa := range ips {
		if !isPublicIP(ipa.IP) {
			return nil, fmt.Errorf("host %q resolved to non-public IP", host)
		}
	}
	return u, nil
}

func isPublicIP(ip net.IP) bool {
	return netguard.IsPublicIP(ip)
}

func publicRedirectClient(ctx context.Context) *http.Client {
	// validatePublicCareerURL resolves the host once; the default dialer would
	// resolve it again (DNS rebinding). publicOnlyTransport re-checks at dial.
	transport := httpClient.Transport
	if transport == nil {
		transport = publicOnlyTransport
	}
	return &http.Client{
		Transport: transport,
		Timeout:   httpClient.Timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 6 {
				return fmt.Errorf("too many redirects")
			}
			if _, err := validatePublicCareerURL(ctx, req.URL.String()); err != nil {
				return err
			}
			return nil
		},
	}
}

func fetchConditionalBytes(ctx context.Context, rawURL, accept, prevETag, prevLastMod string, limit int64) (body []byte, etag, lastMod string, notModified bool, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, "", "", false, err
	}
	if accept == "" {
		accept = "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8"
	}
	req.Header.Set("Accept", accept)
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	if prevETag != "" {
		req.Header.Set("If-None-Match", prevETag)
	}
	if prevLastMod != "" {
		req.Header.Set("If-Modified-Since", prevLastMod)
	}
	res, err := publicRedirectClient(ctx).Do(req)
	if err != nil {
		return nil, "", "", false, requestError(req.URL, err)
	}
	defer res.Body.Close()
	etag = strings.TrimSpace(res.Header.Get("ETag"))
	lastMod = strings.TrimSpace(res.Header.Get("Last-Modified"))
	if res.StatusCode == http.StatusNotModified {
		return nil, firstNonEmpty(etag, prevETag), firstNonEmpty(lastMod, prevLastMod), true, nil
	}
	if res.StatusCode != http.StatusOK {
		return nil, "", "", false, fmt.Errorf("HTTP %d from %s", res.StatusCode, redactedURL(req.URL))
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, limit))
	return data, etag, lastMod, false, err
}

func fetchHTMLBytes(ctx context.Context, rawURL string, limit int64) ([]byte, error) {
	data, _, _, _, err := fetchConditionalBytes(ctx, rawURL, "text/html,application/xhtml+xml,application/json;q=0.9", "", "", limit)
	return data, err
}

// fetchListingHTMLBytes is fetchHTMLBytes for a page parsed as a board's whole
// listing. A page past limit is an error rather than a prefix: the jobs cut off
// would be missing from a listing reported complete, and so marked gone.
func fetchListingHTMLBytes(ctx context.Context, rawURL string, limit int64) ([]byte, error) {
	data, err := fetchHTMLBytes(ctx, rawURL, limit+1)
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("listing page larger than %d bytes", limit)
	}
	return data, nil
}

func fetchRobotsAndSitemaps(ctx context.Context, u *url.URL) ([]robotsRule, []string, error) {
	robotsURL := fmt.Sprintf("%s://%s/robots.txt", u.Scheme, u.Host)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, robotsURL, nil)
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	res, err := publicRedirectClient(ctx).Do(req)
	if err != nil {
		return nil, nil, requestError(req.URL, err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone {
		return nil, nil, nil
	}
	if res.StatusCode != http.StatusOK {
		return nil, nil, fmt.Errorf("robots.txt unavailable: HTTP %d from %s", res.StatusCode, u.Host)
	}
	const limit = 256 << 10
	rb, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil {
		return nil, nil, err
	}
	if len(rb) > limit {
		return nil, nil, fmt.Errorf("robots.txt exceeds collection limit for %s", u.Host)
	}
	text := string(rb)
	rules := parseRobots(text)
	var sitemaps []string
	for _, m := range robotsSitemapRe.FindAllStringSubmatch(text, 8) {
		if len(m) == 2 && strings.TrimSpace(m[1]) != "" {
			sitemaps = append(sitemaps, strings.TrimSpace(m[1]))
		}
	}
	return rules, sitemaps, nil
}

// FetchCareerJSONLD fetches a public company careers page (after SSRF + robots.txt
// checks) and extracts embedded schema.org/JobPosting JSON-LD, RSS/Atom, or sitemap postings.
func FetchCareerJSONLD(ctx context.Context, pageURL string) ([]RawJob, bool, error) {
	res, err := FetchCareerJSONLDWithCache(ctx, pageURL, "", "")
	return res.Jobs, false, err
}

// FetchCareerJSONLDWithCache fetches a public company careers page using conditional
// HTTP headers (If-None-Match / If-Modified-Since) and tries JSON-LD, <link rel="alternate">
// RSS/Atom feeds, and robots-allowed sitemap.xml job detail pages.
func FetchCareerJSONLDWithCache(ctx context.Context, pageURL, prevETag, prevLastMod string) (ConditionalFetchResult, error) {
	page, err := readCareerPage(ctx, pageURL, prevETag, prevLastMod)
	if err != nil {
		return ConditionalFetchResult{}, err
	}
	return page.discover(ctx)
}

type careerPage struct {
	url      *url.URL
	rules    []robotsRule
	sitemaps []string
	body     []byte
	result   ConditionalFetchResult
}

func readCareerPage(ctx context.Context, pageURL, prevETag, prevLastMod string) (*careerPage, error) {
	u, err := validatePublicCareerURL(ctx, pageURL)
	if err != nil {
		return nil, err
	}
	rules, robotsSitemaps, err := fetchRobotsAndSitemaps(ctx, u)
	if err != nil {
		return nil, err
	}
	path := u.EscapedPath()
	if path == "" {
		path = "/"
	}
	if !robotsAllowsPath(rules, path) {
		return nil, fmt.Errorf("robots.txt disallows crawling %s", u.Host)
	}
	body, etag, lastMod, notMod, err := fetchConditionalBytes(ctx, u.String(), "text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/xml;q=0.9", prevETag, prevLastMod, maxBodyBytes)
	if err != nil {
		return nil, err
	}
	return &careerPage{
		url: u, rules: rules, sitemaps: robotsSitemaps, body: body,
		result: ConditionalFetchResult{ETag: etag, LastModified: lastMod, NotModified: notMod},
	}, nil
}

func (page *careerPage) discover(ctx context.Context) (ConditionalFetchResult, error) {
	out := page.result
	if out.NotModified {
		out.Method = "conditional_304"
		return out, nil
	}
	u, rules, robotsSitemaps, body := page.url, page.rules, page.sitemaps, page.body

	// If the configured URL is itself an RSS/Atom XML feed, parse directly.
	if looksLikeXMLFeed(body) {
		if feedJobs, err := parseRSSBytes(body); err == nil && len(feedJobs) > 0 {
			out.Jobs = dedupeRawJobsByKey(feedJobs)
			out.Method = "rss"
			return out, nil
		}
	}

	jobs := extractJSONLDJobs(body, u.String())
	method := "jsonld"

	// Discover <link rel="alternate" type="application/rss+xml|atom+xml"> feeds.
	for _, feedURL := range extractAlternateFeedURLs(body, u) {
		if !sameOrSubdomainHost(feedURL.Hostname(), u.Hostname()) {
			continue
		}
		if _, err := validatePublicCareerURL(ctx, feedURL.String()); err != nil {
			continue
		}
		if !robotsAllowsPath(rules, feedURL.EscapedPath()) {
			continue
		}
		fb, err := fetchHTMLBytes(ctx, feedURL.String(), maxBodyBytes)
		if err != nil {
			continue
		}
		if feedJobs, err := parseRSSBytes(fb); err == nil && len(feedJobs) > 0 {
			var vacancyJobs []RawJob
			for _, job := range feedJobs {
				if hasCareerJobURLShape(job.ApplyURL) {
					vacancyJobs = append(vacancyJobs, job)
				}
			}
			if len(vacancyJobs) == 0 {
				continue
			}
			feedJobs = vacancyJobs
			out.ETag, out.LastModified = "", ""
			jobs = append(jobs, feedJobs...)
			if len(jobs) == len(feedJobs) {
				method = "rss"
			}
			break
		}
	}

	if len(jobs) == 0 {
		for _, detailURL := range careerDetailLinks(body, u, maxSitemapDetails) {
			if ctx.Err() != nil {
				break
			}
			if !robotsAllowsPath(rules, detailURL.EscapedPath()) {
				continue
			}
			detail, err := fetchHTMLBytes(ctx, detailURL.String(), maxBodyBytes)
			if err != nil {
				continue
			}
			jobs = append(jobs, extractJSONLDJobs(detail, detailURL.String())...)
		}
		if len(jobs) > 0 {
			method = "listing_jsonld"
			// An unchanged listing does not mean its linked job details are unchanged.
			out.ETag, out.LastModified = "", ""
		}
	}

	// If neither JSON-LD nor RSS returned postings, check sitemap.xml for job detail pages.
	if len(jobs) == 0 {
		sitemapURLs := collectCandidateSitemaps(body, u, robotsSitemaps)
		detailURLs := discoverSitemapJobURLs(ctx, u, rules, sitemapURLs, maxSitemapDetails)
		for _, detailURL := range detailURLs {
			if ctx.Err() != nil {
				break
			}
			du, err := validatePublicCareerURL(ctx, detailURL)
			if err != nil || !sameOrSubdomainHost(du.Hostname(), u.Hostname()) {
				continue
			}
			if !robotsAllowsPath(rules, du.EscapedPath()) {
				continue
			}
			db, err := fetchHTMLBytes(ctx, du.String(), maxBodyBytes)
			if err != nil {
				continue
			}
			extracted := extractJSONLDJobs(db, du.String())
			if len(extracted) > 0 {
				out.ETag, out.LastModified = "", ""
				jobs = append(jobs, extracted...)
				method = "sitemap_jsonld"
			}
		}
	}

	out.Jobs = dedupeRawJobsByKey(jobs)
	if len(out.Jobs) > 0 {
		out.Method = method
	}
	return out, nil
}

func careerDetailLinks(body []byte, base *url.URL, limit int) []*url.URL {
	var out []*url.URL
	seen := map[string]bool{base.String(): true}
	for _, match := range anchorTagRe.FindAllSubmatch(body, 1000) {
		u, err := base.Parse(string(match[1]))
		if err != nil || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") || !strings.EqualFold(u.Host, base.Host) || !hasCareerJobURLShape(u.String()) {
			continue
		}
		u.Fragment = ""
		if seen[u.String()] {
			continue
		}
		seen[u.String()] = true
		out = append(out, u)
		if len(out) >= limit {
			break
		}
	}
	return out
}

func looksLikeXMLFeed(body []byte) bool {
	head := strings.ToLower(string(bytes.TrimSpace(body[:minInt(len(body), 512)])))
	return strings.Contains(head, "<rss") || strings.Contains(head, "<feed")
}

func extractAlternateFeedURLs(htmlBytes []byte, base *url.URL) []*url.URL {
	var out []*url.URL
	seen := map[string]bool{}
	for _, tag := range alternateFeedRe.FindAll(htmlBytes, 12) {
		typ := strings.ToLower(firstSubmatch(htmlAttrTypeRe, string(tag)))
		if !strings.Contains(typ, "rss") && !strings.Contains(typ, "atom") && !strings.Contains(typ, "xml") {
			continue
		}
		href := strings.TrimSpace(firstSubmatch(htmlAttrHrefRe, string(tag)))
		if href == "" {
			continue
		}
		if resolved, err := base.Parse(href); err == nil && !seen[resolved.String()] {
			seen[resolved.String()] = true
			out = append(out, resolved)
		}
	}
	return out
}

func collectCandidateSitemaps(htmlBytes []byte, base *url.URL, robotsSitemaps []string) []string {
	var out []string
	seen := map[string]bool{}
	add := func(raw string) {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			return
		}
		resolved, err := base.Parse(raw)
		if err != nil || !sameOrSubdomainHost(resolved.Hostname(), base.Hostname()) {
			return
		}
		s := resolved.String()
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	for _, s := range robotsSitemaps {
		add(s)
	}
	for _, tag := range sitemapLinkRe.FindAll(htmlBytes, 4) {
		add(firstSubmatch(htmlAttrHrefRe, string(tag)))
	}
	add(fmt.Sprintf("%s://%s/sitemap.xml", base.Scheme, base.Host))
	add(fmt.Sprintf("%s://%s/sitemap_index.xml", base.Scheme, base.Host))
	return out
}

func discoverSitemapJobURLs(ctx context.Context, base *url.URL, rules []robotsRule, sitemapURLs []string, maxCount int) []string {
	var urls []string
	seen := map[string]bool{}
	subFetched := 0
	for _, smURL := range sitemapURLs {
		if len(urls) >= maxCount || ctx.Err() != nil {
			break
		}
		u, err := url.Parse(smURL)
		if err != nil || !robotsAllowsPath(rules, u.EscapedPath()) {
			continue
		}
		data, err := fetchHTMLBytes(ctx, smURL, maxBodyBytes)
		if err != nil {
			continue
		}
		locs, subSitemaps := parseSitemapXML(data)
		for _, loc := range locs {
			if len(urls) >= maxCount {
				break
			}
			if hasCareerJobURLShape(loc) && !seen[loc] {
				seen[loc] = true
				urls = append(urls, loc)
			}
		}
		for _, sub := range subSitemaps {
			if len(urls) >= maxCount || subFetched >= 2 {
				break
			}
			lower := strings.ToLower(sub)
			if !strings.Contains(lower, "job") && !strings.Contains(lower, "career") && !strings.Contains(lower, "position") {
				continue
			}
			subFetched++
			subU, err := url.Parse(sub)
			if err != nil || !sameOrSubdomainHost(subU.Hostname(), base.Hostname()) || !robotsAllowsPath(rules, subU.EscapedPath()) {
				continue
			}
			sdata, err := fetchHTMLBytes(ctx, sub, maxBodyBytes)
			if err != nil {
				continue
			}
			subLocs, _ := parseSitemapXML(sdata)
			for _, loc := range subLocs {
				if len(urls) >= maxCount {
					break
				}
				if hasCareerJobURLShape(loc) && !seen[loc] {
					seen[loc] = true
					urls = append(urls, loc)
				}
			}
		}
	}
	return urls
}

func parseSitemapXML(data []byte) (locs []string, subSitemaps []string) {
	type locEntry struct {
		Loc string `xml:"loc"`
	}
	var urlset struct {
		URLs []locEntry `xml:"url"`
	}
	if err := xml.Unmarshal(data, &urlset); err == nil && len(urlset.URLs) > 0 {
		for _, u := range urlset.URLs {
			if s := strings.TrimSpace(u.Loc); s != "" {
				locs = append(locs, s)
			}
		}
	}
	var index struct {
		Sitemaps []locEntry `xml:"sitemap"`
	}
	if err := xml.Unmarshal(data, &index); err == nil && len(index.Sitemaps) > 0 {
		for _, s := range index.Sitemaps {
			if trimmed := strings.TrimSpace(s.Loc); trimmed != "" {
				subSitemaps = append(subSitemaps, trimmed)
			}
		}
	}
	return locs, subSitemaps
}

func hasCareerJobURLShape(rawURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return false
	}
	p := strings.ToLower(u.Path)
	if strings.HasPrefix(p, "/tech-jobs/") {
		parts := strings.Split(strings.Trim(p, "/"), "/")
		return len(parts) >= 5 && numericJobIDRe.MatchString(parts[len(parts)-1])
	}
	if p == "" || p == "/" || p == "/careers" || p == "/careers/" || p == "/jobs" || p == "/jobs/" {
		return false
	}
	for _, marker := range []string{"/job/", "/jobs/", "/careers/", "/career/", "/posting/", "/postings/", "/position/", "/positions/", "/opening/", "/openings/", "/role/", "/roles/", "/requisition/", "jobid="} {
		if strings.Contains(p, marker) || strings.Contains(strings.ToLower(u.RawQuery), marker) {
			return true
		}
	}
	return false
}

func sameOrSubdomainHost(a, b string) bool {
	a = strings.ToLower(strings.TrimPrefix(strings.TrimSpace(a), "www."))
	b = strings.ToLower(strings.TrimPrefix(strings.TrimSpace(b), "www."))
	if a == "" || b == "" {
		return false
	}
	if a == b {
		return true
	}
	return strings.HasSuffix(a, "."+b) || strings.HasSuffix(b, "."+a)
}

func firstSubmatch(re *regexp.Regexp, s string) string {
	m := re.FindStringSubmatch(s)
	if len(m) < 2 {
		return ""
	}
	return m[1]
}
