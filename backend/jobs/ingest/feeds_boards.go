package ingest

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"math"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
)

// --- Landing.jobs ---

var landingCompanyRe = regexp.MustCompile(`/at/([a-z0-9-]+)/`)

func FetchLandingJobs(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	type posting struct {
		ID               int64    `json:"id"`
		Title            string   `json:"title"`
		URL              string   `json:"url"`
		PublishedAt      string   `json:"published_at"`
		Remote           bool     `json:"remote"`
		Type             string   `json:"type"`
		Tags             []string `json:"tags"`
		RoleDescription  string   `json:"role_description"`
		MainRequirements string   `json:"main_requirements"`
		NiceToHave       string   `json:"nice_to_have"`
		Perks            string   `json:"perks"`
		RelocationPaid   bool     `json:"relocation_paid"`
		SalaryLow        float64  `json:"gross_salary_low"`
		SalaryHigh       float64  `json:"gross_salary_high"`
		Currency         string   `json:"currency_code"`
		Locations        []struct {
			City        string `json:"city"`
			CountryCode string `json:"country_code"`
		} `json:"locations"`
	}
	const pageSize = 50
	out := make([]CompanyJob, 0, limit)
	var pageErr error
	for offset := 0; offset < limit*4 && len(out) < limit; offset += pageSize {
		var page []posting
		if err := fetchJSONLimit(ctx, fmt.Sprintf("https://landing.jobs/api/v1/jobs?limit=%d&offset=%d", pageSize, offset), &page, maxContentBodyBytes); err != nil {
			if offset == 0 {
				return nil, err
			}
			pageErr = fmt.Errorf("landingjobs: offset %d: %w", offset, err)
			break
		}
		for _, p := range page {
			company := ""
			if m := landingCompanyRe.FindStringSubmatch(p.URL); len(m) == 2 {
				company = humanizeToken(m[1])
			}
			if company == "" {
				continue
			}
			var places []string
			for _, l := range p.Locations {
				places = append(places, strings.Join(nonEmptyStrings(l.City, l.CountryCode), ", "))
			}
			var descSections []string
			if roleDesc := strings.TrimSpace(htmlToText(p.RoleDescription)); roleDesc != "" {
				descSections = append(descSections, roleDesc)
			}
			if reqs := strings.TrimSpace(htmlToText(p.MainRequirements)); reqs != "" {
				descSections = append(descSections, "Requirements\n"+reqs)
			}
			if nice := strings.TrimSpace(htmlToText(p.NiceToHave)); nice != "" {
				descSections = append(descSections, "Nice to have\n"+nice)
			}
			var benefits []string
			if perksText := strings.TrimSpace(htmlToText(p.Perks)); perksText != "" {
				descSections = append(descSections, "Perks & Benefits\n"+perksText)
				for _, line := range strings.Split(perksText, "\n") {
					clean := strings.TrimSpace(strings.TrimLeft(line, "-*• "))
					if clean != "" && len(clean) <= 60 {
						benefits = append(benefits, clean)
					}
				}
			}
			if p.RelocationPaid {
				benefits = append(benefits, "Relocation assistance")
			}
			job := RawJob{
				ExternalID:     strconv.FormatInt(p.ID, 10),
				Title:          p.Title,
				Location:       expandLocationCountryCodes(strings.Join(places, "; ")),
				Remote:         p.Remote,
				EmploymentType: strings.TrimSpace(p.Type),
				Benefits:       benefits,
				ApplyURL:       p.URL,
				Description:    strings.Join(descSections, "\n\n"),
				PostedAt:       parseFeedTime(p.PublishedAt),
				SalaryMin:      int(math.Round(p.SalaryLow)),
				SalaryMax:      int(math.Round(p.SalaryHigh)),
				SalaryCurrency: p.Currency,
				SalaryUnit:     "year",
				Tags:           append([]string(nil), p.Tags...),
			}
			out = append(out, feedJob(company, "", job))
		}
		if len(page) < pageSize {
			break
		}
	}
	return capNewest(out, limit), pageErr
}

// --- Jobspresso ---

var jobspressoFeedURL = "https://jobspresso.co/?feed=job_feed"
var jobspressoBreakRe = regexp.MustCompile(`(?i)<br\s*/?>`)

func splitJobspressoCreator(creator string) (string, string, bool) {
	loc := jobspressoBreakRe.FindStringIndex(creator)
	if loc == nil {
		return strings.TrimSpace(creator), "", false
	}
	return strings.TrimSpace(creator[:loc[0]]), strings.TrimSpace(creator[loc[1]:]), true
}

func FetchJobspresso(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	var feed struct {
		Channel struct {
			Items []struct {
				Title       string   `xml:"title"`
				Link        string   `xml:"link"`
				Creator     string   `xml:"creator"`
				PubDate     string   `xml:"pubDate"`
				Description string   `xml:"description"`
				GUID        string   `xml:"guid"`
				Categories  []string `xml:"category"`
			} `xml:"item"`
		} `xml:"channel"`
	}
	if err := fetchXML(ctx, jobspressoFeedURL, &feed); err != nil {
		return nil, err
	}
	out := make([]CompanyJob, 0, len(feed.Channel.Items))
	for _, item := range feed.Channel.Items {
		// dc:creator carries "Company<br>⚲ Location" (sometimes "<br/>" or "<br />").
		company, location, _ := splitJobspressoCreator(item.Creator)
		location = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(html.UnescapeString(location)), "⚲"))
		location = strings.TrimSpace(strings.ReplaceAll(location, " ", " "))
		externalID := strings.TrimSpace(item.GUID)
		if externalID == "" {
			externalID = item.Link
		}
		job := RawJob{
			ExternalID:  externalID,
			Title:       html.UnescapeString(item.Title),
			Location:    location,
			Remote:      true,
			Department:  firstOrEmpty(item.Categories),
			ApplyURL:    item.Link,
			Description: htmlToText(item.Description),
			PostedAt:    parseFeedTime(item.PubDate),
			Tags:        append([]string(nil), item.Categories...),
		}
		out = append(out, feedJob(company, "", job))
	}
	return capNewest(out, limit), nil
}

// --- Adzuna (keyed) ---

var adzunaCountries = map[string]struct{ name, currency string }{
	"us": {"United States", "USD"}, "gb": {"United Kingdom", "GBP"}, "ca": {"Canada", "CAD"},
	"de": {"Germany", "EUR"}, "fr": {"France", "EUR"}, "nl": {"Netherlands", "EUR"},
	"au": {"Australia", "AUD"}, "in": {"India", "INR"}, "sg": {"Singapore", "SGD"},
	"pl": {"Poland", "PLN"}, "es": {"Spain", "EUR"}, "it": {"Italy", "EUR"},
	"at": {"Austria", "EUR"}, "be": {"Belgium", "EUR"}, "ch": {"Switzerland", "CHF"},
	"br": {"Brazil", "BRL"}, "mx": {"Mexico", "MXN"}, "nz": {"New Zealand", "NZD"},
	"za": {"South Africa", "ZAR"},
}

// adzunaCountryList reads ADZUNA_COUNTRY ("us", "us,gb,de", or "global");
// unknown codes are dropped and an empty list reads as "us".
func adzunaCountryList() []string {
	raw := strings.TrimSpace(os.Getenv("ADZUNA_COUNTRY"))
	if strings.EqualFold(raw, "global") || strings.EqualFold(raw, "all") {
		return []string{"us", "gb", "ca", "de", "au", "nl", "fr", "sg", "in"}
	}
	var out []string
	for _, code := range strings.Split(raw, ",") {
		code = strings.ToLower(strings.TrimSpace(code))
		if _, ok := adzunaCountries[code]; ok {
			out = append(out, code)
		}
	}
	if len(out) == 0 {
		out = []string{"us"}
	}
	return out
}

var adzunaBase = "https://api.adzuna.com/v1/api/jobs"

func FetchAdzuna(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	appID := strings.TrimSpace(os.Getenv("ADZUNA_APP_ID"))
	appKey := strings.TrimSpace(os.Getenv("ADZUNA_APP_KEY"))
	if appID == "" || appKey == "" {
		return nil, nil
	}
	countries := adzunaCountryList()
	perCountry := max(1, limit/len(countries))
	out := make([]CompanyJob, 0, limit)
	var pageErr error
	for _, country := range countries {
		info := adzunaCountries[country]
		taken := 0
		for page := 1; page <= 10 && taken < perCountry; page++ {
			q := url.Values{}
			q.Set("app_id", appID)
			q.Set("app_key", appKey)
			q.Set("category", "it-jobs")
			q.Set("sort_by", "date")
			q.Set("results_per_page", "50")
			q.Set("content-type", "application/json")
			var resp struct {
				Results []struct {
					ID          string          `json:"id"`
					Title       string          `json:"title"`
					Description string          `json:"description"`
					Created     string          `json:"created"`
					RedirectURL string          `json:"redirect_url"`
					SalaryMin   float64         `json:"salary_min"`
					SalaryMax   float64         `json:"salary_max"`
					Predicted   json.RawMessage `json:"salary_is_predicted"`
					Company     struct {
						DisplayName string `json:"display_name"`
					} `json:"company"`
					Location struct {
						DisplayName string `json:"display_name"`
					} `json:"location"`
					Category struct {
						Label string `json:"label"`
					} `json:"category"`
				} `json:"results"`
			}
			reqURL := fmt.Sprintf("%s/%s/search/%d?%s", adzunaBase, country, page, q.Encode())
			if err := fetchJSON(ctx, reqURL, &resp); err != nil {
				if len(out) == 0 {
					return nil, fmt.Errorf("adzuna %s: %w", country, err)
				}
				if pageErr == nil {
					pageErr = fmt.Errorf("adzuna %s: page %d: %w", country, page, err)
				}
				break
			}
			for _, r := range resp.Results {
				predicted := strings.Trim(string(r.Predicted), `"`) == "1" || string(r.Predicted) == "true"
				job := RawJob{
					ExternalID:  "adzuna-" + r.ID,
					Title:       html.UnescapeString(r.Title),
					Location:    strings.Join(nonEmptyStrings(r.Location.DisplayName, info.name), ", "),
					Department:  r.Category.Label,
					ApplyURL:    r.RedirectURL,
					Description: htmlToText(r.Description),
					PostedAt:    parseFeedTime(r.Created),
				}
				if !predicted && (r.SalaryMin > 0 || r.SalaryMax > 0) {
					job.SalaryMin = int(math.Round(r.SalaryMin))
					job.SalaryMax = int(math.Round(r.SalaryMax))
					job.SalaryCurrency = info.currency
					job.SalaryUnit = "year"
				}
				out = append(out, feedJob(r.Company.DisplayName, "", job))
				taken++
			}
			if len(resp.Results) < 50 {
				break
			}
		}
	}
	return capNewest(out, limit), pageErr
}

// --- Jooble (keyed) ---

var (
	joobleBase      = "https://jooble.org/api/"
	techSearchTerms = []string{"software engineer", "software developer", "data engineer", "devops engineer", "security engineer", "machine learning engineer"}
)

func FetchJooble(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	key := strings.TrimSpace(os.Getenv("JOOBLE_API_KEY"))
	if key == "" {
		return nil, nil
	}
	location := strings.TrimSpace(os.Getenv("JOOBLE_LOCATION"))
	seen := map[string]bool{}
	out := make([]CompanyJob, 0, limit)
	for _, keywords := range techSearchTerms {
		for page := 1; page <= 10 && len(out) < limit; page++ {
			body, _ := json.Marshal(map[string]string{
				"keywords": keywords,
				"location": location,
				"page":     strconv.Itoa(page),
			})
			req, err := http.NewRequestWithContext(ctx, http.MethodPost, joobleBase+url.PathEscape(key), bytes.NewReader(body))
			if err != nil {
				return nil, err
			}
			req.Header.Set("Content-Type", "application/json")
			var resp struct {
				Jobs []struct {
					ID       json.Number `json:"id"`
					Title    string      `json:"title"`
					Location string      `json:"location"`
					Snippet  string      `json:"snippet"`
					Link     string      `json:"link"`
					Company  string      `json:"company"`
					Updated  string      `json:"updated"`
					Type     string      `json:"type"`
				} `json:"jobs"`
			}
			if err := fetchJSONRequest(req, &resp, maxBodyBytes); err != nil {
				if len(out) == 0 {
					return nil, fmt.Errorf("jooble: %w", err)
				}
				return capNewest(out, limit), fmt.Errorf("jooble: %q page %d: %w", keywords, page, err)
			}
			added := 0
			for _, j := range resp.Jobs {
				id := j.ID.String()
				if id == "" || seen[id] || strings.TrimSpace(j.Company) == "" {
					continue
				}
				seen[id] = true
				added++
				job := RawJob{
					ExternalID:  "jooble-" + id,
					Title:       html.UnescapeString(j.Title),
					Location:    j.Location,
					ApplyURL:    j.Link,
					Description: htmlToText(j.Snippet),
					PostedAt:    parseFeedTime(j.Updated),
				}
				out = append(out, feedJob(j.Company, "", job))
			}
			if added == 0 || len(resp.Jobs) < 20 {
				break
			}
		}
	}
	return capNewest(out, limit), nil
}

// --- Reed (keyed, United Kingdom) ---

var reedBase = "https://www.reed.co.uk/api/1.0/search"

func FetchReed(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	key := strings.TrimSpace(os.Getenv("REED_API_KEY"))
	if key == "" {
		return nil, nil
	}
	seen := map[int64]bool{}
	out := make([]CompanyJob, 0, limit)
	for _, keywords := range techSearchTerms {
		for skip := 0; skip < 1000 && len(out) < limit; skip += 100 {
			q := url.Values{}
			q.Set("keywords", keywords)
			q.Set("resultsToTake", "100")
			q.Set("resultsToSkip", strconv.Itoa(skip))
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, reedBase+"?"+q.Encode(), nil)
			if err != nil {
				return nil, err
			}
			req.SetBasicAuth(key, "")
			var resp struct {
				Results []struct {
					JobID          int64   `json:"jobId"`
					EmployerName   string  `json:"employerName"`
					JobTitle       string  `json:"jobTitle"`
					LocationName   string  `json:"locationName"`
					MinimumSalary  float64 `json:"minimumSalary"`
					MaximumSalary  float64 `json:"maximumSalary"`
					Currency       string  `json:"currency"`
					Date           string  `json:"date"`
					JobDescription string  `json:"jobDescription"`
					JobURL         string  `json:"jobUrl"`
				} `json:"results"`
			}
			if err := fetchJSONRequest(req, &resp, maxBodyBytes); err != nil {
				if len(out) == 0 {
					return nil, fmt.Errorf("reed: %w", err)
				}
				return capNewest(out, limit), fmt.Errorf("reed: %q from %d: %w", keywords, skip, err)
			}
			added := 0
			for _, r := range resp.Results {
				if seen[r.JobID] {
					continue
				}
				seen[r.JobID] = true
				added++
				job := RawJob{
					ExternalID:  "reed-" + strconv.FormatInt(r.JobID, 10),
					Title:       r.JobTitle,
					Location:    strings.Join(nonEmptyStrings(r.LocationName, "United Kingdom"), ", "),
					ApplyURL:    r.JobURL,
					Description: htmlToText(r.JobDescription),
					PostedAt:    parseFeedTime(r.Date),
				}
				if r.MinimumSalary > 0 || r.MaximumSalary > 0 {
					job.SalaryMin = int(math.Round(r.MinimumSalary))
					job.SalaryMax = int(math.Round(r.MaximumSalary))
					job.SalaryCurrency = strings.ToUpper(strings.TrimSpace(r.Currency))
					if job.SalaryCurrency == "" {
						job.SalaryCurrency = "GBP"
					}
					job.SalaryUnit = "year"
				}
				out = append(out, feedJob(r.EmployerName, "", job))
			}
			if added == 0 || len(resp.Results) < 100 {
				break
			}
		}
	}
	return capNewest(out, limit), nil
}

// --- Findwork (keyed) ---

var findworkBase = "https://findwork.dev/api/jobs/"

func FetchFindwork(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	key := strings.TrimSpace(os.Getenv("FINDWORK_API_KEY"))
	if key == "" {
		return nil, nil
	}
	next := findworkBase + "?sort_by=date"
	out := make([]CompanyJob, 0, limit)
	var pageErr error
	for page := 0; page < 50 && next != "" && len(out) < limit; page++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, next, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Token "+key)
		var resp struct {
			Next    string `json:"next"`
			Results []struct {
				ID          json.RawMessage `json:"id"`
				Role        string          `json:"role"`
				CompanyName string          `json:"company_name"`
				Location    string          `json:"location"`
				Remote      bool            `json:"remote"`
				Logo        string          `json:"logo"`
				URL         string          `json:"url"`
				Text        string          `json:"text"`
				DatePosted  string          `json:"date_posted"`
				Keywords    []string        `json:"keywords"`
			} `json:"results"`
		}
		if err := fetchJSONRequest(req, &resp, maxBodyBytes); err != nil {
			if len(out) == 0 {
				return nil, fmt.Errorf("findwork: %w", err)
			}
			pageErr = fmt.Errorf("findwork: page %d: %w", page, err)
			break
		}
		next = resp.Next
		if next != "" && !strings.HasPrefix(next, "https://findwork.dev/") {
			next = ""
		}
		for _, r := range resp.Results {
			id := strings.TrimSpace(string(r.ID))
			if len(id) > 0 && id[0] == '"' {
				if err := json.Unmarshal(r.ID, &id); err != nil {
					continue
				}
			}
			if id == "" || id == "null" || strings.TrimSpace(r.Role) == "" || strings.TrimSpace(r.URL) == "" {
				continue
			}
			job := RawJob{
				ExternalID:  "findwork-" + id,
				Title:       r.Role,
				Location:    r.Location,
				Remote:      r.Remote,
				ApplyURL:    r.URL,
				Description: htmlToText(r.Text),
				PostedAt:    parseFeedTime(r.DatePosted),
				Tags:        append([]string(nil), r.Keywords...),
			}
			out = append(out, feedJob(r.CompanyName, r.Logo, job))
		}
	}
	return capNewest(out, limit), pageErr
}
