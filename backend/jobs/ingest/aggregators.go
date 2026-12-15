// Package ingest — job-board aggregator clients for the United States inventory.
//
// Unlike the per-company ATS boards in ats.go, these APIs return postings
// from many employers in a single call. Each result is attributed to a
// synthetic per-employer company (see worker.go's RunAggregatorPoll) so the
// existing diff/upsert/event engine in upsert.go can be reused unchanged.
//
// Every feed in aggregatorRegistry is pollable; the operator's market setting
// (settings.go) decides which countries' postings are kept, and the tech-role
// filter which disciplines. Per-source pacing (jobtrace_source_config
// .poll_interval_minutes) keeps a feed with strict terms, like Remotive, to
// the calls its terms allow.
package ingest

import (
	"context"
	"encoding/xml"
	"fmt"
	"html"
	"io"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
)

// CompanyJob pairs a raw job with the employer name (and logo, when the
// feed carries one) reported by an aggregator feed, before it's been
// grouped into a synthetic company.
type CompanyJob struct {
	CompanyName    string
	CompanyLogoURL string
	Job            RawJob
}

// aggregatorFetchCap is the default bound on how many newest jobs are kept per
// source per poll cycle, across all employers on that source combined, used
// when a source has no DB-configured fetch_cap (limit <= 0). Because this is a
// sample rather than each employer's complete listing, callers must use
// ProcessCompanyJobsPartial (never a complete-listing diff) so a job aging out of
// the cap isn't mistaken for the posting having left the source.
const aggregatorFetchCap = 2000

var (
	weWorkRemotelyFeedURL         = "https://weworkremotely.com/remote-jobs.rss"
	weWorkRemotelyCategoryFeedURL = []string{
		"https://weworkremotely.com/categories/remote-programming-jobs.rss",
		"https://weworkremotely.com/categories/remote-devops-sysadmin-jobs.rss",
		"https://weworkremotely.com/categories/remote-data-jobs.rss",
		"https://weworkremotely.com/categories/remote-product-jobs.rss",
		"https://weworkremotely.com/categories/remote-design-jobs.rss",
		"https://weworkremotely.com/categories/remote-qa-jobs.rss",
	}
	remotelyFeedURL = "https://tryremotely.com/api/v1"
)

// effectiveFetchCap resolves a caller-supplied per-source cap: a positive limit
// is honored as-is; anything <= 0 falls back to the shared aggregatorFetchCap.
func effectiveFetchCap(limit int) int {
	if limit <= 0 {
		return aggregatorFetchCap
	}
	return limit
}

// firstOrEmpty returns xs[0], or "" if xs is empty.
func firstOrEmpty(xs []string) string {
	if len(xs) == 0 {
		return ""
	}
	return xs[0]
}

func fetchXML(ctx context.Context, rawURL string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/rss+xml, application/xml, text/xml")
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	res, err := httpClient.Do(req)
	if err != nil {
		return requestError(req.URL, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return &sourceHTTPError{code: res.StatusCode, endpoint: redactedURL(req.URL)}
	}
	return xml.NewDecoder(io.LimitReader(res.Body, maxBodyBytes)).Decode(out)
}

// --- Arbeitnow ---

func FetchArbeitnow(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	type arbeitnowItem struct {
		Slug        string   `json:"slug"`
		CompanyName string   `json:"company_name"`
		Title       string   `json:"title"`
		Description string   `json:"description"`
		Remote      bool     `json:"remote"`
		URL         string   `json:"url"`
		Tags        []string `json:"tags"`
		JobTypes    []string `json:"job_types"`
		Location    string   `json:"location"`
		CreatedAt   int64    `json:"created_at"`
	}
	var all []arbeitnowItem
	seen := make(map[string]bool)
	var fetchErr error
	nextURL := "https://www.arbeitnow.com/api/job-board-api"
	for page := 0; page < 20 && nextURL != "" && len(all) < limit; page++ {
		var resp struct {
			Data  []arbeitnowItem `json:"data"`
			Links struct {
				Next string `json:"next"`
			} `json:"links"`
		}
		if err := fetchJSON(ctx, nextURL, &resp); err != nil {
			if len(all) == 0 {
				return nil, err
			}
			fetchErr = err
			break
		}
		added := 0
		for _, j := range resp.Data {
			key := strings.TrimSpace(j.Slug)
			if key == "" {
				key = strings.TrimSpace(j.URL)
			}
			if key == "" || seen[key] {
				continue
			}
			seen[key] = true
			all = append(all, j)
			added++
		}
		if added == 0 || resp.Links.Next == "" || !strings.HasPrefix(resp.Links.Next, "https://www.arbeitnow.com/") {
			break
		}
		nextURL = resp.Links.Next
	}
	sort.Slice(all, func(i, j int) bool { return all[i].CreatedAt > all[j].CreatedAt })
	out := make([]CompanyJob, 0, min(limit, len(all)))
	for _, j := range all {
		if len(out) >= limit {
			break
		}
		dept := strings.TrimSpace(html.UnescapeString(firstOrEmpty(j.Tags)))
		title := strings.TrimSpace(html.UnescapeString(j.Title))
		company := strings.TrimSpace(html.UnescapeString(j.CompanyName))
		empType := ""
		for _, jt := range j.JobTypes {
			if mapped := normalizeEmploymentTypeHint(jt); mapped != "" {
				empType = mapped
				break
			}
		}
		rj := finishJob(RawJob{
			ExternalID:     j.Slug,
			Title:          title,
			Location:       j.Location,
			Remote:         j.Remote,
			Department:     dept,
			ApplyURL:       j.URL,
			Description:    htmlToText(j.Description),
			PostedAt:       unixFeedTime(j.CreatedAt),
			Tags:           append([]string(nil), j.Tags...),
			EmploymentType: empType,
		})
		out = append(out, CompanyJob{CompanyName: company, Job: rj})
	}
	return out, fetchErr
}

// --- Jobicy ---

func FetchJobicy(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	var resp struct {
		Jobs []struct {
			ID             int64    `json:"id"`
			URL            string   `json:"url"`
			JobTitle       string   `json:"jobTitle"`
			CompanyName    string   `json:"companyName"`
			CompanyLogo    string   `json:"companyLogo"`
			JobGeo         string   `json:"jobGeo"`
			JobIndustry    []string `json:"jobIndustry"`
			JobType        []string `json:"jobType"`
			JobLevel       string   `json:"jobLevel"`
			JobDescription string   `json:"jobDescription"`
			PubDate        string   `json:"pubDate"`
			SalaryMin      float64  `json:"salaryMin"`
			SalaryMax      float64  `json:"salaryMax"`
			SalaryCurrency string   `json:"salaryCurrency"`
			SalaryPeriod   string   `json:"salaryPeriod"`
		} `json:"jobs"`
	}
	url := fmt.Sprintf("https://jobicy.com/api/v2/remote-jobs?count=%d", limit)
	if err := fetchJSON(ctx, url, &resp); err != nil {
		return nil, err
	}
	out := make([]CompanyJob, 0, len(resp.Jobs))
	for _, j := range resp.Jobs {
		dept := strings.TrimSpace(html.UnescapeString(firstOrEmpty(j.JobIndustry)))
		title := strings.TrimSpace(html.UnescapeString(j.JobTitle))
		company := strings.TrimSpace(html.UnescapeString(j.CompanyName))
		rj := finishJob(RawJob{
			ExternalID:     strconv.FormatInt(j.ID, 10),
			Title:          title,
			Location:       j.JobGeo,
			Remote:         true, // Jobicy is a remote-only board.
			Department:     dept,
			ApplyURL:       j.URL,
			Description:    htmlToText(j.JobDescription),
			PostedAt:       parseFeedTime(j.PubDate),
			SalaryMin:      int(math.Round(j.SalaryMin)),
			SalaryMax:      int(math.Round(j.SalaryMax)),
			SalaryCurrency: j.SalaryCurrency,
			SalaryUnit:     j.SalaryPeriod,
			Tags:           append([]string(nil), j.JobIndustry...),
			EmploymentType: firstOrEmpty(j.JobType),
			Seniority:      j.JobLevel,
		})
		out = append(out, CompanyJob{CompanyName: company, CompanyLogoURL: j.CompanyLogo, Job: rj})
	}
	return out, nil
}

// --- RemoteOK ---

func normalizeRemoteOKAnnualSalary(value float64) int {
	// RemoteOK occasionally encodes annual USD in whole thousands (55 means $55k).
	if value >= 10 && value < 1000 {
		value *= 1000
	}
	return int(math.Round(value))
}

func FetchRemoteOK(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	// The first array element is a legal/attribution notice, not a job —
	// decode loosely and skip entries missing an id.
	var resp []struct {
		ID          string   `json:"id"`
		Company     string   `json:"company"`
		CompanyLogo string   `json:"company_logo"`
		Logo        string   `json:"logo"`
		Position    string   `json:"position"`
		Description string   `json:"description"`
		Location    string   `json:"location"`
		Tags        []string `json:"tags"`
		URL         string   `json:"url"`
		ApplyURL    string   `json:"apply_url"`
		Date        string   `json:"date"`
		SalaryMin   float64  `json:"salary_min"`
		SalaryMax   float64  `json:"salary_max"`
	}
	if err := fetchJSON(ctx, "https://remoteok.com/api", &resp); err != nil {
		return nil, err
	}
	type dated struct {
		job CompanyJob
		at  time.Time
	}
	jobs := make([]dated, 0, len(resp))
	for _, j := range resp {
		if j.ID == "" {
			continue
		}
		dept := strings.TrimSpace(html.UnescapeString(firstOrEmpty(j.Tags)))
		title := strings.TrimSpace(html.UnescapeString(j.Position))
		company := strings.TrimSpace(html.UnescapeString(j.Company))
		at := parseFeedTime(j.Date)
		applyURL := strings.TrimSpace(j.ApplyURL)
		if applyURL == "" {
			applyURL = strings.TrimSpace(j.URL)
		}
		logoURL := strings.TrimSpace(j.CompanyLogo)
		if logoURL == "" {
			logoURL = strings.TrimSpace(j.Logo)
		}
		rj := finishJob(RawJob{
			ExternalID:     j.ID,
			Title:          title,
			Location:       j.Location,
			Remote:         true, // RemoteOK is a remote-only board.
			Department:     dept,
			ApplyURL:       applyURL,
			Description:    htmlToText(j.Description),
			PostedAt:       at,
			SalaryMin:      normalizeRemoteOKAnnualSalary(j.SalaryMin),
			SalaryMax:      normalizeRemoteOKAnnualSalary(j.SalaryMax),
			SalaryCurrency: "USD",
			SalaryUnit:     "year",
			Tags:           append([]string(nil), j.Tags...),
		})
		jobs = append(jobs, dated{job: CompanyJob{CompanyName: company, CompanyLogoURL: logoURL, Job: rj}, at: at})
	}
	sort.Slice(jobs, func(i, k int) bool { return jobs[i].at.After(jobs[k].at) })
	if len(jobs) > limit {
		jobs = jobs[:limit]
	}
	out := make([]CompanyJob, len(jobs))
	for i, d := range jobs {
		out[i] = d.job
	}
	return out, nil
}

// --- Himalayas ---

// FetchHimalayas pulls the keyless Himalayas remote-jobs feed. Like Jobicy and
// RemoteOK it carries a per-job company logo, which feeds the company-logo cards
// directly. pubDate/expiryDate are epoch seconds; guid is a stable per-posting
// URL used as the external id.
func FetchHimalayas(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	type himalayasItem struct {
		Title                string   `json:"title"`
		CompanyName          string   `json:"companyName"`
		CompanyLogo          string   `json:"companyLogo"`
		EmploymentType       string   `json:"employmentType"`
		Seniority            []string `json:"seniority"`
		LocationRestrictions []string `json:"locationRestrictions"`
		Categories           []string `json:"categories"`
		Description          string   `json:"description"`
		ApplicationLink      string   `json:"applicationLink"`
		GUID                 string   `json:"guid"`
		PubDate              int64    `json:"pubDate"`
		MinSalary            float64  `json:"minSalary"`
		MaxSalary            float64  `json:"maxSalary"`
		Currency             string   `json:"currency"`
		SalaryPeriod         string   `json:"salaryPeriod"`
	}
	const pageSize = 20
	out := make([]CompanyJob, 0, limit)
	seen := make(map[string]bool)
	var pageErr error
	for offset := 0; len(out) < limit && offset < 2000; {
		var resp struct {
			Jobs []himalayasItem `json:"jobs"`
		}
		reqURL := fmt.Sprintf("https://himalayas.app/jobs/api?limit=%d&offset=%d", min(pageSize, limit-len(out)), offset)
		if err := fetchJSON(ctx, reqURL, &resp); err != nil {
			if len(out) == 0 {
				return nil, err
			}
			pageErr = fmt.Errorf("himalayas: offset %d: %w", offset, err)
			break
		}
		if len(resp.Jobs) == 0 {
			break
		}
		added := 0
		for _, j := range resp.Jobs {
			if len(out) >= limit {
				break
			}
			extID := strings.TrimSpace(j.GUID)
			if extID == "" {
				extID = strings.TrimSpace(j.ApplicationLink)
			}
			if extID != "" {
				if seen[extID] {
					continue
				}
				seen[extID] = true
			}
			added++
			dept := strings.TrimSpace(html.UnescapeString(firstOrEmpty(j.Categories)))
			loc := expandLocationCountryCodes(strings.Join(j.LocationRestrictions, ", "))
			title := strings.TrimSpace(html.UnescapeString(j.Title))
			company := strings.TrimSpace(html.UnescapeString(j.CompanyName))
			tags := append(append([]string(nil), j.Categories...), j.LocationRestrictions...)
			rj := finishJob(RawJob{
				ExternalID:     extID,
				Title:          title,
				Location:       loc,
				Remote:         true, // Himalayas is a remote-only board.
				Department:     dept,
				ApplyURL:       j.ApplicationLink,
				Description:    htmlToText(j.Description),
				PostedAt:       unixFeedTime(j.PubDate),
				SalaryMin:      int(math.Round(j.MinSalary)),
				SalaryMax:      int(math.Round(j.MaxSalary)),
				SalaryCurrency: j.Currency,
				SalaryUnit:     j.SalaryPeriod,
				Tags:           tags,
				EmploymentType: j.EmploymentType,
				Seniority:      firstOrEmpty(j.Seniority),
			})
			out = append(out, CompanyJob{CompanyName: company, CompanyLogoURL: j.CompanyLogo, Job: rj})
		}
		if added == 0 || len(resp.Jobs) < pageSize {
			break
		}
		offset += len(resp.Jobs)
	}
	return out, pageErr
}
