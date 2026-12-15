package ingest

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const oorwinPublicAPI = "https://api.oorwin.ai/api/v2/careers/"

func oorwinPublicRead(ctx context.Context, method string, body any, out any) error {
	endpoint := oorwinPublicAPI + method
	_, err := validatePublicCareerURL(ctx, endpoint)
	if err != nil {
		return err
	}
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	res, err := publicRedirectClient(ctx).Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("oorwin: public listing returned HTTP %d", res.StatusCode)
	}
	data, err = io.ReadAll(io.LimitReader(res.Body, maxBodyBytes+1))
	if err != nil {
		return err
	}
	if int64(len(data)) > maxBodyBytes {
		return errors.New("oorwin: response exceeds collection limit")
	}
	return json.Unmarshal(data, out)
}

type oorwinPosting struct {
	ID           int    `json:"id"`
	Title        string `json:"title"`
	HashID       string `json:"computed_sha1_job_id"`
	City         string `json:"city"`
	Country      string `json:"country_format_name"`
	RemoteStatus string `json:"remote_status"`
	JobType      string `json:"job_type"`
	Published    string `json:"cp_published_on"`
}

func FetchOorwin(ctx context.Context, tenant string) ([]RawJob, bool, error) {
	if !plainBoardTokenRe.MatchString(tenant) || reservedSubdomains[strings.ToLower(tenant)] {
		return nil, false, fmt.Errorf("invalid Oorwin tenant")
	}
	// The tenant SPA disallows crawling. Collection uses only the separate
	// public careers API and checks the policy on that request host.
	apiURL, err := validatePublicCareerURL(ctx, oorwinPublicAPI+"getJobList")
	if err != nil {
		return nil, false, err
	}
	apiRules, _, err := fetchRobotsAndSitemaps(ctx, apiURL)
	if err != nil {
		return nil, false, err
	}
	for _, path := range []string{"/api/v2/careers/getJobList", "/api/v2/careers/job_view"} {
		if !robotsAllowsPath(apiRules, path) {
			return nil, false, errors.New("oorwin: public API disallows collection in robots.txt")
		}
	}
	var jobs []RawJob
	seen := map[int]bool{}
	total := 0
	const pageLimit = 20
	for page := 1; page <= pageLimit; page++ {
		var response struct {
			Status int `json:"status"`
			Data   struct {
				Listing struct {
					Jobs     []oorwinPosting `json:"data"`
					Total    int             `json:"total"`
					LastPage int             `json:"last_page"`
				} `json:"list_details"`
			} `json:"data"`
		}
		err := oorwinPublicRead(ctx, "getJobList", map[string]any{"sub_domain": tenant, "limit": 15, "page": page, "order": "cp_published_on", "sort": "desc", "list_type": 1, "search1": "", "search2": []string{}, "Experience": []string{}, "Job_type": []string{}, "getDefaultData": true, "template_format": true}, &response)
		if err != nil {
			return jobs, false, err
		}
		listing := response.Data.Listing
		if response.Status != 1 || listing.LastPage < 1 || listing.Total < 0 {
			return jobs, false, errors.New("oorwin: rejected public listing")
		}
		added := 0
		for _, item := range listing.Jobs {
			if item.ID <= 0 || item.HashID == "" || strings.TrimSpace(item.Title) == "" {
				return jobs, false, errors.New("oorwin: returned a job without stable identity")
			}
			if seen[item.ID] {
				continue
			}
			seen[item.ID] = true
			added++
			var detail struct {
				Status int `json:"status"`
				Data   struct {
					JobURL string `json:"jobUrl"`
					Job    struct {
						Description string `json:"job_description"`
					} `json:"job_details"`
				} `json:"data"`
			}
			if err := oorwinPublicRead(ctx, "job_view", map[string]any{"sub_domain": tenant, "job_id": item.HashID, "view_type": "1"}, &detail); err != nil {
				return jobs, false, err
			}
			if detail.Status != 1 {
				return jobs, false, errors.New("oorwin: rejected public job detail")
			}
			applyURL := "https://" + tenant + ".oorwin.ai/careers/#/job/" + strconv.Itoa(item.ID)
			if u, e := url.Parse(detail.Data.JobURL); e == nil && u.Scheme == "https" && u.User == nil && (u.Host == tenant+".oorwin.ai" || u.Host == tenant+".oorwin.com") && strings.HasPrefix(u.Path, "/careers/") {
				applyURL = u.String()
			}
			employmentType := item.JobType
			if strings.EqualFold(employmentType, "Contractual") {
				employmentType = "contract"
			}
			postedAt, _ := time.Parse("2006-01-02 15:04:05.000", item.Published)
			jobs = append(jobs, finishJob(RawJob{ExternalID: strconv.Itoa(item.ID), Title: item.Title, Location: strings.Trim(strings.Join([]string{item.City, item.Country}, ", "), ", "), Remote: strings.EqualFold(item.RemoteStatus, "Remote"), EmploymentType: employmentType, ApplyURL: applyURL, Description: htmlToText(detail.Data.Job.Description), PostedAt: postedAt}))
		}
		total = max(total, listing.Total)
		if page >= listing.LastPage && len(seen) == total {
			return jobs, true, nil
		}
		if added == 0 {
			return jobs, false, errors.New("oorwin: pagination stopped before the advertised total")
		}
	}
	return jobs, false, nil
}
