package ingest

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// ATSProviders lists every per-company board provider FetchBoard can poll,
// in the order the console offers them.
var ATSProviders = []string{
	"greenhouse", "lever", "ashby", "workable", "recruitee", "smartrecruiters",
	"workday", "rippling", "gem", "breezy", "personio", "bamboohr",
	"eightfold", "oraclehcm", "amazon", "atlassian", "successfactors",
	"pinpoint", "teamtailor", "dover", "jazzhr", "jobvite", "comeet",
	"icims", "phenom", "taleo", "career_jsonld", "oorwin", "bullhorn",
}

// IsATSProvider reports whether FetchBoard can poll a provider.
func IsATSProvider(provider string) bool {
	for _, p := range ATSProviders {
		if p == provider {
			return true
		}
	}
	return false
}

var (
	plainBoardTokenRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`)
	// dottedBoardTokenRe allows the domain-like ids Ashby and Lever hand out
	// ("mistral.ai", "careers.mural"): dots only between other characters.
	dottedBoardTokenRe = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9_-]|\.[A-Za-z0-9_-]){0,127}$`)
	// workdayBoardTokenRe is "{tenant}.{wdN}/{site}": the career site's host
	// labels and its site id, e.g. "nvidia.wd5/NVIDIAExternalCareerSite".
	workdayBoardTokenRe = regexp.MustCompile(`^([a-z0-9][a-z0-9-]{0,62})\.(wd\d{1,3})/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$`)
)

// ValidBoardToken reports whether a token is a well-formed public board id
// for its provider.
func ValidBoardToken(provider, token string) bool {
	switch provider {
	case "bullhorn":
		return validBullhornPortal(token)
	case "oorwin":
		return plainBoardTokenRe.MatchString(token) && !reservedSubdomains[strings.ToLower(token)]
	case "workday":
		return workdayBoardTokenRe.MatchString(token)
	case "eightfold":
		return validEightfoldToken(token)
	case "oraclehcm":
		return oracleHCMBoardTokenRe.MatchString(token)
	case "amazon":
		return token == amazonBoardToken
	case "atlassian":
		return token == atlassianBoardToken
	case "successfactors":
		return validSuccessFactorsToken(token)
	case "comeet":
		if uid, slug, ok := strings.Cut(token, "/"); ok {
			return dottedBoardTokenRe.MatchString(uid) && dottedBoardTokenRe.MatchString(slug)
		}
		return dottedBoardTokenRe.MatchString(token)
	case "icims":
		lower := strings.ToLower(strings.TrimSpace(token))
		if strings.HasSuffix(lower, ".icims.com") && dottedBoardTokenRe.MatchString(lower) {
			return true
		}
		return plainBoardTokenRe.MatchString(token)
	case "phenom":
		trimmed := strings.TrimSpace(token)
		if u, err := url.Parse(trimmed); err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" {
			return true
		}
		return dottedBoardTokenRe.MatchString(trimmed) && strings.Contains(trimmed, ".")
	case "taleo":
		trimmed := strings.TrimSpace(token)
		if u, err := url.Parse(trimmed); err == nil && (u.Scheme == "https" || u.Scheme == "http") && strings.HasSuffix(strings.ToLower(u.Hostname()), ".taleo.net") {
			return true
		}
		if host, section, ok := strings.Cut(trimmed, "/"); ok {
			return strings.HasSuffix(strings.ToLower(host), ".taleo.net") && dottedBoardTokenRe.MatchString(host) && plainBoardTokenRe.MatchString(section)
		}
		return plainBoardTokenRe.MatchString(trimmed)
	case "career_jsonld":
		u, err := url.Parse(strings.TrimSpace(token))
		return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != ""
	case "recruitee", "breezy", "personio", "bamboohr", "pinpoint", "teamtailor", "jazzhr", "jobvite":
		// The token is a host label or path key on these providers.
		return plainBoardTokenRe.MatchString(token)
	}
	return dottedBoardTokenRe.MatchString(token)
}

// fetchJSONRequest runs a prepared request and decodes a JSON body.
func fetchJSONRequest(req *http.Request, out any, limit int64) error {
	req.Header.Set("Accept", "application/json")
	if req.Header.Get("User-Agent") == "" {
		req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	}
	res, err := httpClient.Do(req)
	if err != nil {
		return requestError(req.URL, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d from %s", res.StatusCode, redactedURL(req.URL))
	}
	return decodeJSONLimit(res.Body, limit, out)
}

func finishJob(job RawJob) RawJob {
	job.Title = strings.TrimSpace(job.Title)
	job.Location = strings.TrimSpace(job.Location)
	job.Department = strings.TrimSpace(job.Department)
	job.ApplyURL = strings.TrimSpace(job.ApplyURL)
	if !job.Remote {
		job.Remote = inferRemote(job.Location)
	}
	job.ContentHash = hashJobContent(job)
	return job
}

// --- SmartRecruiters ---

const smartRecruitersPageSize = 100
const smartRecruitersMaxPages = 100

// FetchSmartRecruiters reads a company's public postings, 100 a page. It
// reports complete=false when the board holds more than the page cap.
func FetchSmartRecruiters(ctx context.Context, companyID string) ([]RawJob, bool, error) {
	type posting struct {
		ID           string `json:"id"`
		Name         string `json:"name"`
		ReleasedDate string `json:"releasedDate"`
		Location     struct {
			City        string `json:"city"`
			Region      string `json:"region"`
			Country     string `json:"country"`
			Remote      bool   `json:"remote"`
			FullLocaton string `json:"fullLocation"`
		} `json:"location"`
		Department struct {
			Label string `json:"label"`
		} `json:"department"`
		Function struct {
			Label string `json:"label"`
		} `json:"function"`
	}
	var out []RawJob
	total := 0
	for page := 0; page < smartRecruitersMaxPages; page++ {
		var resp struct {
			TotalFound int       `json:"totalFound"`
			Content    []posting `json:"content"`
		}
		reqURL := fmt.Sprintf("https://api.smartrecruiters.com/v1/companies/%s/postings?limit=%d&offset=%d",
			url.PathEscape(companyID), smartRecruitersPageSize, page*smartRecruitersPageSize)
		if err := fetchJSON(ctx, reqURL, &resp); err != nil {
			return out, false, err
		}
		total = max(total, resp.TotalFound)
		for _, p := range resp.Content {
			location := p.Location.FullLocaton
			if location == "" {
				location = strings.Join(nonEmptyStrings(p.Location.City, p.Location.Region, strings.ToUpper(p.Location.Country)), ", ")
			}
			department := p.Department.Label
			if department == "" {
				department = p.Function.Label
			}
			out = append(out, finishJob(RawJob{
				ExternalID: p.ID,
				Title:      p.Name,
				Location:   expandLocationCountryCodes(location),
				Remote:     p.Location.Remote,
				Department: department,
				ApplyURL:   fmt.Sprintf("https://jobs.smartrecruiters.com/%s/%s", url.PathEscape(companyID), url.PathEscape(p.ID)),
				PostedAt:   parseFeedTime(p.ReleasedDate),
			}))
		}
		if len(resp.Content) < smartRecruitersPageSize || (total > 0 && len(out) >= total) {
			break
		}
	}
	return out, total > 0 && len(out) >= total, nil
}

// --- Workday ---

const workdayPageSize = 20
const workdayMaxPages = 200

var (
	workdayPostedDaysRe = regexp.MustCompile(`(?i)posted\s+(\d+)\s+days?\s+ago`)
	workdayLocationsRe  = regexp.MustCompile(`(?i)^\d+\s+locations?$`)
)

// workdayPostedAt reads Workday's relative "Posted 3 Days Ago" label. "30+
// Days Ago" and anything unrecognized read as unknown.
func workdayPostedAt(label string, now time.Time) time.Time {
	now = now.UTC()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	lower := strings.ToLower(strings.TrimSpace(label))
	switch {
	case strings.Contains(lower, "+"):
		return time.Time{}
	case strings.Contains(lower, "today"):
		return today
	case strings.Contains(lower, "yesterday"):
		return today.AddDate(0, 0, -1)
	}
	if m := workdayPostedDaysRe.FindStringSubmatch(lower); len(m) == 2 {
		if days, err := strconv.Atoi(m[1]); err == nil {
			return today.AddDate(0, 0, -days)
		}
	}
	return time.Time{}
}

// workdayPathLocation reads the primary location Workday puts in a posting's
// path ("/job/US-CA-Santa-Clara/…" → "Santa Clara, CA, US"), used when the
// listing only says "3 Locations".
func workdayPathLocation(externalPath string) string {
	parts := strings.Split(strings.Trim(externalPath, "/"), "/")
	if len(parts) < 2 || parts[0] != "job" {
		return ""
	}
	segment, _ := url.PathUnescape(parts[1])
	words := strings.Split(segment, "-")
	if len(words) >= 3 && len(words[0]) == 2 && len(words[1]) == 2 &&
		strings.ToUpper(words[0]) == words[0] && strings.ToUpper(words[1]) == words[1] {
		return strings.Join(words[2:], " ") + ", " + words[1] + ", " + words[0]
	}
	return strings.Join(words, " ")
}

// FetchWorkday reads a Workday career site's newest postings through the
// site's own search endpoint, 20 a page up to workdayMaxPages. The token is
// "{tenant}.{wdN}/{site}". complete=false when the site holds more than that.
func FetchWorkday(ctx context.Context, token string) ([]RawJob, bool, error) {
	m := workdayBoardTokenRe.FindStringSubmatch(token)
	if len(m) != 4 {
		return nil, false, fmt.Errorf("workday token %q must look like tenant.wd5/Site", token)
	}
	tenant, wd, site := m[1], m[2], m[3]
	base := fmt.Sprintf("https://%s.%s.myworkdayjobs.com", tenant, wd)
	// DNS replaces underscores in Workday tenant IDs with hyphens; CXS requires the original ID.
	apiTenant := strings.ReplaceAll(tenant, "-", "_")
	endpoint := fmt.Sprintf("%s/wday/cxs/%s/%s/jobs", base, apiTenant, site)
	now := time.Now()
	out, seen, total := []RawJob(nil), map[string]bool{}, -1
	for page := 0; page < workdayMaxPages; page++ {
		body, _ := json.Marshal(map[string]any{
			"appliedFacets": map[string]any{},
			"limit":         workdayPageSize,
			"offset":        page * workdayPageSize,
			"searchText":    "",
		})
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
		if err != nil {
			return out, false, err
		}
		req.Header.Set("Content-Type", "application/json")
		var resp struct {
			Total       int `json:"total"`
			JobPostings []struct {
				Title         string   `json:"title"`
				ExternalPath  string   `json:"externalPath"`
				LocationsText string   `json:"locationsText"`
				PostedOn      string   `json:"postedOn"`
				BulletFields  []string `json:"bulletFields"`
			} `json:"jobPostings"`
		}
		if err := fetchJSONRequest(req, &resp, maxBodyBytes); err != nil {
			return out, false, err
		}
		// Workday reports the total on the first page only.
		if total < 0 || resp.Total > 0 {
			total = max(total, resp.Total)
		}
		for _, p := range resp.JobPostings {
			if strings.TrimSpace(p.ExternalPath) == "" || seen[p.ExternalPath] {
				continue
			}
			seen[p.ExternalPath] = true
			externalID := p.ExternalPath
			if len(p.BulletFields) > 0 && strings.TrimSpace(p.BulletFields[0]) != "" {
				externalID = strings.TrimSpace(p.BulletFields[0])
			}
			location := p.LocationsText
			if workdayLocationsRe.MatchString(strings.TrimSpace(location)) || strings.TrimSpace(location) == "" {
				location = workdayPathLocation(p.ExternalPath)
			}
			out = append(out, finishJob(RawJob{
				ExternalID: externalID,
				Title:      p.Title,
				Location:   expandLocationCountryCodes(location),
				ApplyURL:   base + "/" + site + p.ExternalPath,
				PostedAt:   workdayPostedAt(p.PostedOn, now),
			}))
		}
		if len(resp.JobPostings) < workdayPageSize || (total > 0 && len(out) >= total) {
			break
		}
		if !sleepOrDone(ctx, 250*time.Millisecond) {
			return out, false, ctx.Err()
		}
	}
	return out, total > 0 && len(out) >= total, nil
}

// --- Rippling ---

func FetchRippling(ctx context.Context, slug string) ([]RawJob, error) {
	var resp []struct {
		UUID       string `json:"uuid"`
		Name       string `json:"name"`
		URL        string `json:"url"`
		Department struct {
			Label string `json:"label"`
		} `json:"department"`
		WorkLocation struct {
			Label string `json:"label"`
		} `json:"workLocation"`
	}
	reqURL := fmt.Sprintf("https://api.rippling.com/platform/api/ats/v1/board/%s/jobs", url.PathEscape(slug))
	if err := fetchJSON(ctx, reqURL, &resp); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(resp))
	for _, p := range resp {
		applyURL := p.URL
		if applyURL == "" {
			applyURL = fmt.Sprintf("https://ats.rippling.com/%s/jobs/%s", url.PathEscape(slug), url.PathEscape(p.UUID))
		}
		out = append(out, finishJob(RawJob{
			ExternalID: p.UUID,
			Title:      p.Name,
			Location:   expandLocationCountryCodes(p.WorkLocation.Label),
			Department: p.Department.Label,
			ApplyURL:   applyURL,
		}))
	}
	return out, nil
}

// --- Gem ---

func FetchGem(ctx context.Context, board string) ([]RawJob, error) {
	var resp []struct {
		ID               string `json:"id"`
		Title            string `json:"title"`
		AbsoluteURL      string `json:"absolute_url"`
		ContentPlain     string `json:"content_plain"`
		Content          string `json:"content"`
		FirstPublishedAt string `json:"first_published_at"`
		LocationType     string `json:"location_type"`
		Location         struct {
			Name string `json:"name"`
		} `json:"location"`
		Departments []struct {
			Name string `json:"name"`
		} `json:"departments"`
	}
	reqURL := fmt.Sprintf("https://api.gem.com/job_board/v0/%s/job_posts/", url.PathEscape(board))
	if err := fetchJSONLimit(ctx, reqURL, &resp, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(resp))
	for _, p := range resp {
		department := ""
		if len(p.Departments) > 0 {
			department = p.Departments[0].Name
		}
		description := strings.TrimSpace(p.ContentPlain)
		if description == "" {
			description = htmlToText(p.Content)
		}
		out = append(out, finishJob(RawJob{
			ExternalID:  p.ID,
			Title:       p.Title,
			Location:    p.Location.Name,
			Remote:      strings.EqualFold(p.LocationType, "remote"),
			Department:  department,
			ApplyURL:    p.AbsoluteURL,
			Description: description,
			PostedAt:    parseFeedTime(p.FirstPublishedAt),
		}))
	}
	return out, nil
}

// --- Breezy HR ---

func FetchBreezy(ctx context.Context, subdomain string) ([]RawJob, error) {
	var resp []struct {
		ID            string `json:"id"`
		Name          string `json:"name"`
		URL           string `json:"url"`
		PublishedDate string `json:"published_date"`
		Department    string `json:"department"`
		Location      struct {
			Name     string `json:"name"`
			IsRemote bool   `json:"is_remote"`
			Country  struct {
				Name string `json:"name"`
			} `json:"country"`
		} `json:"location"`
	}
	reqURL := fmt.Sprintf("https://%s.breezy.hr/json", url.PathEscape(subdomain))
	if err := fetchJSON(ctx, reqURL, &resp); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(resp))
	for _, p := range resp {
		location := p.Location.Name
		if country := strings.TrimSpace(p.Location.Country.Name); country != "" && !strings.Contains(location, country) {
			location = strings.Join(nonEmptyStrings(location, country), ", ")
		}
		out = append(out, finishJob(RawJob{
			ExternalID: p.ID,
			Title:      p.Name,
			Location:   location,
			Remote:     p.Location.IsRemote,
			Department: p.Department,
			ApplyURL:   p.URL,
			PostedAt:   parseFeedTime(p.PublishedDate),
		}))
	}
	return out, nil
}

// --- Personio ---

var (
	personioCareerLinkRe     = regexp.MustCompile(`(?is)<a\b[^>]*\bhref=["']/job/([^"'/?#]+)[^"']*["'][^>]*>(.*?)</a>`)
	personioCareerTitleRe    = regexp.MustCompile(`(?is)<h3\b[^>]*\bclass=["'][^"']*\bjb-title\b[^"']*["'][^>]*>(.*?)</h3>`)
	personioCareerLocationRe = regexp.MustCompile(`(?is)<span\b[^>]*\bclass=["'][^"']*\bpage_jobMetaText[^"']*["'][^>]*>(.*?)</span>`)
)

func parsePersonioCareerPage(body []byte, subdomain string) ([]RawJob, error) {
	out := make([]RawJob, 0)
	seen := make(map[string]bool)
	for _, link := range personioCareerLinkRe.FindAllSubmatch(body, -1) {
		id := strings.TrimSpace(string(link[1]))
		name := personioCareerTitleRe.FindSubmatch(link[2])
		if id == "" || len(name) != 2 || seen[id] {
			continue
		}
		title := htmlToText(string(name[1]))
		if title == "" {
			continue
		}
		seen[id] = true
		location := ""
		if match := personioCareerLocationRe.FindSubmatch(link[2]); len(match) == 2 {
			location = htmlToText(string(match[1]))
		}
		out = append(out, finishJob(RawJob{
			ExternalID: id,
			Title:      title,
			Location:   location,
			Remote:     inferRemote(location),
			ApplyURL:   fmt.Sprintf("https://%s.jobs.personio.com/job/%s", subdomain, url.PathEscape(id)),
		}))
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("personio: no job links found on public career page")
	}
	return out, nil
}

func fetchPersonioCareerPage(ctx context.Context, subdomain string) ([]RawJob, error) {
	reqURL := fmt.Sprintf("https://%s.jobs.personio.com/", url.PathEscape(subdomain))
	body, err := fetchListingHTMLBytes(ctx, reqURL, maxBodyBytes)
	if err != nil {
		return nil, err
	}
	return parsePersonioCareerPage(body, subdomain)
}

func FetchPersonio(ctx context.Context, subdomain string) ([]RawJob, error) {
	var feed struct {
		XMLName   xml.Name
		Positions []struct {
			ID              string `xml:"id"`
			Office          string `xml:"office"`
			Department      string `xml:"department"`
			Name            string `xml:"name"`
			CreatedAt       string `xml:"createdAt"`
			JobDescriptions struct {
				Items []struct {
					Name  string `xml:"name"`
					Value string `xml:"value"`
				} `xml:"jobDescription"`
			} `xml:"jobDescriptions"`
		} `xml:"position"`
	}
	host := fmt.Sprintf("%s.jobs.personio.de", url.PathEscape(subdomain))
	if err := fetchXML(ctx, "https://"+host+"/xml?language=en", &feed); err != nil {
		if !strings.HasPrefix(err.Error(), "HTTP 404 from ") {
			return nil, err
		}
		host = fmt.Sprintf("%s.jobs.personio.com", url.PathEscape(subdomain))
		if err := fetchXML(ctx, "https://"+host+"/xml?language=en", &feed); err != nil {
			if strings.HasPrefix(err.Error(), "HTTP 404 from ") {
				return fetchPersonioCareerPage(ctx, subdomain)
			}
			return nil, err
		}
	}
	// Any well-formed page decodes into feed; only Personio's own root may
	// stand for the complete listing, or an error page closes every role.
	if feed.XMLName.Local != "workzag-jobs" {
		return nil, fmt.Errorf("personio: %s answered <%s>, not a job feed", host, feed.XMLName.Local)
	}
	out := make([]RawJob, 0, len(feed.Positions))
	for _, p := range feed.Positions {
		var description strings.Builder
		for _, item := range p.JobDescriptions.Items {
			if text := htmlToText(item.Value); text != "" {
				if description.Len() > 0 {
					description.WriteString("\n\n")
				}
				if name := strings.TrimSpace(item.Name); name != "" {
					description.WriteString(name + "\n")
				}
				description.WriteString(text)
			}
		}
		id := strings.TrimSpace(p.ID)
		out = append(out, finishJob(RawJob{
			ExternalID:  id,
			Title:       p.Name,
			Location:    p.Office,
			Department:  p.Department,
			ApplyURL:    fmt.Sprintf("https://%s/job/%s", host, url.PathEscape(id)),
			Description: description.String(),
			PostedAt:    parseFeedTime(p.CreatedAt),
		}))
	}
	return out, nil
}

// --- BambooHR ---

func FetchBambooHR(ctx context.Context, subdomain string) ([]RawJob, error) {
	var resp struct {
		Result []struct {
			ID              json.Number `json:"id"`
			JobOpeningName  string      `json:"jobOpeningName"`
			DepartmentLabel string      `json:"departmentLabel"`
			IsRemote        any         `json:"isRemote"`
			LocationType    string      `json:"locationType"`
			Location        struct {
				City  string `json:"city"`
				State string `json:"state"`
			} `json:"location"`
			ATSLocation struct {
				City    string `json:"city"`
				State   string `json:"state"`
				Country string `json:"country"`
			} `json:"atsLocation"`
		} `json:"result"`
	}
	reqURL := fmt.Sprintf("https://%s.bamboohr.com/careers/list", url.PathEscape(subdomain))
	if err := fetchJSON(ctx, reqURL, &resp); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(resp.Result))
	for _, p := range resp.Result {
		id := p.ID.String()
		location := strings.Join(nonEmptyStrings(p.ATSLocation.City, p.ATSLocation.State, p.ATSLocation.Country), ", ")
		if location == "" {
			location = strings.Join(nonEmptyStrings(p.Location.City, p.Location.State), ", ")
		}
		remote := p.LocationType == "1" || strings.EqualFold(p.LocationType, "remote")
		switch v := p.IsRemote.(type) {
		case bool:
			remote = remote || v
		case string:
			remote = remote || v == "1" || strings.EqualFold(v, "true")
		}
		out = append(out, finishJob(RawJob{
			ExternalID: id,
			Title:      p.JobOpeningName,
			Location:   location,
			Remote:     remote,
			Department: p.DepartmentLabel,
			ApplyURL:   fmt.Sprintf("https://%s.bamboohr.com/careers/%s", subdomain, url.PathEscape(id)),
		}))
	}
	return out, nil
}
