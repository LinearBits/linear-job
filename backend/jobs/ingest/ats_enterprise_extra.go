package ingest

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

var (
	icimsJobLinkRe = regexp.MustCompile(`(?is)href=["'](https?://[^"']*\.icims\.com/jobs/\d+/[^"']*|/jobs/\d+/[^"']*)["']`)
	phenomDdoRe    = regexp.MustCompile(`(?is)phApp\.ddo\s*=\s*(\{.*?\});\s*</script>`)
)

// FetchICIMS fetches public postings from an iCIMS portal (`{token}` as host
// `careers-acme.icims.com` or slug `acme`), strictly enforcing host robots.txt
// before requesting listing or job detail pages.
func FetchICIMS(ctx context.Context, boardToken string) ([]RawJob, error) {
	tok := strings.TrimSpace(strings.ToLower(boardToken))
	if tok == "" {
		return nil, fmt.Errorf("empty icims board token")
	}
	host := tok
	if !strings.HasSuffix(host, ".icims.com") {
		host = "careers-" + tok + ".icims.com"
	}
	searchURL := fmt.Sprintf("https://%s/jobs/search?ss=1", host)
	u, err := validatePublicCareerURL(ctx, searchURL)
	if err != nil {
		return nil, err
	}
	rules, _, err := fetchRobotsAndSitemaps(ctx, u)
	if err != nil {
		return nil, err
	}
	if !robotsAllowsPath(rules, "/jobs") || !robotsAllowsPath(rules, "/jobs/search") {
		return nil, fmt.Errorf("robots.txt on %s disallows iCIMS job search", host)
	}
	body, err := fetchHTMLBytes(ctx, searchURL, maxBodyBytes)
	if err != nil {
		return nil, err
	}
	jobs := extractJSONLDJobs(body, searchURL)
	if len(jobs) > 0 {
		return dedupeRawJobsByKey(jobs), nil
	}
	// If search page only links to job detail pages, follow up to 20 robots-allowed links.
	links := icimsJobLinkRe.FindAllStringSubmatch(string(body), 40)
	seen := map[string]bool{}
	for _, m := range links {
		if len(jobs) >= maxSitemapDetails || ctx.Err() != nil {
			break
		}
		if len(m) < 2 {
			continue
		}
		resolved, err := u.Parse(m[1])
		if err != nil || !sameOrSubdomainHost(resolved.Hostname(), host) {
			continue
		}
		du := resolved.String()
		if seen[du] || !robotsAllowsPath(rules, resolved.EscapedPath()) {
			continue
		}
		seen[du] = true
		db, err := fetchHTMLBytes(ctx, du, maxBodyBytes)
		if err != nil {
			continue
		}
		jobs = append(jobs, extractJSONLDJobs(db, du)...)
	}
	return dedupeRawJobsByKey(jobs), nil
}

// FetchPhenom fetches public jobs from a Phenom People-powered enterprise career
// portal using only public robots-allowed HTML, embedded Phenom state, JSON-LD,
// alternate RSS feeds, or sitemap postings.
func FetchPhenom(ctx context.Context, boardToken string) ([]RawJob, error) {
	rawURL := normalizePhenomURL(boardToken)
	res, err := FetchCareerJSONLDWithCache(ctx, rawURL, "", "")
	if err != nil {
		return nil, err
	}
	if len(res.Jobs) > 0 {
		return res.Jobs, nil
	}
	u, err := validatePublicCareerURL(ctx, rawURL)
	if err != nil {
		return nil, err
	}
	body, err := fetchHTMLBytes(ctx, u.String(), maxBodyBytes)
	if err != nil {
		return nil, err
	}
	if jobs := extractPhenomDDOJobs(body, u.String()); len(jobs) > 0 {
		return dedupeRawJobsByKey(jobs), nil
	}
	return nil, nil
}

func normalizePhenomURL(token string) string {
	t := strings.TrimSpace(token)
	if strings.HasPrefix(t, "http://") || strings.HasPrefix(t, "https://") {
		return t
	}
	return "https://" + t
}

func extractPhenomDDOJobs(htmlBytes []byte, pageURL string) []RawJob {
	m := phenomDdoRe.FindSubmatch(htmlBytes)
	if len(m) < 2 {
		return nil
	}
	var root map[string]any
	if err := json.Unmarshal(m[1], &root); err != nil {
		return nil
	}
	eager, _ := root["eagerLoadRefineSearch"].(map[string]any)
	data, _ := eager["data"].(map[string]any)
	rawJobs, _ := data["jobs"].([]any)
	if len(rawJobs) == 0 {
		return nil
	}
	base, _ := url.Parse(pageURL)
	out := make([]RawJob, 0, len(rawJobs))
	for _, item := range rawJobs {
		rec, ok := item.(map[string]any)
		if !ok {
			continue
		}
		title := jsonString(rec["title"])
		reqID := firstNonEmpty(jsonString(rec["jobSeqNo"]), jsonString(rec["reqId"]), jsonString(rec["jobId"]))
		if title == "" || reqID == "" {
			continue
		}
		applyURL := jsonString(rec["applyUrl"])
		if applyURL == "" {
			if slug := jsonString(rec["jobSlug"]); slug != "" && base != nil {
				applyURL = fmt.Sprintf("%s://%s/global/en/job/%s", base.Scheme, base.Host, strings.TrimPrefix(slug, "/"))
			}
		}
		loc := firstNonEmpty(jsonString(rec["location"]), jsonString(rec["cityStateCountry"]))
		desc := jsonString(rec["descriptionTeaser"])
		dept := jsonString(rec["category"])
		out = append(out, finishJob(RawJob{
			ExternalID:  reqID,
			Title:       title,
			Location:    expandLocationCountryCodes(loc),
			Remote:      inferRemote(loc) || inferRemote(title),
			Department:  dept,
			ApplyURL:    applyURL,
			Description: htmlToText(desc),
			PostedAt:    parseFeedTime(jsonString(rec["postedDate"])),
		}))
	}
	return out
}

// FetchTaleo fetches public jobs from an Oracle Taleo career section
// (`host/section`, e.g. `acme.taleo.net/ex`), checking robots.txt and preferring
// the official Taleo RSS feed before falling back to JSON-LD.
func FetchTaleo(ctx context.Context, boardToken string) ([]RawJob, error) {
	rssURL, searchURL, err := resolveTaleoURLs(boardToken)
	if err != nil {
		return nil, err
	}
	u, err := validatePublicCareerURL(ctx, rssURL)
	if err != nil {
		return nil, err
	}
	rules, _, err := fetchRobotsAndSitemaps(ctx, u)
	if err != nil {
		return nil, err
	}
	if !robotsAllowsPath(rules, u.EscapedPath()) {
		return nil, fmt.Errorf("robots.txt on %s disallows Taleo feed", u.Host)
	}
	if body, err := fetchHTMLBytes(ctx, rssURL, maxBodyBytes); err == nil && looksLikeXMLFeed(body) {
		if jobs, err := parseRSSBytes(body); err == nil && len(jobs) > 0 {
			return dedupeRawJobsByKey(jobs), nil
		}
	}
	res, err := FetchCareerJSONLDWithCache(ctx, searchURL, "", "")
	if err != nil {
		return nil, err
	}
	return res.Jobs, nil
}

func resolveTaleoURLs(token string) (rssURL, searchURL string, err error) {
	t := strings.TrimSpace(token)
	if t == "" {
		return "", "", fmt.Errorf("empty taleo board token")
	}
	if strings.HasPrefix(t, "http://") || strings.HasPrefix(t, "https://") {
		u, err := url.Parse(t)
		if err != nil || u.Host == "" {
			return "", "", fmt.Errorf("invalid taleo URL %q", token)
		}
		section := "ex"
		if sm := taleoSectionRe.FindStringSubmatch(u.Path); len(sm) == 2 {
			section = sm[1]
		}
		return fmt.Sprintf("https://%s/careersection/%s/jobsearch.ftl?lang=en&rss=true", u.Host, section),
			fmt.Sprintf("https://%s/careersection/%s/jobsearch.ftl?lang=en", u.Host, section), nil
	}
	host, section, ok := strings.Cut(t, "/")
	if !ok {
		host = t + ".taleo.net"
		section = "ex"
	}
	if section == "" {
		section = "ex"
	}
	return fmt.Sprintf("https://%s/careersection/%s/jobsearch.ftl?lang=en&rss=true", host, section),
		fmt.Sprintf("https://%s/careersection/%s/jobsearch.ftl?lang=en", host, section), nil
}
