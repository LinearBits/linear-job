package ingest

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// --- Pinpoint ---
// Public JSON feed: https://{token}.pinpointhq.com/postings.json
func FetchPinpoint(ctx context.Context, boardToken string) ([]RawJob, error) {
	var resp struct {
		Data []struct {
			ID          json.RawMessage `json:"id"`
			Title       string          `json:"title"`
			URL         string          `json:"url"`
			Description string          `json:"description"`
			Workplace   string          `json:"workplace_type"`
			Employment  string          `json:"employment_type"`
			Location    struct {
				Name string `json:"name"`
				City string `json:"city"`
			} `json:"location"`
			Department struct {
				Name string `json:"name"`
			} `json:"department"`
			Job struct {
				Department struct {
					Name string `json:"name"`
				} `json:"department"`
			} `json:"job"`
			CompensationMinimum   float64 `json:"compensation_minimum"`
			CompensationMaximum   float64 `json:"compensation_maximum"`
			CompensationCurrency  string  `json:"compensation_currency"`
			CompensationFrequency string  `json:"compensation_frequency"`
			CompensationVisible   bool    `json:"compensation_visible"`
			PublishedAt           string  `json:"published_at"`
		} `json:"data"`
	}
	reqURL := fmt.Sprintf("https://%s.pinpointhq.com/postings.json", url.PathEscape(boardToken))
	if err := fetchJSONLimit(ctx, reqURL, &resp, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(resp.Data))
	for _, p := range resp.Data {
		extID := strings.Trim(string(p.ID), `"`)
		if extID == "" || strings.TrimSpace(p.Title) == "" {
			continue
		}
		loc := firstNonEmpty(p.Location.Name, p.Location.City)
		remote := strings.EqualFold(p.Workplace, "remote") || inferRemote(loc)
		rj := RawJob{
			ExternalID:     extID,
			Title:          p.Title,
			Location:       expandLocationCountryCodes(loc),
			Remote:         remote,
			Department:     firstNonEmpty(p.Department.Name, p.Job.Department.Name),
			ApplyURL:       firstNonEmpty(p.URL, fmt.Sprintf("https://%s.pinpointhq.com/postings/%s", url.PathEscape(boardToken), url.PathEscape(extID))),
			Description:    htmlToText(p.Description),
			PostedAt:       parseFeedTime(p.PublishedAt),
			WorkMode:       p.Workplace,
			EmploymentType: p.Employment,
		}
		if p.CompensationVisible && (p.CompensationMinimum > 0 || p.CompensationMaximum > 0) {
			rj.SalaryMin = int(p.CompensationMinimum)
			rj.SalaryMax = int(p.CompensationMaximum)
			rj.SalaryCurrency = strings.ToUpper(strings.TrimSpace(p.CompensationCurrency))
			rj.SalaryUnit = strings.ToLower(strings.TrimSpace(p.CompensationFrequency))
		}
		out = append(out, finishJob(rj))
	}
	return out, nil
}

// --- Teamtailor ---
// Public RSS feed: https://{token}.teamtailor.com/jobs.rss
func FetchTeamtailor(ctx context.Context, boardToken string) ([]RawJob, error) {
	reqURL := fmt.Sprintf("https://%s.teamtailor.com/jobs.rss", url.PathEscape(boardToken))
	return fetchRSSBoard(ctx, reqURL, "teamtailor")
}

// --- Dover ---
// Public careers API: https://app.dover.com/api/v1/careers-page/{token}/jobs
func FetchDover(ctx context.Context, boardToken string) ([]RawJob, error) {
	var resp struct {
		Results []struct {
			ID          string `json:"id"`
			Title       string `json:"title"`
			IsRemote    bool   `json:"is_remote"`
			Location    string `json:"location"`
			Department  string `json:"department"`
			Description string `json:"description"`
			CreatedAt   string `json:"created_at"`
			ApplyURL    string `json:"apply_url"`
		} `json:"results"`
	}
	reqURL := fmt.Sprintf("https://app.dover.com/api/v1/careers-page/%s/jobs?limit=500", url.PathEscape(boardToken))
	if err := fetchJSONLimit(ctx, reqURL, &resp, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(resp.Results))
	for _, j := range resp.Results {
		if j.ID == "" || strings.TrimSpace(j.Title) == "" {
			continue
		}
		applyURL := firstNonEmpty(j.ApplyURL, fmt.Sprintf("https://app.dover.com/apply/%s/%s", url.PathEscape(boardToken), url.PathEscape(j.ID)))
		out = append(out, finishJob(RawJob{
			ExternalID:  j.ID,
			Title:       j.Title,
			Location:    expandLocationCountryCodes(j.Location),
			Remote:      j.IsRemote || inferRemote(j.Location),
			Department:  j.Department,
			ApplyURL:    applyURL,
			Description: htmlToText(j.Description),
			PostedAt:    parseFeedTime(j.CreatedAt),
		}))
	}
	return out, nil
}

// --- JazzHR ---
// Public RSS/XML feed: https://{token}.applytojob.com/feeds/jobs
func fetchJazzHRListing(ctx context.Context, boardToken string) ([]RawJob, bool, error) {
	reqURL := fmt.Sprintf("https://%s.applytojob.com/feeds/jobs", url.PathEscape(boardToken))
	jobs, err := fetchRSSBoard(ctx, reqURL, "jazzhr")
	if err == nil {
		return jobs, true, nil
	}
	if ctx.Err() != nil {
		return nil, false, ctx.Err()
	}
	var statusError *rssStatusError
	var contentError *rssContentError
	missingFeed := errors.As(err, &statusError) && (statusError.status == http.StatusNotFound || statusError.status == http.StatusGone)
	if !missingFeed && !errors.As(err, &contentError) {
		return nil, false, err
	}
	boardURL := fmt.Sprintf("https://%s.applytojob.com/", url.PathEscape(boardToken))
	u, err := validatePublicCareerURL(ctx, boardURL)
	if err != nil {
		return nil, false, err
	}
	rules, _, err := fetchRobotsAndSitemaps(ctx, u)
	if err != nil {
		return nil, false, err
	}
	if !robotsAllowsPath(rules, "/") {
		return nil, false, fmt.Errorf("jazzhr: robots.txt disallows careers page")
	}
	body, err := fetchListingHTMLBytes(ctx, boardURL, maxBodyBytes)
	if err != nil {
		return nil, false, err
	}
	jobs = parseJazzHRListing(body, u)
	if len(jobs) == 0 {
		return nil, false, fmt.Errorf("jazzhr: feed unavailable and careers page has no recognized job listings")
	}
	// HTML is a fallback sample, never proof that jobs absent from it closed.
	return jobs, false, nil
}

var jazzHRListingRe = regexp.MustCompile(`(?is)<h3\b[^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>(.*?)</a>\s*</h3>\s*<ul\b[^>]*>(.*?)</ul>`)
var jazzHRLocationRe = regexp.MustCompile(`(?is)<li\b[^>]*>\s*<i\b[^>]*class=["'][^"']*\bfa-map-marker\b[^"']*["'][^>]*>.*?</i>(.*?)</li>`)

func parseJazzHRListing(body []byte, base *url.URL) []RawJob {
	var jobs []RawJob
	for _, row := range jazzHRListingRe.FindAllStringSubmatch(string(body), -1) {
		ref, err := url.Parse(html.UnescapeString(row[1]))
		if err != nil {
			continue
		}
		ref = base.ResolveReference(ref)
		parts := strings.Split(strings.Trim(ref.Path, "/"), "/")
		if ref.Scheme != base.Scheme || ref.Host != base.Host || ref.User != nil || len(parts) != 3 || parts[0] != "apply" || parts[1] == "" {
			continue
		}
		title := htmlToText(row[2])
		if title == "" {
			continue
		}
		location := htmlToText(firstSubmatch(jazzHRLocationRe, row[3]))
		jobs = append(jobs, finishJob(RawJob{ExternalID: parts[1], Title: title, Location: location, Remote: inferRemote(location), ApplyURL: ref.String()}))
	}
	return dedupeRawJobsByKey(jobs)
}

// --- Jobvite ---

var (
	jobviteRowRe              = regexp.MustCompile(`(?is)<tr\b[^>]*>.*?</tr>`)
	jobviteNameRe             = regexp.MustCompile(`(?is)<td\b[^>]*class=["'][^"']*\bjv-job-list-name\b[^"']*["'][^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>(.*?)</a>`)
	jobviteLocationRe         = regexp.MustCompile(`(?is)<td\b[^>]*class=["'][^"']*\bjv-job-list-location\b[^"']*["'][^>]*>(.*?)</td>`)
	jobviteFeaturedRe         = regexp.MustCompile(`(?is)<a\b[^>]*href=["']([^"']*/job/[^"']+)["'][^>]*>\s*<div\b[^>]*class=["'][^"']*\bjv-featured-job-title\b[^"']*["'][^>]*>(.*?)</div>(.*?)</a>`)
	jobviteFeaturedLocationRe = regexp.MustCompile(`(?is)<div\b[^>]*class=["'][^"']*\bjv-featured-job-location\b[^"']*["'][^>]*>(.*?)</div>`)
)

func FetchJobvite(ctx context.Context, boardToken string) ([]RawJob, error) {
	reqURL := fmt.Sprintf("https://jobs.jobvite.com/%s/", url.PathEscape(boardToken))
	body, err := fetchListingHTMLBytes(ctx, reqURL, maxContentBodyBytes)
	if err != nil {
		return nil, err
	}
	jobs := parseJobviteListing(string(body), boardToken)
	if len(jobs) == 0 {
		return nil, fmt.Errorf("jobvite: no job links found at %s", reqURL)
	}
	return jobs, nil
}

func parseJobviteListing(body, boardToken string) []RawJob {
	pathPrefix := "/" + boardToken + "/job/"
	seen := make(map[string]bool)
	out := make([]RawJob, 0)
	add := func(href, title, location string) {
		ref, err := url.Parse(html.UnescapeString(strings.TrimSpace(href)))
		if err != nil || (ref.Host != "" && !strings.EqualFold(ref.Host, "jobs.jobvite.com")) || !strings.HasPrefix(ref.Path, pathPrefix) {
			return
		}
		id := strings.TrimPrefix(ref.Path, pathPrefix)
		if id == "" || strings.Contains(id, "/") || seen[id] {
			return
		}
		title = htmlToText(title)
		if title == "" {
			return
		}
		seen[id] = true
		out = append(out, finishJob(RawJob{
			ExternalID: id,
			Title:      title,
			Location:   expandLocationCountryCodes(htmlToText(location)),
			ApplyURL:   "https://jobs.jobvite.com" + ref.RequestURI(),
		}))
	}
	for _, row := range jobviteRowRe.FindAllString(body, -1) {
		name := jobviteNameRe.FindStringSubmatch(row)
		if len(name) != 3 {
			continue
		}
		location := jobviteLocationRe.FindStringSubmatch(row)
		if len(location) == 2 {
			add(name[1], name[2], location[1])
		}
	}
	for _, featured := range jobviteFeaturedRe.FindAllStringSubmatch(body, -1) {
		location := jobviteFeaturedLocationRe.FindStringSubmatch(featured[3])
		if len(location) == 2 {
			add(featured[1], featured[2], location[1])
		}
	}
	return out
}

// --- Comeet ---
// Token can be "{uid}/{token}" or "{token}". Public careers embed JSON or HTML.
var comeetPositionsRe = regexp.MustCompile(`COMPANY_POSITIONS_DATA\s*=\s*(\[[\s\S]*?\]);`)

func FetchComeet(ctx context.Context, boardToken string) ([]RawJob, error) {
	uid, slug, hasSlash := strings.Cut(boardToken, "/")
	var reqURL string
	if hasSlash {
		reqURL = fmt.Sprintf("https://www.comeet.com/jobs/%s/%s", url.PathEscape(uid), url.PathEscape(slug))
	} else {
		reqURL = fmt.Sprintf("https://www.comeet.com/jobs/%s", url.PathEscape(boardToken))
	}
	body, err := fetchListingHTMLBytes(ctx, reqURL, maxContentBodyBytes)
	if err != nil {
		return nil, err
	}
	// Try JSON-LD first if embedded, then COMPANY_POSITIONS_DATA JS payload.
	if jsonJobs := extractJSONLDJobs(body, reqURL); len(jsonJobs) > 0 {
		return jsonJobs, nil
	}
	m := comeetPositionsRe.FindSubmatch(body)
	if len(m) != 2 {
		return nil, fmt.Errorf("comeet: no positions found at %s", reqURL)
	}
	var items []struct {
		UID         string `json:"uid"`
		Name        string `json:"name"`
		Department  string `json:"department"`
		PositionURL string `json:"position_url"`
		Employment  string `json:"employment_type"`
		TimeUpdated string `json:"time_updated"`
		Location    struct {
			Name     string `json:"name"`
			Country  string `json:"country"`
			City     string `json:"city"`
			IsRemote bool   `json:"is_remote"`
		} `json:"location"`
	}
	if err := json.Unmarshal(m[1], &items); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(items))
	for _, it := range items {
		if it.UID == "" || strings.TrimSpace(it.Name) == "" {
			continue
		}
		loc := firstNonEmpty(it.Location.Name, strings.Join(nonEmptyStrings(it.Location.City, it.Location.Country), ", "))
		out = append(out, finishJob(RawJob{
			ExternalID:     it.UID,
			Title:          it.Name,
			Location:       expandLocationCountryCodes(loc),
			Remote:         it.Location.IsRemote || inferRemote(loc),
			Department:     it.Department,
			ApplyURL:       firstNonEmpty(it.PositionURL, reqURL),
			PostedAt:       parseFeedTime(it.TimeUpdated),
			EmploymentType: it.Employment,
		}))
	}
	return out, nil
}

type rssStatusError struct {
	status        int
	provider, url string
}

func (e *rssStatusError) Error() string {
	return fmt.Sprintf("%s HTTP %d from %s", e.provider, e.status, e.url)
}

type rssContentError struct{ error }

func (e *rssContentError) Unwrap() error { return e.error }

// fetchRSSBoard parses standard RSS/Atom ATS feeds (Teamtailor, JazzHR, Jobvite, Taleo).
func fetchRSSBoard(ctx context.Context, reqURL, provider string) ([]RawJob, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9")
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	res, err := httpClient.Do(req)
	if err != nil {
		return nil, requestError(req.URL, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, &rssStatusError{status: res.StatusCode, provider: provider, url: redactedURL(req.URL)}
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, maxBodyBytes))
	if err != nil {
		return nil, err
	}
	jobs, err := parseRSSBytes(body)
	if err != nil {
		return nil, &rssContentError{err}
	}
	return jobs, nil
}

// parseRSSBytes decodes either an RSS 2.0 (<channel><item>) or Atom (<entry>)
// job feed into finished RawJob items.
func parseRSSBytes(raw []byte) ([]RawJob, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		// A complete board listing of zero roles closes every open role, so an
		// empty 200 must fail the poll rather than read as an empty board.
		return nil, fmt.Errorf("empty feed body")
	}
	if bytes.Contains(bytes.ToLower(trimmed[:minInt(len(trimmed), 256)]), []byte("<feed")) {
		var atom struct {
			Entries []struct {
				ID      string `xml:"id"`
				Title   string `xml:"title"`
				Updated string `xml:"updated"`
				Summary string `xml:"summary"`
				Content string `xml:"content"`
				Link    []struct {
					Href string `xml:"href,attr"`
					Rel  string `xml:"rel,attr"`
				} `xml:"link"`
				Category []struct {
					Term string `xml:"term,attr"`
				} `xml:"category"`
			} `xml:"entry"`
		}
		if err := xml.NewDecoder(bytes.NewReader(trimmed)).Decode(&atom); err == nil && len(atom.Entries) > 0 {
			out := make([]RawJob, 0, len(atom.Entries))
			for _, e := range atom.Entries {
				link := ""
				for _, l := range e.Link {
					if l.Href != "" && (l.Rel == "" || l.Rel == "alternate") {
						link = l.Href
						break
					}
				}
				title := strings.TrimSpace(e.Title)
				extID := strings.TrimSpace(firstNonEmpty(e.ID, link))
				if title == "" || extID == "" {
					continue
				}
				dept := ""
				if len(e.Category) > 0 {
					dept = strings.TrimSpace(e.Category[0].Term)
				}
				out = append(out, finishJob(RawJob{
					ExternalID:  extID,
					Title:       title,
					Remote:      inferRemote(title),
					Department:  dept,
					ApplyURL:    strings.TrimSpace(link),
					Description: htmlToText(firstNonEmpty(e.Content, e.Summary)),
					PostedAt:    parseFeedTime(e.Updated),
				}))
			}
			return out, nil
		}
	}
	var doc struct {
		XMLName xml.Name
		Channel struct {
			Items []struct {
				GUID        string `xml:"guid"`
				Title       string `xml:"title"`
				Link        string `xml:"link"`
				Description string `xml:"description"`
				PubDate     string `xml:"pubDate"`
				Category    string `xml:"category"`
				Location    string `xml:"location"`
			} `xml:"item"`
		} `xml:"channel"`
	}
	if err := xml.NewDecoder(bytes.NewReader(trimmed)).Decode(&doc); err != nil {
		return nil, err
	}
	// Any well-formed document decodes into doc; an HTML maintenance or login
	// page would otherwise read as a board with no open roles.
	switch doc.XMLName.Local {
	case "rss", "feed", "RDF":
	default:
		return nil, fmt.Errorf("not an RSS or Atom feed (root <%s>)", doc.XMLName.Local)
	}
	out := make([]RawJob, 0, len(doc.Channel.Items))
	for _, it := range doc.Channel.Items {
		title := strings.TrimSpace(it.Title)
		extID := strings.TrimSpace(firstNonEmpty(it.GUID, it.Link))
		if title == "" || extID == "" {
			continue
		}
		out = append(out, finishJob(RawJob{
			ExternalID:  extID,
			Title:       title,
			Location:    expandLocationCountryCodes(it.Location),
			Remote:      inferRemote(it.Location) || inferRemote(title),
			Department:  strings.TrimSpace(it.Category),
			ApplyURL:    strings.TrimSpace(it.Link),
			Description: htmlToText(it.Description),
			PostedAt:    parseFeedTime(it.PubDate),
		}))
	}
	return out, nil
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}
