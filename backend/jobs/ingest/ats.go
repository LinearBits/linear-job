// Package ingest contains ATS board clients and the normalised job DTO.
package ingest

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// RawJob is the provider-agnostic, normalised job before persistence.
// Description is plain text and deliberately excluded from ContentHash —
// formatting-only feed changes must not register as content updates.
// PostedAt is when the source says the employer published the posting; the
// zero value means the source didn't say, and must persist as null rather
// than falling back to any crawl timestamp.
type RawJob struct {
	ExternalID  string
	Title       string
	Location    string
	Remote      bool
	Department  string
	ApplyURL    string
	Description string
	PostedAt    time.Time
	ContentHash string
	// Salary values are the source's disclosed amounts in SalaryUnit. They take
	// precedence over parsing the description and are annualized at persistence.
	SalaryMin      int
	SalaryMax      int
	SalaryCurrency string
	SalaryUnit     string
	// Tags are feed-supplied skill/topic labels beyond the single value kept
	// as Department. Persisted into jobtrace_jobs.skills at upsert.
	Tags []string
	// Structured hints a source states outright (ATS workplace type, job
	// commitment, a new-grad or internship list). Raw source values are fine;
	// normalize.go maps them and falls back to the text when they are empty.
	WorkMode       string
	EmploymentType string
	Seniority      string
	Sponsorship    *bool
	Benefits       []string
	CompanySize    string
	Latitude       *float64
	Longitude      *float64
	// PostingURL is the source's own page for the posting when it differs
	// from ApplyURL; a link-out posting sends readers there.
	PostingURL string
}

// parseFeedTime parses a feed-supplied publish date, returning the zero time
// for anything absent or unparseable. Feeds vary: RFC3339 with an offset is
// the norm, but some emit a space-separated UTC datetime.
func parseFeedTime(s string) time.Time {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}
	}
	for _, layout := range []string{
		time.RFC3339,
		time.RFC1123Z,
		time.RFC1123,
		// RFC 822/2822 lets the day be one digit ("Tue, 4 Nov 2025 ..."), which
		// the zero-padded RFC1123 layouts refuse: those feed rows lost their
		// posted date and sorted behind every dated row under a fetch cap.
		"Mon, 2 Jan 2006 15:04:05 -0700",
		"Mon, 2 Jan 2006 15:04:05 MST",
		"2006-01-02 15:04:05 MST",
		"2006-01-02 15:04:05",
		"2006-01-02T15:04:05",
		"2006-01-02",
		"02/01/2006",
	} {
		if t, err := time.Parse(layout, s); err == nil {
			return t
		}
	}
	return time.Time{}
}

// unixFeedTime converts a feed's epoch value to a time, treating <=0 as
// "not supplied" so a missing field doesn't become 1970.
func unixFeedTime(sec int64) time.Time {
	if sec <= 0 {
		return time.Time{}
	}
	return time.Unix(sec, 0).UTC()
}

// hashContent produces a short, stable fingerprint for change detection.
// Only structural fields (title, location, department) are hashed — not
// HTML descriptions, which change formatting without real content changes.
func hashContent(title, location, department string) string {
	h := sha256.Sum256([]byte(
		strings.TrimSpace(title) + "|" +
			strings.TrimSpace(location) + "|" +
			strings.TrimSpace(department),
	))
	return fmt.Sprintf("%x", h[:8])
}

// hashJobContent extends hashContent with compensation and work-mode changes
// so company-website edits to salary brackets or remote/hybrid status emit an
// updated lifecycle event without churning legacy postings without those fields.
func hashJobContent(job RawJob) string {
	base := hashContent(job.Title, job.Location, job.Department)
	wm := strings.ToLower(strings.TrimSpace(job.WorkMode))
	if job.SalaryMin == 0 && job.SalaryMax == 0 && wm == "" {
		return base
	}
	h := sha256.Sum256([]byte(fmt.Sprintf("%s|sal:%d-%d-%s|wm:%s|rem:%t",
		base, job.SalaryMin, job.SalaryMax, strings.ToUpper(strings.TrimSpace(job.SalaryCurrency)), wm, job.Remote)))
	return fmt.Sprintf("%x", h[:8])
}

func inferRemote(location string) bool {
	loc := strings.ToLower(location)
	return strings.Contains(loc, "remote") || strings.Contains(loc, "anywhere")
}

// InferRemote reports whether a free-text location string explicitly marks a remote role.
func InferRemote(location string) bool {
	return inferRemote(location)
}

var httpClient = &http.Client{Timeout: 20 * time.Second, Transport: publicOnlyTransport, CheckRedirect: ingestRedirectPolicy}

const (
	maxBodyBytes = 10 << 20 // 10 MB guard for plain listing responses
	// Greenhouse ?content=true, Lever and Ashby inline every posting's full
	// description, so a large board's response dwarfs a plain listing (OpenAI's
	// Ashby board is ~15 MB) — cap them far higher.
	maxContentBodyBytes = 64 << 20 // 64 MB
)

func fetchJSON(ctx context.Context, url string, out any) error {
	return fetchJSONLimit(ctx, url, out, maxBodyBytes)
}

func fetchJSONLimit(ctx context.Context, url string, out any, limit int64) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	res, err := httpClient.Do(req)
	if err != nil {
		return requestError(req.URL, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return &sourceHTTPError{code: res.StatusCode, endpoint: redactedURL(req.URL)}
	}
	return decodeJSONLimit(res.Body, limit, out)
}

// --- Greenhouse ---

func FetchGreenhouse(ctx context.Context, boardToken string) ([]RawJob, error) {
	var resp struct {
		Jobs []struct {
			ID          int64  `json:"id"`
			Title       string `json:"title"`
			AbsoluteURL string `json:"absolute_url"`
			// Entity-escaped HTML, only present with ?content=true.
			Content string `json:"content"`
			// Greenhouse's publish date. Absent on some boards; `updated_at`
			// is deliberately NOT used as a stand-in — it tracks the last
			// edit, not when the employer posted.
			FirstPublished string `json:"first_published"`
			Location       struct {
				Name string `json:"name"`
			} `json:"location"`
			Offices []struct {
				Name     string `json:"name"`
				Location string `json:"location"`
			} `json:"offices"`
			Departments []struct {
				Name string `json:"name"`
			} `json:"departments"`
			Metadata []struct {
				Name  string `json:"name"`
				Value any    `json:"value"`
			} `json:"metadata"`
		} `json:"jobs"`
	}
	reqURL := fmt.Sprintf("https://boards-api.greenhouse.io/v1/boards/%s/jobs?content=true", url.PathEscape(boardToken))
	err := fetchJSONLimit(ctx, reqURL, &resp, maxContentBodyBytes)
	if err == nil && resp.Jobs == nil {
		err = errors.New("greenhouse: listing is missing the jobs array")
	}
	if err != nil {
		// A board large enough to blow past the content cap (or otherwise
		// failing on the heavy payload) still needs its listing synced for
		// gone-marking and ghost scores — fall back to the plain endpoint
		// with descriptions omitted rather than skipping the board entirely.
		plain := fmt.Sprintf("https://boards-api.greenhouse.io/v1/boards/%s/jobs", url.PathEscape(boardToken))
		resp.Jobs = nil
		if ferr := fetchJSON(ctx, plain, &resp); ferr != nil {
			return nil, err
		}
		if resp.Jobs == nil {
			return nil, errors.New("greenhouse: listing is missing the jobs array")
		}
	}
	out := make([]RawJob, 0, len(resp.Jobs))
	for _, j := range resp.Jobs {
		dept := ""
		if len(j.Departments) > 0 {
			dept = j.Departments[0].Name
		}
		loc := strings.TrimSpace(j.Location.Name)
		if loc == "" && len(j.Offices) > 0 {
			parts := make([]string, 0, len(j.Offices))
			for _, o := range j.Offices {
				if v := firstNonEmpty(o.Location, o.Name); v != "" {
					parts = append(parts, v)
				}
			}
			loc = strings.Join(parts, "; ")
		}
		title := strings.TrimSpace(j.Title)
		var workMode string
		for _, m := range j.Metadata {
			lk := strings.ToLower(m.Name)
			if strings.Contains(lk, "remote") || strings.Contains(lk, "workplace") || strings.Contains(lk, "location type") {
				if vs, ok := m.Value.(string); ok && vs != "" {
					workMode = vs
				}
			}
		}
		rj := RawJob{
			ExternalID:  fmt.Sprintf("%d", j.ID),
			Title:       title,
			Location:    loc,
			Remote:      inferRemote(loc) || strings.EqualFold(workMode, "remote"),
			Department:  dept,
			ApplyURL:    j.AbsoluteURL,
			Description: escapedHTMLToText(j.Content),
			PostedAt:    parseFeedTime(j.FirstPublished),
			WorkMode:    workMode,
		}
		rj.ContentHash = hashContent(title, loc, dept)
		out = append(out, rj)
	}
	return out, nil
}

// --- Lever ---

func FetchLever(ctx context.Context, companySlug string) ([]RawJob, error) {
	var resp []struct {
		ID               string `json:"id"`
		Text             string `json:"text"`
		HostedURL        string `json:"hostedUrl"`
		DescriptionPlain string `json:"descriptionPlain"`
		// Lever reports epoch MILLISECONDS here, not seconds.
		CreatedAt  int64 `json:"createdAt"`
		Categories struct {
			Department    string `json:"department"`
			Location      string `json:"location"`
			Commitment    string `json:"commitment"`
			WorkplaceType string `json:"workplaceType"`
		} `json:"categories"`
		// Lever documents workplaceType at the posting root (on-site | remote |
		// hybrid | unspecified); older payloads nest it under categories.
		WorkplaceType string `json:"workplaceType"`
		SalaryRange   *struct {
			Min      float64 `json:"min"`
			Max      float64 `json:"max"`
			Currency string  `json:"currency"`
			Interval string  `json:"interval"`
		} `json:"salaryRange"`
	}
	reqURL := fmt.Sprintf("https://api.lever.co/v0/postings/%s?mode=json", url.PathEscape(companySlug))
	if err := fetchJSONLimit(ctx, reqURL, &resp, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(resp))
	for _, j := range resp {
		title := strings.TrimSpace(j.Text)
		loc := j.Categories.Location
		dept := j.Categories.Department
		workplace := firstNonEmpty(j.WorkplaceType, j.Categories.WorkplaceType)
		remote := strings.EqualFold(workplace, "remote") || inferRemote(loc)
		rj := RawJob{
			ExternalID:     j.ID,
			Title:          title,
			Location:       loc,
			Remote:         remote,
			Department:     dept,
			ApplyURL:       j.HostedURL,
			Description:    NormalizeDescription(j.DescriptionPlain),
			PostedAt:       unixFeedTime(j.CreatedAt / 1000),
			WorkMode:       workplace,
			EmploymentType: j.Categories.Commitment,
		}
		if j.SalaryRange != nil && (j.SalaryRange.Min > 0 || j.SalaryRange.Max > 0) {
			rj.SalaryMin = int(j.SalaryRange.Min)
			rj.SalaryMax = int(j.SalaryRange.Max)
			rj.SalaryCurrency = strings.ToUpper(strings.TrimSpace(j.SalaryRange.Currency))
			rj.SalaryUnit = mapSalaryIntervalUnit(j.SalaryRange.Interval)
		}
		rj.ContentHash = hashContent(title, loc, dept)
		out = append(out, rj)
	}
	return out, nil
}

// --- Ashby ---

// ashbyTeam accepts Ashby payloads where team is either a string or {"name":"..."}.
type ashbyTeam struct {
	Name string
}

func (t *ashbyTeam) UnmarshalJSON(data []byte) error {
	if len(data) == 0 || string(data) == "null" {
		return nil
	}
	if data[0] == '"' {
		return json.Unmarshal(data, &t.Name)
	}
	var obj struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	t.Name = obj.Name
	return nil
}

func FetchAshby(ctx context.Context, jobBoardName string) ([]RawJob, error) {
	var resp struct {
		Jobs []struct {
			ID       string `json:"id"`
			Title    string `json:"title"`
			Location string `json:"location"`
			// Department comes nested under team in some Ashby responses.
			Department string    `json:"department"`
			Team       ashbyTeam `json:"team"`
			IsRemote   bool      `json:"isRemote"`
			// Nullable so boards omitting `isListed` are still treated as listed.
			IsListed       *bool  `json:"isListed"`
			WorkplaceType  string `json:"workplaceType"`
			EmploymentType string `json:"employmentType"`
			JobURL         string `json:"jobUrl"`
			PublishedAt    string `json:"publishedAt"`
			// Not every board payload exposes these; empty is fine.
			DescriptionPlain string `json:"descriptionPlain"`
			DescriptionHTML  string `json:"descriptionHtml"`
			Compensation     *struct {
				CompensationTierSummary string `json:"compensationTierSummary"`
				SummaryComponents       []struct {
					CompensationType string  `json:"compensationType"`
					Interval         string  `json:"interval"`
					CurrencyCode     string  `json:"currencyCode"`
					MinValue         float64 `json:"minValue"`
					MaxValue         float64 `json:"maxValue"`
				} `json:"summaryComponents"`
			} `json:"compensation"`
		} `json:"jobs"`
	}
	reqURL := fmt.Sprintf("https://api.ashbyhq.com/posting-api/job-board/%s?includeCompensation=true", url.PathEscape(jobBoardName))
	if err := fetchJSONLimit(ctx, reqURL, &resp, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(resp.Jobs))
	for _, j := range resp.Jobs {
		if j.IsListed != nil && !*j.IsListed {
			continue
		}
		title := strings.TrimSpace(j.Title)
		loc := j.Location
		dept := j.Department
		if dept == "" {
			dept = j.Team.Name
		}
		desc := NormalizeDescription(j.DescriptionPlain)
		if desc == "" {
			desc = NormalizeDescription(j.DescriptionHTML)
		}
		rj := RawJob{
			ExternalID:     j.ID,
			Title:          title,
			Location:       loc,
			Remote:         j.IsRemote || strings.EqualFold(strings.TrimSpace(j.WorkplaceType), "Remote") || inferRemote(loc),
			Department:     dept,
			ApplyURL:       j.JobURL,
			Description:    desc,
			PostedAt:       parseFeedTime(j.PublishedAt),
			WorkMode:       j.WorkplaceType,
			EmploymentType: j.EmploymentType,
		}
		if j.Compensation != nil {
			for _, sc := range j.Compensation.SummaryComponents {
				if strings.EqualFold(sc.CompensationType, "Salary") && (sc.MinValue > 0 || sc.MaxValue > 0) {
					rj.SalaryMin = int(sc.MinValue)
					rj.SalaryMax = int(sc.MaxValue)
					rj.SalaryCurrency = strings.ToUpper(strings.TrimSpace(sc.CurrencyCode))
					rj.SalaryUnit = mapSalaryIntervalUnit(sc.Interval)
					break
				}
			}
			if rj.SalaryMin == 0 && rj.SalaryMax == 0 && j.Compensation.CompensationTierSummary != "" {
				if parsed, ok := ParseCompRange(j.Compensation.CompensationTierSummary, "posting"); ok && parsed.Disclosed() {
					rj.SalaryMin = parsed.Min
					rj.SalaryMax = parsed.Max
					rj.SalaryCurrency = parsed.Currency
					rj.SalaryUnit = parsed.Unit
				}
			}
		}
		rj.ContentHash = hashContent(title, loc, dept)
		out = append(out, rj)
	}
	return out, nil
}

func mapSalaryIntervalUnit(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "per-hour-string", "hourly", "hour", "per_hour", "1 hour":
		return "hour"
	case "daily", "day", "per_day", "1 day":
		return "day"
	case "weekly", "week", "per_week", "1 week":
		return "week"
	case "monthly", "month", "per_month", "1 month":
		return "month"
	default:
		return "year"
	}
}

// --- Workable ---

func FetchWorkable(ctx context.Context, subdomain string) ([]RawJob, error) {
	var response struct {
		Jobs []struct {
			Title          string `json:"title"`
			Code           string `json:"code"`
			Shortcode      string `json:"shortcode"`
			Country        string `json:"country"`
			State          string `json:"state"`
			City           string `json:"city"`
			Department     string `json:"department"`
			Telecommuting  bool   `json:"telecommuting"`
			PublishedOn    string `json:"published_on"`
			URL            string `json:"url"`
			ApplicationURL string `json:"application_url"`
			Description    string `json:"description"`
			WorkplaceType  string `json:"workplace_type"`
			EmploymentType string `json:"employment_type"`
		} `json:"jobs"`
	}
	reqURL := fmt.Sprintf("https://www.workable.com/api/accounts/%s?details=true", url.PathEscape(subdomain))
	if err := fetchJSONLimit(ctx, reqURL, &response, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(response.Jobs))
	for _, item := range response.Jobs {
		title := strings.TrimSpace(item.Title)
		externalID := strings.TrimSpace(item.Shortcode)
		if externalID == "" {
			externalID = strings.TrimSpace(item.Code)
		}
		if title == "" || externalID == "" {
			continue
		}
		location := expandLocationCountryCodes(strings.Join(nonEmptyStrings(item.City, item.State, item.Country), ", "))
		applyURL := strings.TrimSpace(item.ApplicationURL)
		if applyURL == "" {
			applyURL = strings.TrimSpace(item.URL)
		}
		job := RawJob{
			ExternalID:  externalID,
			Title:       title,
			Location:    location,
			Remote:      item.Telecommuting || strings.EqualFold(item.WorkplaceType, "remote") || inferRemote(location),
			Department:  strings.TrimSpace(item.Department),
			ApplyURL:    applyURL,
			Description: htmlToText(item.Description),
			PostedAt:    parseFeedTime(item.PublishedOn),
			// workplace_type: on_site | hybrid | remote.
			WorkMode:       item.WorkplaceType,
			EmploymentType: item.EmploymentType,
		}
		job.ContentHash = hashContent(job.Title, job.Location, job.Department)
		out = append(out, job)
	}
	return out, nil
}

// --- Recruitee ---

func FetchRecruitee(ctx context.Context, subdomain string) ([]RawJob, error) {
	var response struct {
		Offers []struct {
			ID              int64  `json:"id"`
			GUID            string `json:"guid"`
			Title           string `json:"title"`
			Department      string `json:"department"`
			Location        string `json:"location"`
			Remote          bool   `json:"remote"`
			Hybrid          bool   `json:"hybrid"`
			OnSite          bool   `json:"on_site"`
			EmploymentType  string `json:"employment_type_code"`
			CareersURL      string `json:"careers_url"`
			CareersApplyURL string `json:"careers_apply_url"`
			Description     string `json:"description"`
			Requirements    string `json:"requirements"`
			PublishedAt     string `json:"published_at"`
		} `json:"offers"`
	}
	reqURL := fmt.Sprintf("https://%s.recruitee.com/api/offers/", url.PathEscape(subdomain))
	if err := fetchJSONLimit(ctx, reqURL, &response, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]RawJob, 0, len(response.Offers))
	for _, item := range response.Offers {
		title := strings.TrimSpace(item.Title)
		externalID := strings.TrimSpace(item.GUID)
		if externalID == "" && item.ID > 0 {
			externalID = strconv.FormatInt(item.ID, 10)
		}
		if title == "" || externalID == "" {
			continue
		}
		applyURL := strings.TrimSpace(item.CareersApplyURL)
		if applyURL == "" {
			applyURL = strings.TrimSpace(item.CareersURL)
		}
		description := strings.TrimSpace(strings.Join(nonEmptyStrings(item.Description, item.Requirements), "\n\n"))
		workMode := ""
		switch {
		case item.Remote:
			workMode = workModeRemote
		case item.Hybrid:
			workMode = workModeHybrid
		case item.OnSite:
			workMode = workModeOnSite
		}
		job := RawJob{
			WorkMode:       workMode,
			EmploymentType: item.EmploymentType,
			ExternalID:     externalID,
			Title:          title,
			Location:       strings.TrimSpace(item.Location),
			Remote:         item.Remote || inferRemote(item.Location),
			Department:     strings.TrimSpace(item.Department),
			ApplyURL:       applyURL,
			Description:    htmlToText(description),
			PostedAt:       parseFeedTime(item.PublishedAt),
		}
		job.ContentHash = hashContent(job.Title, job.Location, job.Department)
		out = append(out, job)
	}
	return out, nil
}

// FetchBoardListing fetches a board and reports whether the listing is the
// board's complete set of open postings. A capped listing (a huge Workday,
// SmartRecruiters, Eightfold, Oracle HCM, Amazon, or SuccessFactors site) must be persisted as partial, so a posting past the
// cap is not mistaken for one that closed.
func FetchBoardListing(ctx context.Context, atsProvider, boardToken string) ([]RawJob, bool, error) {
	jobs, complete, _, _, _, err := FetchBoardListingConditional(ctx, atsProvider, boardToken, "", "")
	return jobs, complete, err
}

// FetchBoardListingConditional fetches a company board, passing conditional HTTP
// validators where supported and returning updated ETag / Last-Modified values
// plus notModified=true when upstream returned 304 Not Modified.
func FetchBoardListingConditional(ctx context.Context, atsProvider, boardToken, prevETag, prevLastMod string) (jobs []RawJob, complete bool, notModified bool, etag string, lastModified string, err error) {
	switch atsProvider {
	case "greenhouse":
		jobs, err = FetchGreenhouse(ctx, boardToken)
	case "lever":
		jobs, err = FetchLever(ctx, boardToken)
	case "ashby":
		jobs, err = FetchAshby(ctx, boardToken)
	case "workable":
		jobs, err = FetchWorkable(ctx, boardToken)
	case "recruitee":
		jobs, err = FetchRecruitee(ctx, boardToken)
	case "smartrecruiters":
		jobs, complete, err = FetchSmartRecruiters(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "workday":
		jobs, complete, err = FetchWorkday(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "eightfold":
		jobs, complete, err = FetchEightfold(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "oraclehcm":
		jobs, complete, err = FetchOracleHCM(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "amazon":
		jobs, complete, err = FetchAmazon(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "atlassian":
		jobs, complete, err = FetchAtlassian(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "successfactors":
		jobs, complete, err = FetchSuccessFactors(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "rippling":
		jobs, err = FetchRippling(ctx, boardToken)
	case "gem":
		jobs, err = FetchGem(ctx, boardToken)
	case "breezy":
		jobs, err = FetchBreezy(ctx, boardToken)
	case "personio":
		jobs, err = FetchPersonio(ctx, boardToken)
	case "bamboohr":
		jobs, err = FetchBambooHR(ctx, boardToken)
	case "pinpoint":
		jobs, err = FetchPinpoint(ctx, boardToken)
	case "teamtailor":
		jobs, err = FetchTeamtailor(ctx, boardToken)
	case "dover":
		jobs, err = FetchDover(ctx, boardToken)
	case "jazzhr":
		jobs, complete, err = fetchJazzHRListing(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "jobvite":
		jobs, err = FetchJobvite(ctx, boardToken)
	case "comeet":
		jobs, err = FetchComeet(ctx, boardToken)
	// iCIMS, Phenom and Taleo read one search page, its embedded state, or at
	// most maxSitemapDetails detail pages: a sample of the board. Reported as
	// complete, every open role outside this poll's sample was marked gone.
	case "icims":
		jobs, err = FetchICIMS(ctx, boardToken)
		return jobs, false, false, "", "", err
	case "phenom":
		jobs, err = FetchPhenom(ctx, boardToken)
		return jobs, false, false, "", "", err
	case "taleo":
		jobs, err = FetchTaleo(ctx, boardToken)
		return jobs, false, false, "", "", err
	case "bullhorn":
		jobs, complete, err = FetchBullhorn(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "oorwin":
		jobs, complete, err = FetchOorwin(ctx, boardToken)
		return jobs, complete, false, "", "", err
	case "career_jsonld":
		res, fetchErr := FetchCareerJSONLDWithCache(ctx, boardToken, prevETag, prevLastMod)
		return res.Jobs, false, res.NotModified, res.ETag, res.LastModified, fetchErr
	default:
		return nil, false, false, "", "", fmt.Errorf("unsupported ATS provider %q", atsProvider)
	}
	return jobs, err == nil, false, "", "", err
}
