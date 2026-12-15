package ingest

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// FetchUSAJOBS pulls federal IT roles from the official USAJOBS Search API.
// Requires USAJOBS_API_KEY and USAJOBS_USER_AGENT (registered email). When
// credentials are unset the call returns an empty slice so local/dev still boots.
func FetchUSAJOBS(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	apiKey := strings.TrimSpace(os.Getenv("USAJOBS_API_KEY"))
	userAgent := strings.TrimSpace(os.Getenv("USAJOBS_USER_AGENT"))
	if apiKey == "" || userAgent == "" {
		return nil, nil
	}

	out := make([]CompanyJob, 0, limit)
	page := 1
	pageSize := 500
	if pageSize > limit {
		pageSize = limit
	}

	for len(out) < limit {
		results, totalPages, err := fetchUSAJOBSPage(ctx, apiKey, userAgent, page, pageSize)
		if err != nil {
			return out, err
		}
		if len(results) == 0 {
			break
		}
		for _, job := range results {
			if len(out) >= limit {
				break
			}
			out = append(out, job)
		}
		if page >= totalPages {
			break
		}
		page++
	}
	return out, nil
}

func fetchUSAJOBSPage(ctx context.Context, apiKey, userAgent string, page, pageSize int) ([]CompanyJob, int, error) {
	q := url.Values{}
	// Federal tech OPM series: IT Mgmt (2210), CS (1550), CompEng (0854),
	// Data Science (1560), OR (1515), Math (1520), Electronics Eng (0855).
	q.Set("JobCategoryCode", "2210;1550;0854;1560;1515;1520;0855")
	q.Set("ResultsPerPage", strconv.Itoa(pageSize))
	q.Set("Page", strconv.Itoa(page))
	q.Set("SortField", "DatePosted")
	q.Set("SortDirection", "Desc")

	reqURL := "https://data.usajobs.gov/api/search?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Host", "data.usajobs.gov")
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Authorization-Key", apiKey)
	req.Header.Set("Accept", "application/json")

	res, err := httpClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(res.Body, 2<<10))
		return nil, 0, fmt.Errorf("USAJOBS HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(body)))
	}

	var resp struct {
		SearchResult struct {
			SearchResultCount    int `json:"SearchResultCount"`
			SearchResultCountAll int `json:"SearchResultCountAll"`
			SearchResultItems    []struct {
				MatchedObjectId         string `json:"MatchedObjectId"`
				MatchedObjectDescriptor struct {
					PositionID              string   `json:"PositionID"`
					PositionTitle           string   `json:"PositionTitle"`
					PositionURI             string   `json:"PositionURI"`
					ApplyURI                []string `json:"ApplyURI"`
					PositionLocationDisplay string   `json:"PositionLocationDisplay"`
					OrganizationName        string   `json:"OrganizationName"`
					DepartmentName          string   `json:"DepartmentName"`
					PublicationStartDate    string   `json:"PublicationStartDate"`
					UserArea                struct {
						Details struct {
							JobSummary string `json:"JobSummary"`
						} `json:"Details"`
					} `json:"UserArea"`
					PositionRemuneration []struct {
						MinimumRange     string `json:"MinimumRange"`
						MaximumRange     string `json:"MaximumRange"`
						RateIntervalCode string `json:"RateIntervalCode"`
					} `json:"PositionRemuneration"`
					PositionLocation []struct {
						LocationName string `json:"LocationName"`
						CountryCode  string `json:"CountryCode"`
						CityName     string `json:"CityName"`
					} `json:"PositionLocation"`
				} `json:"MatchedObjectDescriptor"`
			} `json:"SearchResultItems"`
		} `json:"SearchResult"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, maxBodyBytes)).Decode(&resp); err != nil {
		return nil, 0, err
	}

	items := resp.SearchResult.SearchResultItems
	out := make([]CompanyJob, 0, len(items))
	for _, item := range items {
		d := item.MatchedObjectDescriptor
		title := strings.TrimSpace(html.UnescapeString(d.PositionTitle))
		if title == "" {
			continue
		}
		extID := strings.TrimSpace(item.MatchedObjectId)
		if extID == "" {
			extID = strings.TrimSpace(d.PositionID)
		}
		if extID == "" {
			continue
		}
		applyURL := firstOrEmpty(d.ApplyURI)
		if applyURL == "" {
			applyURL = strings.TrimSpace(d.PositionURI)
		}
		location := strings.TrimSpace(html.UnescapeString(d.PositionLocationDisplay))
		if location == "" && len(d.PositionLocation) > 0 {
			location = strings.TrimSpace(html.UnescapeString(d.PositionLocation[0].LocationName))
		}
		if location == "" {
			location = "United States"
		} else if !mentionsUSA(strings.ToLower(location)) && !hasUSCityState(location) {
			location = location + ", United States"
		}
		remote := strings.Contains(strings.ToLower(location), "remote") ||
			strings.Contains(strings.ToLower(location), "telework")
		org := strings.TrimSpace(html.UnescapeString(d.OrganizationName))
		if org == "" {
			org = strings.TrimSpace(html.UnescapeString(d.DepartmentName))
		}
		if org == "" {
			org = "USAJOBS"
		}
		dept := strings.TrimSpace(html.UnescapeString(d.DepartmentName))
		desc := htmlToText(d.UserArea.Details.JobSummary)
		posted := parseFeedTime(d.PublicationStartDate)
		// USAJOBS sometimes emits dates without timezone; try a second layout.
		if posted.IsZero() {
			if t, err := time.Parse("2006-01-02", strings.TrimSpace(d.PublicationStartDate)); err == nil {
				posted = t
			}
		}
		var salMin, salMax int
		var salUnit, salCurrency string
		if len(d.PositionRemuneration) > 0 {
			rem := d.PositionRemuneration[0]
			if f, err := strconv.ParseFloat(strings.TrimSpace(rem.MinimumRange), 64); err == nil && f > 0 {
				salMin = int(math.Round(f))
			}
			if f, err := strconv.ParseFloat(strings.TrimSpace(rem.MaximumRange), 64); err == nil && f > 0 {
				salMax = int(math.Round(f))
			}
			switch strings.ToUpper(strings.TrimSpace(rem.RateIntervalCode)) {
			case "PA", "YR", "YEAR":
				salUnit = "year"
			case "PH", "HR", "HOUR":
				salUnit = "hour"
			case "PM", "MO", "MONTH":
				salUnit = "month"
			default:
				if salMin > 0 || salMax > 0 {
					salUnit = "year"
				}
			}
			if salMin > 0 || salMax > 0 {
				salCurrency = "USD"
			}
		}
		rj := finishJob(RawJob{
			ExternalID:     extID,
			Title:          title,
			Location:       expandLocationCountryCodes(location),
			Remote:         remote,
			Department:     dept,
			ApplyURL:       applyURL,
			Description:    desc,
			PostedAt:       posted,
			SalaryMin:      salMin,
			SalaryMax:      salMax,
			SalaryCurrency: salCurrency,
			SalaryUnit:     salUnit,
			Tags:           []string{"usajobs", "federal"},
		})
		out = append(out, CompanyJob{CompanyName: org, Job: rj})
	}

	totalPages := 1
	if pageSize > 0 && resp.SearchResult.SearchResultCountAll > 0 {
		totalPages = (resp.SearchResult.SearchResultCountAll + pageSize - 1) / pageSize
		if totalPages < 1 {
			totalPages = 1
		}
	}
	return out, totalPages, nil
}
