package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var bullhornPublicIdentifier = regexp.MustCompile(`^[A-Za-z0-9]{1,128}$`)

func validBullhornPortal(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && u.Port() == "" && u.RawQuery == "" && u.Fragment == "" && strings.HasSuffix(strings.TrimRight(u.Path, "/"), "/bullhorn-oscp")
}

func FetchBullhorn(ctx context.Context, portal string) ([]RawJob, bool, error) {
	if !validBullhornPortal(portal) {
		return nil, false, fmt.Errorf("invalid Bullhorn public portal URL")
	}
	configURL := strings.TrimRight(portal, "/") + "/app.json"
	u, err := validatePublicCareerURL(ctx, configURL)
	if err != nil {
		return nil, false, err
	}
	rules, _, err := fetchRobotsAndSitemaps(ctx, u)
	if err != nil {
		return nil, false, err
	}
	if !robotsAllowsPath(rules, u.RequestURI()) {
		return nil, false, errors.New("bullhorn: portal policy disallows configuration collection")
	}
	body, err := fetchListingHTMLBytes(ctx, configURL, 1<<20)
	if err != nil {
		return nil, false, err
	}
	var config struct {
		Service struct {
			CorpToken string          `json:"corpToken"`
			Swimlane  string          `json:"swimlane"`
			Port      json.RawMessage `json:"port"`
		} `json:"service"`
		Criteria struct {
			Field  string   `json:"field"`
			Values []string `json:"values"`
		} `json:"additionalJobCriteria"`
	}
	if err = json.Unmarshal(body, &config); err != nil {
		return nil, false, fmt.Errorf("invalid Bullhorn public configuration")
	}
	if !bullhornPublicIdentifier.MatchString(config.Service.CorpToken) || !numericJobIDRe.MatchString(config.Service.Swimlane) || len(config.Service.Swimlane) > 3 {
		return nil, false, fmt.Errorf("invalid Bullhorn public tenant")
	}
	port := strings.Trim(string(config.Service.Port), `"`)
	if port != "" && port != "null" && port != "443" {
		return nil, false, fmt.Errorf("unsupported Bullhorn public port")
	}
	if field := strings.TrimSpace(config.Criteria.Field); field != "" && field != "[ FILTER FIELD HERE ]" {
		return nil, false, errors.New("bullhorn: portal has custom job criteria requiring a scoped connector")
	}
	endpoint := "https://public-rest" + config.Service.Swimlane + ".bullhornstaffing.com/rest-services/" + config.Service.CorpToken + "/search/JobOrder"
	api, err := validatePublicCareerURL(ctx, endpoint)
	if err != nil {
		return nil, false, err
	}
	rules, _, err = fetchRobotsAndSitemaps(ctx, api)
	if err != nil {
		return nil, false, err
	}
	var jobs []RawJob
	seen := map[int64]bool{}
	total := 0
	const batch = 100
	for page := 0; page < 20; page++ {
		q := url.Values{"query": {"(isOpen:1) AND (isDeleted:0)"}, "fields": {"id,title,address(city,state,countryName),employmentType,dateLastPublished,publicDescription,isOpen,isPublic,isDeleted"}, "count": {strconv.Itoa(batch)}, "start": {strconv.Itoa(page * batch)}, "sort": {"-dateLastPublished"}, "showTotalMatched": {"true"}}
		api.RawQuery = q.Encode()
		if !robotsAllowsPath(rules, api.RequestURI()) {
			return jobs, false, errors.New("bullhorn: public API disallows collection")
		}
		data, err := fetchListingHTMLBytes(ctx, api.String(), maxContentBodyBytes)
		if err != nil {
			return jobs, false, err
		}
		var response struct {
			Total *int `json:"total"`
			Start *int `json:"start"`
			Count *int `json:"count"`
			Data  []struct {
				ID             int64           `json:"id"`
				Title          string          `json:"title"`
				Description    string          `json:"publicDescription"`
				EmploymentType string          `json:"employmentType"`
				Published      int64           `json:"dateLastPublished"`
				Open           bool            `json:"isOpen"`
				Public         json.RawMessage `json:"isPublic"`
				Deleted        bool            `json:"isDeleted"`
				Address        struct {
					City    string `json:"city"`
					State   string `json:"state"`
					Country string `json:"countryName"`
				} `json:"address"`
			} `json:"data"`
		}
		if json.Unmarshal(data, &response) != nil || response.Total == nil || response.Start == nil || response.Count == nil || *response.Total < 0 || *response.Start != page*batch || *response.Count != len(response.Data) {
			return jobs, false, fmt.Errorf("invalid Bullhorn public listing metadata")
		}
		for _, item := range response.Data {
			if item.ID <= 0 || strings.TrimSpace(item.Title) == "" || seen[item.ID] {
				return jobs, false, errors.New("bullhorn: listing has missing or repeated identity")
			}
			seen[item.ID] = true
			if !item.Open || (string(item.Public) != "1" && string(item.Public) != "true") || item.Deleted {
				continue
			}
			location := strings.Join(nonEmptyBullhornLocation(item.Address.City, item.Address.State, item.Address.Country), ", ")
			employment := item.EmploymentType
			if strings.EqualFold(employment, "Direct Hire") {
				employment = "full-time"
			}
			posted := time.Time{}
			if item.Published > 0 {
				posted = time.UnixMilli(item.Published)
			}
			jobs = append(jobs, finishJob(RawJob{ExternalID: strconv.FormatInt(item.ID, 10), Title: item.Title, Location: location, Remote: inferRemote(location), EmploymentType: employment, PostedAt: posted, Description: htmlToText(item.Description), ApplyURL: strings.TrimRight(portal, "/") + "/#/jobs/" + strconv.FormatInt(item.ID, 10)}))
		}
		total = max(total, *response.Total)
		if len(seen) == total {
			return jobs, true, nil
		}
		if len(response.Data) < batch || len(seen) > total {
			return jobs, false, errors.New("bullhorn: listing ended before advertised total")
		}
	}
	return jobs, false, nil
}

func nonEmptyBullhornLocation(parts ...string) []string {
	var out []string
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
