package ingest

import (
	"context"
	"fmt"
	"html"
	"math"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Meta-search API feeds (keyed). These adapters index multi-board job
// listings (LinkedIn, Indeed, Glassdoor, ZipRecruiter, direct employer sites)
// via licensed aggregator APIs and skip cleanly until configured.

var (
	serpAPIBaseURL  = "https://serpapi.com/search.json"
	jsearchBaseURL  = "https://jsearch.p.rapidapi.com/search-v2"
	serpRelativeAgo = regexp.MustCompile(`(?i)\b(\d+)\s*(hour|hours|hr|hrs|day|days|week|weeks|month|months)\s*ago\b`)
)

func parseRelativePostedAt(raw string, now time.Time) time.Time {
	s := strings.TrimSpace(raw)
	if s == "" {
		return time.Time{}
	}
	if t := parseFeedTime(s); !t.IsZero() {
		return t
	}
	m := serpRelativeAgo.FindStringSubmatch(s)
	if len(m) != 3 {
		return time.Time{}
	}
	n, err := strconv.Atoi(m[1])
	if err != nil || n < 0 {
		return time.Time{}
	}
	unit := strings.ToLower(m[2])
	switch {
	case strings.HasPrefix(unit, "hour"), strings.HasPrefix(unit, "hr"):
		return now.Add(-time.Duration(n) * time.Hour)
	case strings.HasPrefix(unit, "day"):
		return now.AddDate(0, 0, -n)
	case strings.HasPrefix(unit, "week"):
		return now.AddDate(0, 0, -7*n)
	case strings.HasPrefix(unit, "month"):
		return now.AddDate(0, -n, 0)
	}
	return time.Time{}
}

// pickPreferredMetaApplyURL prefers a direct ATS/employer URL over generic
// aggregator links when an aggregated job lists multiple apply_options.
func pickPreferredMetaApplyURL(fallback string, options []struct {
	Title string `json:"title"`
	Link  string `json:"link"`
}) string {
	best := strings.TrimSpace(fallback)
	bestPriority := int32(-1)
	for _, opt := range options {
		link := strings.TrimSpace(opt.Link)
		if link == "" {
			continue
		}
		var prio int32 = 10
		if ref, ok := ParseATSBoardURL(link); ok {
			prio = SourcePriority(ref.Provider)
		} else if !strings.Contains(strings.ToLower(link), "google.com") {
			prio = 40
		}
		if prio > bestPriority {
			bestPriority = prio
			best = link
		}
	}
	return best
}

func metaSearchPageLimit(envName string) (int, error) {
	value := strings.TrimSpace(os.Getenv(envName))
	if value == "" {
		return 5, nil
	}
	pages, err := strconv.Atoi(value)
	if err != nil || pages < 1 || pages > 5 {
		return 0, fmt.Errorf("invalid %s: expected 1–5", envName)
	}
	return pages, nil
}

// FetchSerpAPI pulls Google Jobs aggregated listings (indexing LinkedIn,
// Indeed, Glassdoor, ZipRecruiter, and direct ATS boards) via SerpAPI.
func FetchSerpAPI(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	apiKey := strings.TrimSpace(os.Getenv("SERPAPI_API_KEY"))
	if apiKey == "" {
		return nil, nil
	}
	queriesRaw := strings.TrimSpace(os.Getenv("SERPAPI_QUERY"))
	if queriesRaw == "" {
		queriesRaw = "software engineer"
	}
	location := strings.TrimSpace(os.Getenv("SERPAPI_LOCATION"))
	maxPages, err := metaSearchPageLimit("SERPAPI_MAX_PAGES")
	if err != nil {
		return nil, err
	}

	var out []CompanyJob
	seen := map[string]bool{}
	now := time.Now().UTC()

	var pageErr error
	for _, queryText := range nonEmptyStrings(strings.Split(queriesRaw, ";")...) {
		nextToken := ""
		for page := 0; page < maxPages && len(out) < limit; page++ {
			q := url.Values{}
			q.Set("engine", "google_jobs")
			q.Set("q", queryText)
			q.Set("api_key", apiKey)
			q.Set("hl", "en")
			if location != "" {
				q.Set("location", location)
			}
			if nextToken != "" {
				q.Set("next_page_token", nextToken)
			}
			var resp struct {
				Error       string `json:"error"`
				JobsResults []struct {
					JobID       string   `json:"job_id"`
					Title       string   `json:"title"`
					CompanyName string   `json:"company_name"`
					Location    string   `json:"location"`
					Description string   `json:"description"`
					Thumbnail   string   `json:"thumbnail"`
					Extensions  []string `json:"extensions"`
					Detected    struct {
						PostedAt     string `json:"posted_at"`
						ScheduleType string `json:"schedule_type"`
						Salary       string `json:"salary"`
						WorkFromHome bool   `json:"work_from_home"`
					} `json:"detected_extensions"`
					ApplyOptions []struct {
						Title string `json:"title"`
						Link  string `json:"link"`
					} `json:"apply_options"`
					ShareLink string `json:"share_link"`
				} `json:"jobs_results"`
				SerpapiPagination struct {
					NextPageToken string `json:"next_page_token"`
				} `json:"serpapi_pagination"`
			}
			reqURL := serpAPIBaseURL + "?" + q.Encode()
			if err := fetchJSONLimit(ctx, reqURL, &resp, maxContentBodyBytes); err != nil {
				if len(out) == 0 {
					return nil, fmt.Errorf("serpapi: %w", err)
				}
				if pageErr == nil {
					pageErr = fmt.Errorf("serpapi: %q page %d: %w", queryText, page, err)
				}
				break
			}
			if resp.Error != "" && len(resp.JobsResults) == 0 {
				if len(out) == 0 {
					return nil, fmt.Errorf("serpapi: %s", resp.Error)
				}
				break
			}
			for _, r := range resp.JobsResults {
				if len(out) >= limit {
					break
				}
				applyURL := pickPreferredMetaApplyURL(r.ShareLink, r.ApplyOptions)
				extID := strings.TrimSpace(r.JobID)
				if extID == "" {
					extID = applyURL
				}
				company := strings.TrimSpace(html.UnescapeString(r.CompanyName))
				title := strings.TrimSpace(html.UnescapeString(r.Title))
				if extID == "" || company == "" || title == "" || applyURL == "" {
					continue
				}
				key := "serpapi-" + extID
				if seen[key] {
					continue
				}
				seen[key] = true
				loc := strings.TrimSpace(r.Location)
				if strings.EqualFold(loc, "Anywhere") {
					loc = "Remote"
				}
				isRemote := r.Detected.WorkFromHome || inferRemote(loc) || inferRemote(title)
				job := RawJob{
					ExternalID:     key,
					Title:          title,
					Location:       expandLocationCountryCodes(loc),
					Remote:         isRemote,
					EmploymentType: strings.TrimSpace(r.Detected.ScheduleType),
					ApplyURL:       applyURL,
					Description:    strings.TrimSpace(html.UnescapeString(r.Description)),
					PostedAt:       parseRelativePostedAt(r.Detected.PostedAt, now),
				}
				if r.Detected.WorkFromHome {
					job.WorkMode = "remote"
				}
				if comp, ok := ParseCompRange(r.Detected.Salary, "posting"); ok {
					job.SalaryMin = comp.Min
					job.SalaryMax = comp.Max
					job.SalaryCurrency = comp.Currency
					job.SalaryUnit = comp.Unit
				}
				out = append(out, feedJob(company, r.Thumbnail, job))
			}
			nextToken = strings.TrimSpace(resp.SerpapiPagination.NextPageToken)
			if nextToken == "" {
				break
			}
		}
	}
	return capNewest(out, limit), pageErr
}

// FetchJSearch pulls multi-board tech postings via RapidAPI JSearch
// (indexing LinkedIn, Indeed, Glassdoor, ZipRecruiter).
// Env: JSEARCH_API_KEY (required), JSEARCH_QUERY (optional), JSEARCH_COUNTRY (optional).
func FetchJSearch(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	apiKey := strings.TrimSpace(os.Getenv("JSEARCH_API_KEY"))
	if apiKey == "" {
		return nil, nil
	}
	host := strings.TrimSpace(os.Getenv("JSEARCH_RAPIDAPI_HOST"))
	if host == "" {
		host = "jsearch.p.rapidapi.com"
	}
	queriesRaw := strings.TrimSpace(os.Getenv("JSEARCH_QUERY"))
	if queriesRaw == "" {
		queriesRaw = "software engineer"
	}
	country := strings.TrimSpace(os.Getenv("JSEARCH_COUNTRY"))
	maxPages, err := metaSearchPageLimit("JSEARCH_MAX_PAGES")
	if err != nil {
		return nil, err
	}
	datePosted := strings.TrimSpace(os.Getenv("JSEARCH_DATE_POSTED"))
	switch datePosted {
	case "", "all", "today", "3days", "week", "month":
	default:
		return nil, fmt.Errorf("jsearch: invalid JSEARCH_DATE_POSTED")
	}
	employmentTypes := strings.ToUpper(strings.TrimSpace(os.Getenv("JSEARCH_EMPLOYMENT_TYPES")))
	if employmentTypes != "" {
		parts := strings.Split(employmentTypes, ",")
		for i, part := range parts {
			parts[i] = strings.TrimSpace(part)
			switch parts[i] {
			case "FULLTIME", "CONTRACTOR", "PARTTIME", "INTERN":
			default:
				return nil, fmt.Errorf("jsearch: invalid JSEARCH_EMPLOYMENT_TYPES")
			}
		}
		employmentTypes = strings.Join(parts, ",")
	}

	var out []CompanyJob
	seen := map[string]bool{}
	var pageErr error
	for _, queryText := range nonEmptyStrings(strings.Split(queriesRaw, ";")...) {
		cursor := ""
		seenCursors := map[string]bool{}
		for page := 1; page <= maxPages && len(out) < limit; page++ {
			q := url.Values{}
			q.Set("query", queryText)
			if cursor != "" {
				q.Set("cursor", cursor)
			}
			if datePosted != "" {
				q.Set("date_posted", datePosted)
			}
			if employmentTypes != "" {
				q.Set("employment_types", employmentTypes)
			}
			q.Set("num_pages", "1")
			if country != "" {
				q.Set("country", country)
			}
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, jsearchBaseURL+"?"+q.Encode(), nil)
			if err != nil {
				return nil, err
			}
			req.Header.Set("X-RapidAPI-Key", apiKey)
			req.Header.Set("X-RapidAPI-Host", host)

			var resp struct {
				Status string `json:"status"`
				Data   struct {
					Cursor string `json:"cursor"`
					Jobs   []struct {
						JobID              string   `json:"job_id"`
						EmployerName       string   `json:"employer_name"`
						EmployerLogo       string   `json:"employer_logo"`
						JobTitle           string   `json:"job_title"`
						JobApplyLink       string   `json:"job_apply_link"`
						JobDescription     string   `json:"job_description"`
						JobIsRemote        bool     `json:"job_is_remote"`
						JobEmploymentType  string   `json:"job_employment_type"`
						JobCity            string   `json:"job_city"`
						JobState           string   `json:"job_state"`
						JobCountry         string   `json:"job_country"`
						JobLatitude        *float64 `json:"job_latitude"`
						JobLongitude       *float64 `json:"job_longitude"`
						JobPostedTimestamp int64    `json:"job_posted_at_timestamp"`
						JobPostedDatetime  string   `json:"job_posted_at_datetime_utc"`
						JobMinSalary       *float64 `json:"job_min_salary"`
						JobMaxSalary       *float64 `json:"job_max_salary"`
						JobSalaryCurrency  string   `json:"job_salary_currency"`
						JobSalaryPeriod    string   `json:"job_salary_period"`
						JobRequiredSkills  []string `json:"job_required_skills"`
						JobHighlights      struct {
							Benefits []string `json:"Benefits"`
						} `json:"job_highlights"`
					} `json:"jobs"`
				} `json:"data"`
			}
			if err := fetchJSONRequest(req, &resp, maxContentBodyBytes); err != nil {
				if len(out) == 0 {
					return nil, fmt.Errorf("jsearch: %w", err)
				}
				if pageErr == nil {
					pageErr = fmt.Errorf("jsearch: %q page %d: %w", queryText, page, err)
				}
				break
			}
			if resp.Status != "OK" {
				return nil, fmt.Errorf("jsearch: unsuccessful API response")
			}
			if len(resp.Data.Jobs) == 0 {
				break
			}
			for _, r := range resp.Data.Jobs {
				if len(out) >= limit {
					break
				}
				extID := strings.TrimSpace(r.JobID)
				company := strings.TrimSpace(html.UnescapeString(r.EmployerName))
				title := strings.TrimSpace(html.UnescapeString(r.JobTitle))
				applyURL := strings.TrimSpace(r.JobApplyLink)
				if extID == "" || company == "" || title == "" || applyURL == "" {
					continue
				}
				key := "jsearch-" + extID
				if seen[key] {
					continue
				}
				seen[key] = true

				loc := expandLocationCountryCodes(strings.Join(nonEmptyStrings(r.JobCity, r.JobState, r.JobCountry), ", "))
				postedAt := unixFeedTime(r.JobPostedTimestamp)
				if postedAt.IsZero() {
					postedAt = parseFeedTime(r.JobPostedDatetime)
				}
				var salMin, salMax int
				if r.JobMinSalary != nil && *r.JobMinSalary > 0 {
					salMin = int(math.Round(*r.JobMinSalary))
				}
				if r.JobMaxSalary != nil && *r.JobMaxSalary > 0 {
					salMax = int(math.Round(*r.JobMaxSalary))
				}
				var lat, lng *float64
				if r.JobLatitude != nil && r.JobLongitude != nil &&
					!math.IsNaN(*r.JobLatitude) && !math.IsNaN(*r.JobLongitude) &&
					*r.JobLatitude >= -90 && *r.JobLatitude <= 90 &&
					*r.JobLongitude >= -180 && *r.JobLongitude <= 180 {
					lat, lng = r.JobLatitude, r.JobLongitude
				}
				var benefits []string
				for _, b := range r.JobHighlights.Benefits {
					if clean := strings.TrimSpace(b); clean != "" && len(clean) <= 60 {
						benefits = append(benefits, clean)
					}
				}
				job := RawJob{
					ExternalID:     key,
					Title:          title,
					Location:       loc,
					Remote:         r.JobIsRemote || inferRemote(loc),
					EmploymentType: strings.TrimSpace(r.JobEmploymentType),
					Benefits:       benefits,
					Latitude:       lat,
					Longitude:      lng,
					ApplyURL:       applyURL,
					Description:    htmlToText(r.JobDescription),
					PostedAt:       postedAt,
					SalaryMin:      salMin,
					SalaryMax:      salMax,
					SalaryCurrency: strings.TrimSpace(r.JobSalaryCurrency),
					SalaryUnit:     strings.TrimSpace(r.JobSalaryPeriod),
					Tags:           append([]string(nil), r.JobRequiredSkills...),
				}
				out = append(out, feedJob(company, r.EmployerLogo, job))
			}
			nextCursor := strings.TrimSpace(resp.Data.Cursor)
			if nextCursor == "" || seenCursors[nextCursor] {
				break
			}
			seenCursors[nextCursor] = true
			cursor = nextCursor
		}
	}
	return capNewest(out, limit), pageErr
}
