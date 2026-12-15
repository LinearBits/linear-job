package ingest

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Large employers that run their own career sites on Eightfold, Oracle Cloud
// HCM, or a first-party job search (Amazon, Atlassian). Each reads the public
// JSON the career site itself calls. Eightfold, Oracle HCM and Amazon cap the
// listing at the newest roles, so their boards are persisted as partial;
// Atlassian publishes every open role in one document.

var (
	// eightfoldBoardTokenRe is "{career host}/{domain}", e.g.
	// "qualcomm.eightfold.ai/qualcomm.com".
	eightfoldBoardTokenRe = regexp.MustCompile(`^([a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,5})/([a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4})$`)
	// oracleHCMBoardTokenRe is "{pod}.fa[.{region}]/{siteNumber}", the
	// career site's host labels before ".oraclecloud.com" and its site id,
	// e.g. "jpmc.fa/CX_1001", "eeho.fa.us2/CX_45001" or "eofe.fa.us2/BNY-Careers".
	oracleHCMBoardTokenRe = regexp.MustCompile(`^([a-z0-9-]{1,63}\.fa(?:\.[a-z0-9-]{1,30})?)/([A-Za-z0-9][A-Za-z0-9_-]{0,63})$`)
	oracleHCMHostRe       = regexp.MustCompile(`(?i)^([a-z0-9-]+\.fa(?:\.[a-z0-9-]+)?)\.oraclecloud\.com$`)
	oracleHCMSiteRe       = regexp.MustCompile(`(?i)/hcmUI/CandidateExperience/[a-z]{2}(?:-[A-Z]{2})?/sites/([A-Za-z0-9][A-Za-z0-9_-]*)`)
)

// eightfoldCareerHosts are employer-branded hosts that serve Eightfold's
// career API. Every other Eightfold board lives on {tenant}.eightfold.ai, so
// a token can never point ingest at an arbitrary host.
var eightfoldCareerHosts = map[string]bool{
	"apply.careers.microsoft.com": true,
	"explore.jobs.netflix.net":    true,
}

func eightfoldHostAllowed(host string) bool {
	if eightfoldCareerHosts[host] {
		return true
	}
	tenant, ok := strings.CutSuffix(host, ".eightfold.ai")
	return ok && tenant != "" && !strings.Contains(tenant, ".")
}

func validEightfoldToken(token string) bool {
	m := eightfoldBoardTokenRe.FindStringSubmatch(token)
	return len(m) == 3 && eightfoldHostAllowed(m[1])
}

// amazonBoardToken is the one Amazon board: amazon.jobs lists every Amazon
// business (AWS, devices, retail tech) on a single search.
const amazonBoardToken = "amazon"

// --- Eightfold ---

const (
	eightfoldPageSize = 10 // fixed by the API
	eightfoldMaxPages = 200
)

// eightfoldPageGap paces pages: Eightfold answers 429 to a fast crawl.
var eightfoldPageGap = time.Second

type eightfoldDisplayID string

func (id *eightfoldDisplayID) UnmarshalJSON(raw []byte) error {
	if string(raw) == "null" {
		*id = ""
		return nil
	}
	if len(raw) > 0 && raw[0] == '"' {
		var value string
		if err := json.Unmarshal(raw, &value); err != nil {
			return err
		}
		*id = eightfoldDisplayID(value)
		return nil
	}
	var value json.Number
	if err := json.Unmarshal(raw, &value); err != nil {
		return err
	}
	*id = eightfoldDisplayID(value.String())
	return nil
}

type eightfoldPosition struct {
	ID                 int64              `json:"id"`
	Name               string             `json:"name"`
	DisplayJobID       eightfoldDisplayID `json:"displayJobId"`
	DisplayJobIDSnake  eightfoldDisplayID `json:"display_job_id"`
	Location           string             `json:"location"`
	Locations          []string           `json:"locations"`
	Department         string             `json:"department"`
	PostedTs           int64              `json:"postedTs"`
	CreateTs           int64              `json:"t_create"`
	WorkLocation       string             `json:"workLocationOption"`
	WorkLocationSnake  string             `json:"work_location_option"`
	PositionURL        string             `json:"positionUrl"`
	CanonicalPosURL    string             `json:"canonicalPositionUrl"`
	JobDescriptionHTML string             `json:"job_description"`
}

// FetchEightfold reads an Eightfold career site's newest roles. Newer sites
// answer the "pcsx" search; older ones only the v2 jobs API, so a 403/404 on
// the first pcsx page switches to v2.
func FetchEightfold(ctx context.Context, token string) ([]RawJob, bool, error) {
	m := eightfoldBoardTokenRe.FindStringSubmatch(token)
	if len(m) != 3 || !eightfoldHostAllowed(m[1]) {
		return nil, false, fmt.Errorf("eightfold token %q must look like tenant.eightfold.ai/domain.com", token)
	}
	host, domain := m[1], m[2]
	base := "https://" + host
	pageURL := func(v2 bool, start int) string {
		q := url.Values{"domain": {domain}, "start": {strconv.Itoa(start)}, "sort_by": {"timestamp"}}
		if v2 {
			q.Set("num", strconv.Itoa(eightfoldPageSize))
			return base + "/api/apply/v2/jobs?" + q.Encode()
		}
		q.Set("query", "")
		q.Set("location", "")
		return base + "/api/pcsx/search?" + q.Encode()
	}
	v2 := false
	var out []RawJob
	total := -1
	seen := map[string]bool{}
	for page := 0; page < eightfoldMaxPages; page++ {
		var resp struct {
			Count     int                 `json:"count"`
			Positions []eightfoldPosition `json:"positions"`
			Data      struct {
				Count     int                 `json:"count"`
				Positions []eightfoldPosition `json:"positions"`
			} `json:"data"`
		}
		status, err := getJSONStatus(ctx, pageURL(v2, page*eightfoldPageSize), &resp)
		if page == 0 && !v2 && (status == http.StatusForbidden || status == http.StatusNotFound) {
			v2 = true
			status, err = getJSONStatus(ctx, pageURL(v2, 0), &resp)
		}
		if err != nil {
			if status == http.StatusTooManyRequests && len(out) > 0 {
				// Throttled mid-listing: keep the newest roles already read.
				return out, false, nil
			}
			return out, false, err
		}
		positions, count := resp.Data.Positions, resp.Data.Count
		if v2 {
			positions, count = resp.Positions, resp.Count
		}
		total = max(total, count)
		for _, p := range positions {
			job, ok := eightfoldJob(base, p)
			if !ok || seen[job.ExternalID] {
				continue
			}
			seen[job.ExternalID] = true
			out = append(out, job)
		}
		if len(positions) < eightfoldPageSize || (total > 0 && len(out) >= total) {
			break
		}
		if !sleepOrDone(ctx, eightfoldPageGap) {
			return out, false, ctx.Err()
		}
	}
	return out, listingComplete(total, len(out)), nil
}

func eightfoldJob(base string, p eightfoldPosition) (RawJob, bool) {
	if strings.TrimSpace(p.Name) == "" || p.ID == 0 {
		return RawJob{}, false
	}
	externalID := firstNonEmpty(string(p.DisplayJobID), string(p.DisplayJobIDSnake), strconv.FormatInt(p.ID, 10))
	location := p.Location
	if len(p.Locations) > 0 {
		location = p.Locations[0]
	}
	applyURL := p.CanonicalPosURL
	if applyURL == "" {
		path := p.PositionURL
		if path == "" {
			path = "/careers/job/" + strconv.FormatInt(p.ID, 10)
		}
		applyURL = base + path
	}
	var posted time.Time
	if ts := max(p.PostedTs, p.CreateTs); ts > 0 {
		posted = time.Unix(ts, 0).UTC()
	}
	work := strings.ToLower(firstNonEmpty(p.WorkLocation, p.WorkLocationSnake))
	return finishJob(RawJob{
		ExternalID:  externalID,
		Title:       p.Name,
		Location:    expandLocationCountryCodes(location),
		Department:  p.Department,
		Remote:      work == "remote",
		WorkMode:    work,
		ApplyURL:    applyURL,
		Description: htmlToText(p.JobDescriptionHTML),
		PostedAt:    posted,
	}), true
}

// --- Oracle Cloud HCM (Candidate Experience) ---

const (
	oracleHCMPageSize = 200
	oracleHCMMaxPages = 100
)

// FetchOracleHCM reads an Oracle Recruiting Cloud career site's newest roles
// through the site's own requisition search.
func FetchOracleHCM(ctx context.Context, token string) ([]RawJob, bool, error) {
	m := oracleHCMBoardTokenRe.FindStringSubmatch(token)
	if len(m) != 3 {
		return nil, false, fmt.Errorf("oracle hcm token %q must look like pod.fa.us2/CX_1", token)
	}
	host, site := m[1]+".oraclecloud.com", m[2]
	base := "https://" + host
	var out []RawJob
	total := -1
	for page := 0; page < oracleHCMMaxPages; page++ {
		// The finder takes ;-separated, comma-joined arguments, so the query
		// is assembled by hand rather than through url.Values.
		reqURL := fmt.Sprintf("%s/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=%s,limit=%d,offset=%d,sortBy=POSTING_DATES_DESC",
			base, url.QueryEscape(site), oracleHCMPageSize, page*oracleHCMPageSize)
		var resp struct {
			Items []struct {
				TotalJobsCount  int `json:"TotalJobsCount"`
				RequisitionList []struct {
					ID                string `json:"Id"`
					Title             string `json:"Title"`
					PostedDate        string `json:"PostedDate"`
					PrimaryLocation   string `json:"PrimaryLocation"`
					JobFamily         string `json:"JobFamily"`
					JobFunction       string `json:"JobFunction"`
					WorkplaceType     string `json:"WorkplaceType"`
					WorkplaceTypeCode string `json:"WorkplaceTypeCode"`
					ShortDescription  string `json:"ShortDescriptionStr"`
				} `json:"requisitionList"`
			} `json:"items"`
		}
		if _, err := getJSONStatus(ctx, reqURL, &resp); err != nil {
			return out, false, err
		}
		if len(resp.Items) == 0 {
			break
		}
		item := resp.Items[0]
		total = max(total, item.TotalJobsCount)
		for _, r := range item.RequisitionList {
			if strings.TrimSpace(r.ID) == "" || strings.TrimSpace(r.Title) == "" {
				continue
			}
			var posted time.Time
			if t, err := time.Parse("2006-01-02", strings.TrimSpace(r.PostedDate)); err == nil {
				posted = t.UTC()
			}
			workplace := strings.ToLower(r.WorkplaceType + " " + r.WorkplaceTypeCode)
			out = append(out, finishJob(RawJob{
				ExternalID:  r.ID,
				Title:       r.Title,
				Location:    expandLocationCountryCodes(r.PrimaryLocation),
				Department:  firstNonEmpty(r.JobFamily, r.JobFunction),
				Remote:      strings.Contains(workplace, "remote"),
				WorkMode:    firstNonEmpty(r.WorkplaceType, r.WorkplaceTypeCode),
				ApplyURL:    fmt.Sprintf("%s/hcmUI/CandidateExperience/en/sites/%s/job/%s", base, url.PathEscape(site), url.PathEscape(r.ID)),
				Description: strings.TrimSpace(r.ShortDescription),
				PostedAt:    posted,
			}))
		}
		if len(item.RequisitionList) < oracleHCMPageSize || (total > 0 && len(out) >= total) {
			break
		}
		if !sleepOrDone(ctx, 250*time.Millisecond) {
			return out, false, ctx.Err()
		}
	}
	return out, listingComplete(total, len(out)), nil
}

// --- Amazon (amazon.jobs) ---

const (
	amazonPageSize = 100
	amazonMaxPages = 20
)

// amazonTechCategories are amazon.jobs' engineering, science, and technical
// program job categories; the rest of the site is retail and operations.
var amazonTechCategories = []string{
	"software-development", "machine-learning-science", "data-science", "research-science",
	"solutions-architect", "systems-quality-security-engineering", "hardware-development",
	"database-administration", "business-intelligence", "project-program-product-management-technical",
}

// FetchAmazon reads amazon.jobs' newest technical roles.
func FetchAmazon(ctx context.Context, token string) ([]RawJob, bool, error) {
	if token != amazonBoardToken {
		return nil, false, fmt.Errorf("amazon board token must be %q", amazonBoardToken)
	}
	var out []RawJob
	total := -1
	for page := 0; page < amazonMaxPages; page++ {
		q := url.Values{
			"result_limit": {strconv.Itoa(amazonPageSize)},
			"offset":       {strconv.Itoa(page * amazonPageSize)},
			"sort":         {"recent"},
			"category[]":   amazonTechCategories,
		}
		var resp struct {
			Hits int `json:"hits"`
			Jobs []struct {
				IDICIMS            string `json:"id_icims"`
				ID                 string `json:"id"`
				Title              string `json:"title"`
				JobPath            string `json:"job_path"`
				NormalizedLocation string `json:"normalized_location"`
				Location           string `json:"location"`
				JobCategory        string `json:"job_category"`
				PostedDate         string `json:"posted_date"`
				DescriptionShort   string `json:"description_short"`
			} `json:"jobs"`
		}
		if _, err := getJSONStatus(ctx, "https://www.amazon.jobs/en/search.json?"+q.Encode(), &resp); err != nil {
			return out, false, err
		}
		total = max(total, resp.Hits)
		for _, j := range resp.Jobs {
			id := firstNonEmpty(j.IDICIMS, j.ID)
			if id == "" || strings.TrimSpace(j.Title) == "" || !strings.HasPrefix(j.JobPath, "/") {
				continue
			}
			var posted time.Time
			if t, err := time.Parse("January 2, 2006", strings.TrimSpace(j.PostedDate)); err == nil {
				posted = t.UTC()
			}
			location := strings.TrimSpace(j.NormalizedLocation)
			if strings.HasSuffix(location, ", USA") {
				location = strings.TrimSuffix(location, ", USA") + ", United States"
			}
			if location == "" {
				location = j.Location
			}
			out = append(out, finishJob(RawJob{
				ExternalID:  id,
				Title:       j.Title,
				Location:    location,
				Department:  j.JobCategory,
				ApplyURL:    "https://www.amazon.jobs" + j.JobPath,
				Description: htmlToText(j.DescriptionShort),
				PostedAt:    posted,
			}))
		}
		if len(resp.Jobs) < amazonPageSize || (total > 0 && len(out) >= total) {
			break
		}
		if !sleepOrDone(ctx, 250*time.Millisecond) {
			return out, false, ctx.Err()
		}
	}
	return out, listingComplete(total, len(out)), nil
}

// listingComplete reports whether a capped listing read every open role: the
// site reported a total and every role was read. A response without a total
// (0 with roles on the page) is never complete, because a complete listing
// closes every posting it does not contain.
func listingComplete(total, read int) bool {
	return total >= 0 && read >= total && (total > 0 || read == 0)
}

// --- Atlassian (atlassian.com/company/careers) ---

// atlassianBoardToken is the one Atlassian board: its careers page reads every
// open role from one public JSON document.
const atlassianBoardToken = "atlassian"

const atlassianListingsURL = "https://www.atlassian.com/endpoint/careers/listings"

// FetchAtlassian reads every open Atlassian role.
func FetchAtlassian(ctx context.Context, token string) ([]RawJob, bool, error) {
	if token != atlassianBoardToken {
		return nil, false, fmt.Errorf("atlassian board token must be %q", atlassianBoardToken)
	}
	var postings []struct {
		ID               int64    `json:"id"`
		Title            string   `json:"title"`
		Locations        []string `json:"locations"`
		Category         string   `json:"category"`
		Overview         string   `json:"overview"`
		Responsibilities string   `json:"responsibilities"`
		Qualifications   string   `json:"qualifications"`
		PortalJobPost    struct {
			UpdatedDate string `json:"updatedDate"`
		} `json:"portalJobPost"`
	}
	if _, err := getJSONStatus(ctx, atlassianListingsURL, &postings); err != nil {
		return nil, false, err
	}
	out := make([]RawJob, 0, len(postings))
	for _, p := range postings {
		if p.ID == 0 || strings.TrimSpace(p.Title) == "" {
			continue
		}
		remote := false
		for _, l := range p.Locations {
			remote = remote || strings.HasPrefix(strings.TrimSpace(l), "Remote")
		}
		location := ""
		if len(p.Locations) > 0 {
			location = atlassianLocation(p.Locations[0])
		}
		var posted time.Time
		if t, err := time.Parse("2006-01-02 03:04 PM", strings.TrimSpace(p.PortalJobPost.UpdatedDate)); err == nil {
			posted = t.UTC()
		}
		id := strconv.FormatInt(p.ID, 10)
		out = append(out, finishJob(RawJob{
			ExternalID:  id,
			Title:       p.Title,
			Location:    location,
			Department:  p.Category,
			Remote:      remote,
			ApplyURL:    "https://www.atlassian.com/company/careers/details/" + id,
			Description: htmlToText(p.Overview + p.Responsibilities + p.Qualifications),
			PostedAt:    posted,
		}))
	}
	return out, true, nil
}

// atlassianLocation reads "San Francisco - United States -   San Francisco,
// California 94104 United States" as "San Francisco, United States" and
// "Remote - UK - Remote" as "Remote, United Kingdom".
func atlassianLocation(raw string) string {
	parts := strings.Split(raw, " - ")
	place := strings.TrimSpace(parts[0])
	if len(parts) > 1 {
		if region := strings.TrimSpace(parts[1]); region != "" && region != place && region != "Remote" {
			place += ", " + region
		}
	}
	return expandLocationCountryCodes(place)
}

// getJSONStatus GETs a JSON document and reports the HTTP status, so a caller
// can tell "this API variant is not here" (403/404) from a failure.
func getJSONStatus(ctx context.Context, rawURL string, out any) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	res, err := httpClient.Do(req)
	if err != nil {
		return 0, requestError(req.URL, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
		return res.StatusCode, fmt.Errorf("HTTP %d from %s", res.StatusCode, redactedURL(req.URL))
	}
	return res.StatusCode, json.NewDecoder(io.LimitReader(res.Body, maxBodyBytes)).Decode(out)
}

// parseOracleHCMBoardURL reads "{pod}.fa.{region}.oraclecloud.com/hcmUI/
// CandidateExperience/en/sites/{site}/..." into an oraclehcm board.
func parseOracleHCMBoardURL(u *url.URL) (ATSBoardRef, bool) {
	hm := oracleHCMHostRe.FindStringSubmatch(u.Hostname())
	sm := oracleHCMSiteRe.FindStringSubmatch(u.Path)
	if len(hm) != 2 || len(sm) != 2 {
		return ATSBoardRef{}, false
	}
	token := strings.ToLower(hm[1]) + "/" + sm[1]
	if !ValidBoardToken("oraclehcm", token) {
		return ATSBoardRef{}, false
	}
	return ATSBoardRef{Provider: "oraclehcm", Token: token, NameHint: humanizeToken(strings.SplitN(hm[1], ".", 2)[0])}, true
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" {
			return v
		}
	}
	return ""
}
