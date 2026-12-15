package ingest

import (
	"context"
	"fmt"
	"html"
	"math"
	"os"
	"regexp"
	"strings"
)

// --- We Work Remotely ---

func FetchWeWorkRemotely(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	urls := make([]string, 0, 1+len(weWorkRemotelyCategoryFeedURL))
	urls = append(urls, weWorkRemotelyFeedURL)
	urls = append(urls, weWorkRemotelyCategoryFeedURL...)

	out := make([]CompanyJob, 0, limit)
	seen := make(map[string]bool)
	var firstErr error
	succeeded := 0

	for _, feedURL := range urls {
		if len(out) >= limit {
			break
		}
		var feed struct {
			Channel struct {
				Items []struct {
					Title       string `xml:"title"`
					Region      string `xml:"region"`
					Country     string `xml:"country"`
					Category    string `xml:"category"`
					Description string `xml:"description"`
					Published   string `xml:"pubDate"`
					GUID        string `xml:"guid"`
					Link        string `xml:"link"`
					Media       struct {
						URL string `xml:"url,attr"`
					} `xml:"content"`
				} `xml:"item"`
			} `xml:"channel"`
		}
		if err := fetchXML(ctx, feedURL, &feed); err != nil {
			if firstErr == nil {
				firstErr = fmt.Errorf("weworkremotely: %s: %w", feedURL, err)
			}
			continue
		}
		succeeded++
		for _, item := range feed.Channel.Items {
			if len(out) >= limit {
				break
			}
			company, title, found := strings.Cut(strings.TrimSpace(html.UnescapeString(item.Title)), ":")
			if !found || strings.TrimSpace(company) == "" || strings.TrimSpace(title) == "" {
				continue
			}
			externalID := strings.TrimSpace(item.GUID)
			if externalID == "" {
				externalID = strings.TrimSpace(item.Link)
			}
			if externalID != "" {
				if seen[externalID] {
					continue
				}
				seen[externalID] = true
			}
			location := expandLocationCountryCodes(strings.TrimSpace(strings.Join(nonEmptyStrings(item.Region, item.Country), ", ")))
			title = strings.TrimSpace(title)
			job := finishJob(RawJob{
				ExternalID:  externalID,
				Title:       title,
				Location:    location,
				Remote:      true,
				Department:  strings.TrimSpace(html.UnescapeString(item.Category)),
				ApplyURL:    strings.TrimSpace(item.Link),
				Description: htmlToText(item.Description),
				PostedAt:    parseFeedTime(item.Published),
			})
			out = append(out, CompanyJob{
				CompanyName:    strings.TrimSpace(company),
				CompanyLogoURL: strings.TrimSpace(item.Media.URL),
				Job:            job,
			})
		}
	}
	if succeeded == 0 && firstErr != nil {
		return nil, firstErr
	}
	return out, firstErr
}

// --- Remotely ---

func FetchRemotely(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	type remotelyItem struct {
		Title           string   `json:"title"`
		MainCategory    string   `json:"mainCategory"`
		CompanyName     string   `json:"companyName"`
		CompanyLogo     string   `json:"companyLogo"`
		JobType         string   `json:"jobType"`
		WorkModel       string   `json:"workModel"`
		SeniorityLevel  string   `json:"seniorityLevel"`
		MinSalary       float64  `json:"minSalary"`
		MaxSalary       float64  `json:"maxSalary"`
		Currency        string   `json:"currency"`
		Locations       []string `json:"locations"`
		Tags            []string `json:"tags"`
		Description     string   `json:"description"`
		PublishedAt     int64    `json:"pubDate"`
		ApplicationLink string   `json:"applicationLink"`
		GUID            string   `json:"guid"`
	}
	const pageSize = 100
	out := make([]CompanyJob, 0, limit)
	seen := make(map[string]bool)
	var pageErr error
	for offset := 0; len(out) < limit && offset < 3000; {
		var response struct {
			Jobs []remotelyItem `json:"jobs"`
		}
		// The API answers 400 above 100 per request.
		reqURL := fmt.Sprintf("%s?limit=%d&offset=%d", remotelyFeedURL, min(limit-len(out), pageSize), offset)
		if err := fetchJSON(ctx, reqURL, &response); err != nil {
			if len(out) == 0 {
				return nil, err
			}
			pageErr = fmt.Errorf("remotely: offset %d: %w", offset, err)
			break
		}
		if len(response.Jobs) == 0 {
			break
		}
		added := 0
		for _, item := range response.Jobs {
			if len(out) >= limit {
				break
			}
			title := strings.TrimSpace(html.UnescapeString(item.Title))
			company := strings.TrimSpace(html.UnescapeString(item.CompanyName))
			if title == "" || company == "" {
				continue
			}
			externalID := strings.TrimSpace(item.GUID)
			if externalID == "" {
				externalID = strings.TrimSpace(item.ApplicationLink)
			}
			if externalID != "" {
				if seen[externalID] {
					continue
				}
				seen[externalID] = true
			}
			added++
			location := strings.Join(item.Locations, ", ")
			salUnit := ""
			if item.MinSalary > 0 || item.MaxSalary > 0 {
				salUnit = "year"
			}
			job := finishJob(RawJob{
				ExternalID:     externalID,
				Title:          title,
				Location:       location,
				Remote:         strings.EqualFold(strings.TrimSpace(item.WorkModel), "remote") || inferRemote(location),
				Department:     strings.TrimSpace(html.UnescapeString(item.MainCategory)),
				ApplyURL:       strings.TrimSpace(item.ApplicationLink),
				Description:    htmlToText(item.Description),
				PostedAt:       unixFeedTime(item.PublishedAt),
				SalaryMin:      int(math.Round(item.MinSalary)),
				SalaryMax:      int(math.Round(item.MaxSalary)),
				SalaryCurrency: strings.TrimSpace(item.Currency),
				SalaryUnit:     salUnit,
				Tags:           append([]string(nil), item.Tags...),
				WorkMode:       strings.TrimSpace(item.WorkModel),
				EmploymentType: strings.TrimSpace(item.JobType),
				Seniority:      strings.TrimSpace(item.SeniorityLevel),
			})
			out = append(out, CompanyJob{CompanyName: company, CompanyLogoURL: strings.TrimSpace(item.CompanyLogo), Job: job})
		}
		if added == 0 || len(response.Jobs) < pageSize {
			break
		}
		offset += len(response.Jobs)
	}
	return out, pageErr
}

func nonEmptyStrings(values ...string) []string {
	out := make([]string, 0, len(values))
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			out = append(out, value)
		}
	}
	return out
}

// expandLocationCountryCodes rewrites unambiguous ISO alpha-2 codes in free-text
// locations to canonical country names so job_country() filters match.
// Example: "Austin, TX, US" → "Austin, TX, United States".
// Ambiguous codes that also mean US states (CA, IN, DE, IL, …) are left alone.
func expandLocationCountryCodes(location string) string {
	parts := strings.Split(location, ",")
	if len(parts) == 0 {
		return location
	}
	changed := false
	for i, part := range parts {
		code := strings.ToUpper(strings.TrimSpace(part))
		// A bare "IL" is ambiguous too; preserve it until a place identifies it.
		if usStateCodes[code] {
			continue
		}
		if name, ok := locationISOCountryNames[code]; ok {
			parts[i] = name
			changed = true
		}
	}
	if !changed {
		return location
	}
	trimmed := make([]string, 0, len(parts))
	for _, part := range parts {
		if p := strings.TrimSpace(part); p != "" {
			trimmed = append(trimmed, p)
		}
	}
	return strings.Join(trimmed, ", ")
}

// ISO codes a feed writes for a country. IL doubles as Illinois; see
// expandLocationCountryCodes.
var locationISOCountryNames = map[string]string{
	"US":  "United States",
	"USA": "United States",
	"UK":  "United Kingdom",
	"GB":  "United Kingdom",
	"FR":  "France",
	"ES":  "Spain",
	"NL":  "Netherlands",
	"IE":  "Ireland",
	"AU":  "Australia",
	"NZ":  "New Zealand",
	"SG":  "Singapore",
	"JP":  "Japan",
	"CN":  "China",
	"BR":  "Brazil",
	"MX":  "Mexico",
	"PL":  "Poland",
	"PT":  "Portugal",
	"IT":  "Italy",
	"SE":  "Sweden",
	"NO":  "Norway",
	"DK":  "Denmark",
	"FI":  "Finland",
	"CH":  "Switzerland",
	"AT":  "Austria",
	"BE":  "Belgium",
	"AE":  "United Arab Emirates",
	"IL":  "Israel",
	"ZA":  "South Africa",
}

// aggregatorFetcher reads one feed's newest postings, up to limit
// (limit <= 0 → aggregatorFetchCap).
type aggregatorFetcher func(ctx context.Context, limit int) ([]CompanyJob, error)

// aggregatorRegistry maps a source key (jobtrace_source_config.source, and the
// ats_provider of the synthetic per-employer companies a feed creates) to its
// client. Keep in sync with the migration seed, the ats_provider check and the
// console's SOURCE_LABELS.
var aggregatorRegistry = map[string]aggregatorFetcher{
	"usajobs":              FetchUSAJOBS,
	"arbeitnow":            FetchArbeitnow,
	"jobicy":               FetchJobicy,
	"remoteok":             FetchRemoteOK,
	"himalayas":            FetchHimalayas,
	"weworkremotely":       FetchWeWorkRemotely,
	"remotely":             FetchRemotely,
	"remotive":             FetchRemotive,
	"workingnomads":        FetchWorkingNomads,
	"hn_whoishiring":       FetchHNWhoIsHiring,
	"hn_jobs":              FetchHNJobs,
	"simplify_newgrad":     FetchSimplifyNewGrad,
	"simplify_internships": FetchSimplifyInternships,
	"landingjobs":          FetchLandingJobs,
	"jobspresso":           FetchJobspresso,
	"adzuna":               FetchAdzuna,
	"jooble":               FetchJooble,
	"reed":                 FetchReed,
	"findwork":             FetchFindwork,
	"themuse":              FetchTheMuse,
	"builtin":              FetchBuiltIn,
	"golangcafe":           FetchGolangCafe,
	"pythonjobs":           FetchPythonJobs,
	"devitjobs":            FetchDevITJobs,
	"yc_jobs":              FetchYCJobs,
	"fourdayweek":          FetchFourDayWeek,
	"serpapi":              FetchSerpAPI,
	"jsearch":              FetchJSearch,
}

// aggregatorSources lists the feeds that must have database configuration.
var aggregatorSources = []string{
	"usajobs", "arbeitnow", "jobicy", "remoteok", "himalayas", "weworkremotely", "remotely",
	"remotive", "workingnomads", "hn_whoishiring", "hn_jobs", "simplify_newgrad",
	"simplify_internships", "landingjobs", "jobspresso", "adzuna", "jooble", "reed", "findwork",
	"themuse", "builtin", "golangcafe", "pythonjobs", "devitjobs", "yc_jobs", "fourdayweek",
	"serpapi", "jsearch",
}

// sourceCredentialEnv lists the environment variables a keyed feed needs.
var sourceCredentialEnv = map[string][]string{
	"usajobs":  {"USAJOBS_API_KEY", "USAJOBS_USER_AGENT"},
	"adzuna":   {"ADZUNA_APP_ID", "ADZUNA_APP_KEY"},
	"jooble":   {"JOOBLE_API_KEY"},
	"reed":     {"REED_API_KEY"},
	"findwork": {"FINDWORK_API_KEY"},
	"serpapi":  {"SERPAPI_API_KEY"},
	"jsearch":  {"JSEARCH_API_KEY"},
}

// SourceCredentialEnv lists the environment variables a feed needs (nil for
// a keyless feed).
func SourceCredentialEnv(source string) []string {
	return append([]string(nil), sourceCredentialEnv[source]...)
}

// MissingSourceCredentials lists the variables a keyed feed still needs; the
// worker skips the feed until it is empty.
func MissingSourceCredentials(source string) []string {
	var missing []string
	for _, name := range sourceCredentialEnv[source] {
		if strings.TrimSpace(os.Getenv(name)) == "" {
			missing = append(missing, name)
		}
	}
	return missing
}

// AggregatorSourceAllowed reports whether a feed has a client, so a config row
// naming an unknown source is skipped rather than erroring the whole poll.
// Geography is not decided here: the market setting filters every posting.
func AggregatorSourceAllowed(source string) bool {
	_, ok := aggregatorRegistry[strings.TrimSpace(source)]
	return ok
}

// aggregatorSourceImplemented is AggregatorSourceAllowed, kept for the poll
// loop's wording.
func aggregatorSourceImplemented(source string) bool { return AggregatorSourceAllowed(source) }

// FetchAggregator dispatches to the right aggregator client by source key,
// passing through the per-source fetch cap (limit <= 0 → the aggregatorFetchCap
// default, applied inside each client).
func FetchAggregator(ctx context.Context, source string, limit int) ([]CompanyJob, error) {
	fetch, ok := aggregatorRegistry[source]
	if !ok {
		return nil, fmt.Errorf("unsupported aggregator source %q", source)
	}
	return fetch(ctx, limit)
}

var (
	legalSuffixRe  = regexp.MustCompile(`(?i)[,.]?\s*\b(inc|incorporated|llc|ltd|limited|gmbh|corp|corporation|co|plc)\b\.?\s*$`)
	nonSlugCharsRe = regexp.MustCompile(`[^a-z0-9]+`)
)

// normalizeCompanyName collapses whitespace so upstream formatting drift
// (extra spaces, stray tabs) doesn't by itself mint a duplicate company
// across polls. Applied on every poll, not just at first creation.
func normalizeCompanyName(name string) string {
	return strings.Join(strings.Fields(name), " ")
}

// companySlug derives a stable, source-scoped slug for a synthetic company.
// companyName must already be normalizeCompanyName'd (callers need the
// normalized form for display anyway, so this avoids re-normalizing).
// Source-scoping keeps the same employer appearing on two aggregators as two
// distinct rows — an accepted v1 limitation — while still deduping the same
// employer seen repeatedly on the *same* source across polls.
func companySlug(source, companyName string) string {
	n := strings.ToLower(companyName)
	n = legalSuffixRe.ReplaceAllString(n, "")
	n = nonSlugCharsRe.ReplaceAllString(n, "-")
	n = strings.Trim(n, "-")
	if n == "" {
		n = "unknown"
	}
	return source + "-" + n
}
