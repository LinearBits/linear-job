package ingest

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

var (
	embeddedURLRe     = regexp.MustCompile(`https?://[^\s"'<>\\)]+`)
	greenhouseEmbedRe = regexp.MustCompile(`(?is)boards(?:-api)?\.greenhouse\.io/embed/job_board(?:/js)?\?[^"'\s<>]*\bfor=([a-zA-Z0-9_-]+)`)
	anchorTagRe       = regexp.MustCompile(`(?is)<a\b[^>]*href=["']([^"']+)["'][^>]*>(.*?)</a>`)
	iframeSrcRe       = regexp.MustCompile(`(?is)<iframe\b[^>]*\bsrc=["']([^"']+)["']`)
	htmlTagStripRe    = regexp.MustCompile(`(?is)<[^>]+>`)
	htmlTitleRe       = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
)

// CareerDiscoveryResult describes the best public career ingestion source found
// for a company website or ATS URL, together with live verified sample jobs.
type CareerDiscoveryResult struct {
	InputURL     string   `json:"inputUrl"`
	CareersURL   string   `json:"careersUrl"`
	Provider     string   `json:"provider"`
	BoardToken   string   `json:"boardToken"`
	CompanyName  string   `json:"companyName"`
	Method       string   `json:"method"`
	LiveJobCount int      `json:"liveJobCount"`
	SampleTitles []string `json:"sampleTitles"`
	Summary      string   `json:"summary"`
	Jobs         []RawJob `json:"-"`
}

type UnsupportedCareerPlatformError struct {
	Platform string
	Host     string
}

func (e *UnsupportedCareerPlatformError) Error() string {
	return fmt.Sprintf("Found %s careers at %s, but no supported public collection method; a connector or authorized job feed is required", e.Platform, e.Host)
}

func unsupportedCareerPlatform(u *url.URL) *UnsupportedCareerPlatformError {
	host := strings.ToLower(u.Hostname())
	for domain, name := range map[string]string{"oorwin.com": "Oorwin", "jobdiva.com": "JobDiva"} {
		if host == domain || strings.HasSuffix(host, "."+domain) {
			return &UnsupportedCareerPlatformError{Platform: name, Host: host}
		}
	}
	return nil
}

// DiscoverCompanyCareerSource inspects a user- or admin-provided company website,
// careers page, or ATS URL and resolves it to the highest-priority legal public
// polling source (ATS API first, then Phenom / RSS / JSON-LD / Sitemap).
func DiscoverCompanyCareerSource(ctx context.Context, rawURL string) (CareerDiscoveryResult, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return CareerDiscoveryResult{}, fmt.Errorf("careersUrl is required")
	}
	if !strings.Contains(trimmed, "://") {
		trimmed = "https://" + trimmed
	}
	startURL, err := validatePublicCareerURL(ctx, trimmed)
	if err != nil {
		return CareerDiscoveryResult{}, err
	}

	// Fast path: already a recognized public ATS URL.
	if ref, ok := ParseATSBoardURL(startURL.String()); ok {
		jobs, _, err := FetchBoardListing(ctx, ref.Provider, ref.Token)
		if err != nil {
			return CareerDiscoveryResult{
				InputURL:    trimmed,
				CareersURL:  startURL.String(),
				Provider:    ref.Provider,
				BoardToken:  ref.Token,
				CompanyName: ref.NameHint,
				Method:      "direct_ats",
				Summary:     fmt.Sprintf("Matched %s board (%s), but live poll failed: %v", ref.Provider, ref.Token, err),
			}, nil
		}
		return buildDiscoveryResult(trimmed, startURL.String(), ref.Provider, ref.Token, ref.NameHint, "direct_ats", jobs), nil
	}

	candidates := []string{startURL.String()}
	seenCandidate := map[string]bool{startURL.String(): true}
	var fallback *CareerDiscoveryResult
	unsupported := unsupportedCareerPlatform(startURL)

	for idx := 0; idx < len(candidates) && idx < 5; idx++ {
		if ctx.Err() != nil {
			break
		}
		curStr := candidates[idx]
		curU, err := validatePublicCareerURL(ctx, curStr)
		if err != nil {
			continue
		}
		rules, _, policyErr := fetchRobotsAndSitemaps(ctx, curU)
		if policyErr != nil {
			return CareerDiscoveryResult{}, policyErr
		}
		path := curU.EscapedPath()
		if path == "" {
			path = "/"
		}
		if !robotsAllowsPath(rules, path) {
			continue
		}
		body, err := fetchHTMLBytes(ctx, curU.String(), maxBodyBytes)
		if err != nil {
			continue
		}
		// If the URL itself is an RSS/Atom XML feed, return career_jsonld pointing at it.
		if looksLikeXMLFeed(body) {
			if feedJobs, err := parseRSSBytes(body); err == nil && len(feedJobs) > 0 {
				return buildDiscoveryResult(trimmed, curU.String(), "career_jsonld", curU.String(), companyHintFromHost(curU.Hostname()), "rss", feedJobs), nil
			}
		}

		nameHint := extractCompanyNameHint(body, curU.Hostname())
		for _, raw := range embeddedURLRe.FindAllString(string(body), 200) {
			if candidate, parseErr := url.Parse(raw); parseErr == nil {
				if platform := unsupportedCareerPlatform(candidate); platform != nil {
					unsupported = platform
				}
			}
		}

		// 1. Detect embedded public ATS boards on this page (highest trust priority 100).
		for _, ref := range extractEmbeddedATSRefs(body, curU) {
			if !ValidBoardToken(ref.Provider, ref.Token) {
				continue
			}
			jobs, _, pollErr := FetchBoardListing(ctx, ref.Provider, ref.Token)
			if pollErr == nil && len(jobs) > 0 {
				return buildDiscoveryResult(trimmed, curU.String(), ref.Provider, ref.Token, firstNonEmpty(ref.NameHint, nameHint), "embedded_ats", jobs), nil
			}
			if pollErr == nil && fallback == nil {
				res := buildDiscoveryResult(trimmed, curU.String(), ref.Provider, ref.Token, firstNonEmpty(ref.NameHint, nameHint), "embedded_ats", jobs)
				fallback = &res
			}
		}

		// 2. Phenom People HTML state (`phApp.ddo`).
		if jobs := extractPhenomDDOJobs(body, curU.String()); len(jobs) > 0 {
			return buildDiscoveryResult(trimmed, curU.String(), "phenom", curU.String(), nameHint, "phenom", jobs), nil
		}

		// 3. schema.org/JobPosting JSON-LD, <link rel="alternate"> RSS/Atom, or sitemap.xml detail pages.
		if res, err := FetchCareerJSONLDWithCache(ctx, curU.String(), "", ""); err == nil && len(res.Jobs) > 0 {
			method := firstNonEmpty(res.Method, "jsonld")
			result := buildDiscoveryResult(trimmed, curU.String(), "career_jsonld", curU.String(), nameHint, method, res.Jobs)
			if idx == 0 && (curU.Path == "" || curU.Path == "/") {
				// Homepages may feature a handful of jobs. Check the careers
				// links before accepting that sample as the company source.
				fallback = &result
			} else {
				return result, nil
			}
		}

		// On the first page, enqueue same-brand career links & common career paths.
		if idx == 0 {
			for _, nextURL := range collectCareerPageCandidates(body, curU) {
				if !seenCandidate[nextURL] && len(candidates) < 5 {
					seenCandidate[nextURL] = true
					candidates = append(candidates, nextURL)
				}
			}
		}
	}

	if fallback != nil {
		return *fallback, nil
	}
	if unsupported != nil {
		return CareerDiscoveryResult{}, unsupported
	}
	return CareerDiscoveryResult{}, fmt.Errorf("no public ATS board, RSS feed, sitemap, or schema.org/JobPosting data found at %s", startURL.Hostname())
}

func buildDiscoveryResult(inputURL, careersURL, provider, token, companyName, method string, jobs []RawJob) CareerDiscoveryResult {
	samples := make([]string, 0, 5)
	for _, j := range jobs {
		if len(samples) >= 5 {
			break
		}
		if t := strings.TrimSpace(j.Title); t != "" {
			samples = append(samples, t)
		}
	}
	summary := fmt.Sprintf("Detected %s (%s) via %s — %d live job(s)", provider, token, method, len(jobs))
	if len(jobs) == 0 {
		summary = fmt.Sprintf("Detected %s (%s) via %s (0 open postings right now)", provider, token, method)
	}
	if provider == "career_jsonld" {
		summary += "; partial collection, not a complete vacancy census"
	}
	return CareerDiscoveryResult{
		InputURL:     inputURL,
		CareersURL:   careersURL,
		Provider:     provider,
		BoardToken:   token,
		CompanyName:  companyName,
		Method:       method,
		LiveJobCount: len(jobs),
		SampleTitles: samples,
		Summary:      summary,
		Jobs:         jobs,
	}
}

func extractEmbeddedATSRefs(htmlBytes []byte, pageURL *url.URL) []ATSBoardRef {
	var out []ATSBoardRef
	seen := map[string]bool{}
	add := func(ref ATSBoardRef) {
		key := ref.Provider + ":" + strings.ToLower(ref.Token)
		if !seen[key] {
			seen[key] = true
			out = append(out, ref)
		}
	}
	// Unescape JSON-encoded slashes inside inline SPA/Next.js/Phenom script state.
	rawText := string(htmlBytes)
	rawText = strings.ReplaceAll(rawText, `\/`, `/`)
	rawText = strings.ReplaceAll(rawText, `\u002F`, `/`)
	rawText = strings.ReplaceAll(rawText, `\u002f`, `/`)

	if m := greenhouseEmbedRe.FindSubmatch([]byte(rawText)); len(m) == 2 {
		tok := strings.TrimSpace(string(m[1]))
		if plainBoardTokenRe.MatchString(tok) {
			add(ATSBoardRef{Provider: "greenhouse", Token: tok, NameHint: humanizeToken(tok)})
		}
	}
	for _, match := range embeddedURLRe.FindAllString(rawText, 200) {
		cleaned := strings.TrimRight(match, `.,;:'")]}`)
		if ref, ok := ParseATSBoardURL(cleaned); ok {
			add(ref)
		}
	}
	for _, m := range iframeSrcRe.FindAllSubmatch(htmlBytes, 20) {
		if resolved, err := pageURL.Parse(string(m[1])); err == nil {
			if ref, ok := ParseATSBoardURL(resolved.String()); ok {
				add(ref)
			}
		}
	}
	// Also inspect relative/href targets that point to known ATS hosts without scheme or via anchor tags.
	for _, m := range anchorTagRe.FindAllSubmatch(htmlBytes, 150) {
		if len(m) < 2 {
			continue
		}
		resolved, err := pageURL.Parse(strings.TrimSpace(string(m[1])))
		if err != nil {
			continue
		}
		if ref, ok := ParseATSBoardURL(resolved.String()); ok {
			add(ref)
		}
	}
	return out
}

func collectCareerPageCandidates(htmlBytes []byte, base *url.URL) []string {
	var out []string
	seen := map[string]bool{base.String(): true}
	add := func(raw string) {
		u, err := base.Parse(strings.TrimSpace(raw))
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" {
			return
		}
		if !sameRegistrableBrand(u.Hostname(), base.Hostname()) && !isHostedCareerListing(u) {
			return
		}
		u.Fragment = ""
		s := u.String()
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	// First prefer explicit anchor links whose href or label mentions careers/jobs.
	for _, m := range anchorTagRe.FindAllSubmatch(htmlBytes, 150) {
		if len(m) < 3 {
			continue
		}
		href := strings.TrimSpace(string(m[1]))
		label := strings.ToLower(strings.TrimSpace(htmlTagStripRe.ReplaceAllString(string(m[2]), " ")))
		lowerHref := strings.ToLower(href)
		if strings.Contains(lowerHref, "career") || strings.Contains(lowerHref, "/jobs") ||
			strings.Contains(label, "career") || label == "jobs" || strings.Contains(label, "join us") || strings.Contains(label, "we're hiring") {
			add(href)
		}
	}
	// Common paths and subdomains on the same brand.
	add(fmt.Sprintf("%s://%s/careers", base.Scheme, base.Host))
	add(fmt.Sprintf("%s://%s/jobs", base.Scheme, base.Host))
	rootHost := strings.TrimPrefix(strings.ToLower(base.Hostname()), "www.")
	if rootHost != "" && !strings.HasPrefix(rootHost, "careers.") && !strings.HasPrefix(rootHost, "jobs.") {
		add("https://careers." + rootHost)
		add("https://jobs." + rootHost)
	}
	return out
}

func isHostedCareerListing(u *url.URL) bool {
	host := strings.ToLower(u.Hostname())
	if u.User == nil && host == "jobs.sprockets.ai" && strings.HasSuffix(strings.TrimRight(u.Path, "/"), "/jobs") {
		return true
	}
	return u.User == nil && (host == "careers-page.com" || host == "www.careers-page.com" || strings.HasSuffix(host, ".careers-page.com"))
}

func sameRegistrableBrand(a, b string) bool {
	if sameOrSubdomainHost(a, b) {
		return true
	}
	// The last two labels are a brand only under a one-label suffix: every
	// "*.co.uk" site shares "co.uk", so hays.co.uk is not acme.co.uk's.
	ra, rb := registrableDomain(a), registrableDomain(b)
	return ra != "" && ra == rb
}

func extractCompanyNameHint(htmlBytes []byte, host string) string {
	if m := htmlTitleRe.FindSubmatch(htmlBytes); len(m) == 2 {
		raw := strings.TrimSpace(htmlTagStripRe.ReplaceAllString(string(m[1]), " "))
		raw = strings.Join(strings.Fields(raw), " ")
		for _, sep := range []string{" | ", " - ", " — ", " – ", ":"} {
			if idx := strings.Index(raw, sep); idx > 1 {
				candidate := strings.TrimSpace(raw[:idx])
				lower := strings.ToLower(candidate)
				if !strings.Contains(lower, "career") && !strings.Contains(lower, "jobs") && len(candidate) <= 48 {
					return candidate
				}
			}
		}
	}
	return companyHintFromHost(host)
}

func companyHintFromHost(host string) string {
	clean := strings.TrimPrefix(strings.ToLower(host), "www.")
	clean = strings.TrimPrefix(clean, "careers.")
	clean = strings.TrimPrefix(clean, "jobs.")
	parts := strings.Split(clean, ".")
	if len(parts) > 0 && parts[0] != "" {
		return humanizeToken(parts[0])
	}
	return host
}
