package ingest

import (
	"encoding/json"
	"fmt"
	"html"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

var ycPageAttribute = regexp.MustCompile(`(?i)\bdata-page\s*=\s*(?:"([^"]+)"|'([^']+)')`)

func parseYCPage(body []byte) ([]CompanyJob, bool, error) {
	match := ycPageAttribute.FindSubmatch(body)
	if match == nil {
		return nil, false, nil
	}
	var page struct {
		Props struct {
			Jobs []struct {
				ID             int64  `json:"id"`
				CompanyName    string `json:"companyName"`
				CompanyLogoURL string `json:"companyLogoUrl"`
				Title          string `json:"title"`
				Location       string `json:"location"`
				JobType        string `json:"jobType"`
				RoleType       string `json:"roleType"`
				ApplyURL       string `json:"applyUrl"`
			} `json:"jobs"`
		} `json:"props"`
	}
	data := html.UnescapeString(firstNonEmpty(string(match[1]), string(match[2])))
	if err := json.Unmarshal([]byte(data), &page); err != nil {
		return nil, true, fmt.Errorf("yc_jobs: invalid listing data: %w", err)
	}
	if page.Props.Jobs == nil {
		return nil, false, nil
	}
	var jobs []CompanyJob
	seen := map[int64]bool{}
	for _, item := range page.Props.Jobs {
		if item.ID <= 0 || seen[item.ID] || strings.TrimSpace(item.Title) == "" || strings.TrimSpace(item.CompanyName) == "" {
			continue
		}
		link, err := url.Parse(strings.TrimSpace(item.ApplyURL))
		if err != nil || link.Scheme != "https" || link.User != nil {
			continue
		}
		switch strings.ToLower(link.Host) {
		case "account.ycombinator.com":
			next, err := url.Parse(link.Query().Get("continue"))
			if link.Path != "/authenticate" || err != nil || next.Scheme != "https" || next.User != nil || next.Host != "www.workatastartup.com" {
				continue
			}
		case "www.workatastartup.com", "www.ycombinator.com":
		default:
			continue
		}
		seen[item.ID] = true
		jobs = append(jobs, feedJob(item.CompanyName, item.CompanyLogoURL, RawJob{
			ExternalID: "yc-" + strconv.FormatInt(item.ID, 10),
			Title:      item.Title, Location: item.Location, Department: item.RoleType,
			EmploymentType: item.JobType, ApplyURL: link.String(),
			Remote: inferRemote(item.Location), Tags: []string{"yc", "startup"},
		}))
	}
	if len(page.Props.Jobs) > 0 && len(jobs) == 0 {
		return nil, true, fmt.Errorf("yc_jobs: no usable jobs in listing")
	}
	return jobs, true, nil
}
