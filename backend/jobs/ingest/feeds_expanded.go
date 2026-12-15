package ingest

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"log/slog"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

var (
	theMuseBaseURL    = "https://www.themuse.com/api/public/jobs"
	builtInBaseURL    = "https://builtin.com/api/jobs"
	golangCafeFeedURL = "https://golang.cafe/api/jobs"
	pythonJobsFeedURL = "https://www.python.org/jobs/feed/rss/"
	devITJobsFeedURL  = "https://devitjobs.com/api/jobsLight"
	ycJobsBaseURL     = "https://www.workatastartup.com/jobs"
	fourDayWeekURL    = "https://4dayweek.io/api/v2/jobs"
)

func FetchTheMuse(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	out := make([]CompanyJob, 0, limit)
	seen := make(map[int64]bool)
	categories := []string{"Software Engineering", "Data Science", "IT", "Product"}
	var pageErr error
	for page := 0; page < 25 && len(out) < limit; page++ {
		q := url.Values{}
		for _, c := range categories {
			q.Add("category", c)
		}
		q.Set("page", strconv.Itoa(page))
		var resp struct {
			PageCount int `json:"page_count"`
			Results   []struct {
				ID              int64  `json:"id"`
				Name            string `json:"name"`
				Contents        string `json:"contents"`
				PublicationDate string `json:"publication_date"`
				Refs            struct {
					LandingPage string `json:"landing_page"`
				} `json:"refs"`
				Company struct {
					Name string `json:"name"`
				} `json:"company"`
				Locations []struct {
					Name string `json:"name"`
				} `json:"locations"`
				Categories []struct {
					Name string `json:"name"`
				} `json:"categories"`
				Levels []struct {
					Name string `json:"name"`
				} `json:"levels"`
			} `json:"results"`
		}
		if err := fetchJSON(ctx, theMuseBaseURL+"?"+q.Encode(), &resp); err != nil {
			if len(out) == 0 {
				return nil, publicFeedError("themuse", err)
			}
			pageErr = fmt.Errorf("themuse: page %d: %w", page, err)
			break
		}
		if len(resp.Results) == 0 {
			break
		}
		added := 0
		for _, r := range resp.Results {
			if seen[r.ID] {
				continue
			}
			seen[r.ID] = true
			added++
			locs := make([]string, 0, len(r.Locations))
			for _, l := range r.Locations {
				if name := strings.TrimSpace(l.Name); name != "" {
					locs = append(locs, name)
				}
			}
			locStr := expandLocationCountryCodes(strings.Join(locs, "; "))
			var dept, seniority string
			if len(r.Categories) > 0 {
				dept = strings.TrimSpace(r.Categories[0].Name)
			}
			if len(r.Levels) > 0 {
				seniority = strings.TrimSpace(r.Levels[0].Name)
			}
			job := RawJob{
				ExternalID:  "themuse-" + strconv.FormatInt(r.ID, 10),
				Title:       html.UnescapeString(r.Name),
				Location:    locStr,
				Remote:      inferRemote(locStr),
				Department:  dept,
				Seniority:   seniority,
				ApplyURL:    strings.TrimSpace(r.Refs.LandingPage),
				Description: htmlToText(r.Contents),
				PostedAt:    parseFeedTime(r.PublicationDate),
			}
			out = append(out, feedJob(r.Company.Name, "", job))
		}
		if added == 0 || (resp.PageCount > 0 && page+1 >= resp.PageCount) {
			break
		}
	}
	return capNewest(out, limit), pageErr
}

// FetchBuiltIn pulls global tech roles from BuiltIn's public jobs endpoint.
func FetchBuiltIn(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	out := make([]CompanyJob, 0, limit)
	seen := make(map[string]bool)
	var pageErr error
	for page := 1; page <= 20 && len(out) < limit; page++ {
		q := url.Values{}
		q.Set("categories", "dev-engineering,data-analytics,product,cybersecurity")
		q.Set("page", strconv.Itoa(page))
		var resp struct {
			Jobs []struct {
				ID          json.Number `json:"id"`
				Title       string      `json:"title"`
				CompanyName string      `json:"company_name"`
				CompanyLogo string      `json:"company_logo"`
				Location    string      `json:"location"`
				Remote      bool        `json:"remote"`
				URL         string      `json:"url"`
				HowToApply  string      `json:"how_to_apply"`
				Description string      `json:"description"`
				PublishedAt string      `json:"published_at"`
				SalaryMin   float64     `json:"salary_min"`
				SalaryMax   float64     `json:"salary_max"`
			} `json:"jobs"`
		}
		if err := fetchJSON(ctx, builtInBaseURL+"?"+q.Encode(), &resp); err != nil {
			if len(out) == 0 {
				return nil, publicFeedError("builtin", err)
			}
			pageErr = fmt.Errorf("builtin: page %d: %w", page, err)
			break
		}
		if len(resp.Jobs) == 0 {
			break
		}
		added := 0
		for _, r := range resp.Jobs {
			id := strings.TrimSpace(r.ID.String())
			if id == "" {
				id = strings.TrimSpace(r.URL)
			}
			if id == "" || seen[id] {
				continue
			}
			seen[id] = true
			added++
			applyURL := strings.TrimSpace(r.HowToApply)
			if applyURL == "" {
				applyURL = strings.TrimSpace(r.URL)
			}
			job := RawJob{
				ExternalID:     "builtin-" + id,
				Title:          html.UnescapeString(r.Title),
				Location:       expandLocationCountryCodes(r.Location),
				Remote:         r.Remote || inferRemote(r.Location),
				ApplyURL:       applyURL,
				PostingURL:     strings.TrimSpace(r.URL),
				Description:    htmlToText(r.Description),
				PostedAt:       parseFeedTime(r.PublishedAt),
				SalaryMin:      int(math.Round(r.SalaryMin)),
				SalaryMax:      int(math.Round(r.SalaryMax)),
				SalaryCurrency: "USD",
				SalaryUnit:     "year",
			}
			out = append(out, feedJob(r.CompanyName, r.CompanyLogo, job))
		}
		if added == 0 {
			break
		}
	}
	return capNewest(out, limit), pageErr
}

// FetchGolangCafe pulls Go engineering roles from golang.cafe's public API.
func FetchGolangCafe(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	var resp struct {
		Jobs []struct {
			ID          string   `json:"id"`
			Title       string   `json:"title"`
			Company     string   `json:"company"`
			CompanyLogo string   `json:"company_logo"`
			Location    string   `json:"location"`
			Remote      bool     `json:"remote"`
			URL         string   `json:"url"`
			ApplyURL    string   `json:"apply_url"`
			Description string   `json:"description"`
			PostedAt    string   `json:"created_at"`
			Tags        []string `json:"tags"`
		} `json:"jobs"`
	}
	if err := fetchJSON(ctx, golangCafeFeedURL, &resp); err != nil {
		return nil, fmt.Errorf("golangcafe: %w", err)
	}
	out := make([]CompanyJob, 0, min(limit, len(resp.Jobs)))
	for _, r := range resp.Jobs {
		extID := strings.TrimSpace(r.ID)
		if extID == "" {
			extID = strings.TrimSpace(r.URL)
		}
		if extID == "" {
			continue
		}
		apply := strings.TrimSpace(r.ApplyURL)
		if apply == "" {
			apply = strings.TrimSpace(r.URL)
		}
		job := RawJob{
			ExternalID:  "golangcafe-" + extID,
			Title:       html.UnescapeString(r.Title),
			Location:    expandLocationCountryCodes(r.Location),
			Remote:      r.Remote || inferRemote(r.Location),
			ApplyURL:    apply,
			Description: htmlToText(r.Description),
			PostedAt:    parseFeedTime(r.PostedAt),
			Tags:        append([]string{"go", "golang"}, r.Tags...),
		}
		out = append(out, feedJob(r.Company, r.CompanyLogo, job))
	}
	return capNewest(out, limit), nil
}

// FetchDevITJobs pulls EU/UK/US/global software roles from DevITJobs public JSON API.
func FetchDevITJobs(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	var rows []struct {
		ID                 string   `json:"_id"`
		Name               string   `json:"name"`
		Company            string   `json:"company"`
		City               string   `json:"actualCity"`
		StateCategory      string   `json:"stateCategory"`
		Country            string   `json:"country"`
		Workplace          string   `json:"workplace"`
		RemoteType         string   `json:"remoteType"`
		JobType            string   `json:"jobType"`
		HasVisaSponsorship string   `json:"hasVisaSponsorship"`
		CompanySize        string   `json:"companySize"`
		CompanyType        string   `json:"companyType"`
		PerkKeys           []string `json:"perkKeys"`
		LogoImg            string   `json:"logoImg"`
		AnnualSalFrom      float64  `json:"annualSalaryFrom"`
		AnnualSalTo        float64  `json:"annualSalaryTo"`
		Currency           string   `json:"salaryCurrency"`
		JobURL             string   `json:"jobUrl"`
		RedirectJobURL     string   `json:"redirectJobUrl"`
		ActiveFrom         string   `json:"activeFrom"`
		Tech               []string `json:"technologies"`
		FilterTags         []string `json:"filterTags"`
		TechCategory       string   `json:"techCategory"`
		ExpLevel           string   `json:"expLevel"`
		IsPaused           bool     `json:"isPaused"`
		Latitude           *float64 `json:"latitude"`
		Longitude          *float64 `json:"longitude"`
	}
	if err := fetchJSON(ctx, devITJobsFeedURL, &rows); err != nil {
		return nil, fmt.Errorf("devitjobs: %w", err)
	}
	out := make([]CompanyJob, 0, min(limit, len(rows)))
	for _, r := range rows {
		if r.IsPaused {
			continue
		}
		extID := strings.TrimSpace(r.ID)
		if extID == "" {
			extID = strings.TrimSpace(r.JobURL)
		}
		if extID == "" || strings.TrimSpace(r.Name) == "" {
			continue
		}
		applyURL := strings.TrimSpace(r.RedirectJobURL)
		if applyURL == "" || !strings.HasPrefix(applyURL, "http") {
			applyURL = strings.TrimSpace(r.JobURL)
			if applyURL != "" && !strings.HasPrefix(applyURL, "http") {
				applyURL = "https://devitjobs.com/jobs/" + strings.TrimPrefix(applyURL, "/")
			}
		}
		var locParts []string
		seenLoc := map[string]bool{}
		for _, part := range []string{r.City, r.StateCategory, r.Country} {
			p := strings.TrimSpace(part)
			if p == "" {
				continue
			}
			lp := strings.ToLower(p)
			if seenLoc[lp] {
				continue
			}
			seenLoc[lp] = true
			locParts = append(locParts, p)
		}
		loc := expandLocationCountryCodes(strings.Join(locParts, ", "))
		salCur := strings.ToUpper(strings.TrimSpace(r.Currency))
		if salCur == "" && (r.AnnualSalFrom > 0 || r.AnnualSalTo > 0) {
			salCur = "USD"
		}
		var spons *bool
		switch strings.ToLower(strings.TrimSpace(r.HasVisaSponsorship)) {
		case "yes", "true":
			v := true
			spons = &v
		case "no", "false":
			v := false
			spons = &v
		}
		isRemote := strings.EqualFold(strings.TrimSpace(r.Workplace), "remote") ||
			strings.Contains(strings.ToLower(r.RemoteType), "remote") ||
			inferRemote(loc)
		var tags []string
		tags = append(tags, r.Tech...)
		tags = append(tags, r.FilterTags...)
		var descParts []string
		if len(r.Tech) > 0 {
			descParts = append(descParts, "Tech stack: "+strings.Join(r.Tech, ", "))
		}
		if r.CompanyType != "" || r.CompanySize != "" {
			descParts = append(descParts, "Company profile: "+strings.Join(nonEmptyStrings(r.CompanyType, r.CompanySize), " · "))
		}
		if len(r.PerkKeys) > 0 {
			descParts = append(descParts, "Perks & benefits: "+strings.Join(r.PerkKeys, ", "))
		}
		if spons != nil {
			if *spons {
				descParts = append(descParts, "Visa sponsorship available.")
			} else {
				descParts = append(descParts, "Visa sponsorship is not offered for this role.")
			}
		}
		var lat, lng *float64
		if r.Latitude != nil && r.Longitude != nil &&
			!math.IsNaN(*r.Latitude) && !math.IsNaN(*r.Longitude) &&
			(*r.Latitude != 0 || *r.Longitude != 0) &&
			*r.Latitude >= -90 && *r.Latitude <= 90 &&
			*r.Longitude >= -180 && *r.Longitude <= 180 {
			lat, lng = r.Latitude, r.Longitude
		}
		logo := strings.TrimSpace(r.LogoImg)
		if logo != "" && !strings.HasPrefix(logo, "http") {
			logo = "https://devitjobs.com/" + strings.TrimPrefix(logo, "/")
		}
		job := RawJob{
			ExternalID:     "devitjobs-" + extID,
			Title:          html.UnescapeString(r.Name),
			Location:       loc,
			Remote:         isRemote,
			Department:     strings.TrimSpace(r.TechCategory),
			WorkMode:       strings.TrimSpace(r.Workplace),
			EmploymentType: strings.TrimSpace(r.JobType),
			Seniority:      strings.TrimSpace(r.ExpLevel),
			Sponsorship:    spons,
			Benefits:       nonEmptyStrings(r.PerkKeys...),
			CompanySize:    strings.TrimSpace(r.CompanySize),
			Latitude:       lat,
			Longitude:      lng,
			ApplyURL:       applyURL,
			Description:    strings.Join(descParts, "\n\n"),
			PostedAt:       parseFeedTime(r.ActiveFrom),
			SalaryMin:      int(math.Round(r.AnnualSalFrom)),
			SalaryMax:      int(math.Round(r.AnnualSalTo)),
			SalaryCurrency: salCur,
			SalaryUnit:     "year",
			Tags:           tags,
		}
		out = append(out, feedJob(r.Company, logo, job))
	}
	return capNewest(out, limit), nil
}

// FetchYCJobs extracts public JSON-LD / HTML startup roles from YC Work at a Startup.
func FetchYCJobs(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	page, err := readCareerPage(ctx, ycJobsBaseURL, "", "")
	if err != nil {
		return nil, fmt.Errorf("yc_jobs: %w", err)
	}
	if jobs, found, err := parseYCPage(page.body); found {
		return capNewest(jobs, limit), err
	}
	listing, err := page.discover(ctx)
	if err != nil {
		return nil, fmt.Errorf("yc_jobs: %w", err)
	}
	rawJobs := listing.Jobs
	out := make([]CompanyJob, 0, min(limit, len(rawJobs)))
	for _, rj := range rawJobs {
		company := "Y Combinator Startup"
		if rj.Department != "" {
			company = rj.Department
		}
		rj.ExternalID = "yc-" + rj.ExternalID
		rj.Tags = append(rj.Tags, "yc", "startup")
		out = append(out, feedJob(company, "", rj))
	}
	return capNewest(out, limit), nil
}

func FetchFourDayWeek(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	pageSize := min(limit, 100)
	params := url.Values{
		"limit": {strconv.Itoa(pageSize)}, "category": {"engineering"},
		"work_arrangement": {"remote"}, "schedule": {"4_day_week"},
	}
	seen := make(map[string]bool)
	out := make([]CompanyJob, 0, pageSize)
	for page := 1; page <= 20 && len(out) < limit; page++ {
		params.Set("page", strconv.Itoa(page))
		var result struct {
			HasMore bool `json:"has_more"`
			Data    []struct {
				ID, Title, URL, Category, Description string
				PostedAt                              string `json:"posted_at"`
				Company                               struct {
					Name string
					Logo string `json:"logo_url"`
				}
				Locations []struct{ Country string }
			}
		}
		if err := fetchJSON(ctx, fourDayWeekURL+"?"+params.Encode(), &result); err != nil {
			return capNewest(out, limit), publicFeedError("fourdayweek", err)
		}
		if result.Data == nil {
			return capNewest(out, limit), fmt.Errorf("fourdayweek: jobs response missing data on page %d", page)
		}
		start := len(out)
		for _, item := range result.Data {
			id := strings.TrimSpace(item.ID)
			title := strings.TrimSpace(html.UnescapeString(item.Title))
			link, err := url.Parse(strings.TrimSpace(item.URL))
			if err != nil || link.Scheme != "https" || link.Host != "4dayweek.io" || link.User != nil || !strings.HasPrefix(link.Path, "/job/") {
				continue
			}
			if id == "" || seen[id] || title == "" || strings.TrimSpace(item.Company.Name) == "" {
				continue
			}
			seen[id] = true
			countries := make([]string, 0, len(item.Locations))
			for _, place := range item.Locations {
				if country := strings.TrimSpace(place.Country); country != "" && !slices.Contains(countries, country) {
					countries = append(countries, country)
				}
			}
			location := "Remote"
			if len(countries) > 0 {
				location = "Remote (" + strings.Join(countries, ", ") + ")"
			}
			out = append(out, feedJob(item.Company.Name, item.Company.Logo, RawJob{
				ExternalID: "4dw-" + id, Title: title, Location: location, Remote: true,
				ApplyURL: link.String(), Description: htmlToText(item.Description),
				Department: strings.TrimSpace(item.Category), PostedAt: parseFeedTime(item.PostedAt),
				Tags: nonEmptyStrings("4dayweek", item.Category),
			}))
		}
		if !result.HasMore || start == len(out) {
			break
		}
	}
	return capNewest(out, limit), nil
}

// recordSourceHealthLog inserts an execution entry into jobtrace_source_health_log.
func recordSourceHealthLog(ctx context.Context, db *database.DB, source, _ string, fetched, kept, skipped, deduped int, errMsg string, started time.Time) {
	if db == nil {
		return
	}
	durationMs := int32(time.Since(started).Milliseconds())
	if durationMs < 0 {
		durationMs = 0
	}
	_ = db.Q.InsertSourceHealthLog(ctx, postgres.InsertSourceHealthLogParams{
		Source:               source,
		FetchedCount:         int32(fetched),
		KeptCount:            int32(kept),
		SkippedCount:         int32(skipped),
		MergedDuplicateCount: int32(deduped),
		DurationMs:           durationMs,
		ErrorMessage:         scrubSecrets(errMsg),
	})
}

// notifyCompanyWatches emits notifications for users watching companyID's
// employer when genuinely new roles land after ingest commit. A watch on any
// board of the employer (migration 444: a directory card's boards) hears about
// roles on this one. Each watch offers up to three roles, newest first, that
// pass its own role, remote and keyword filters; a member then gets each role
// once and at most three per batch, however many of the employer's boards they
// watch. One statement covers every watch.
func notifyCompanyWatches(ctx context.Context, db *database.DB, companyID pgtype.UUID, newJobIDs []pgtype.UUID) {
	if db == nil || db.Pool() == nil || !companyID.Valid || len(newJobIDs) == 0 {
		return
	}
	if _, err := db.Pool().Exec(ctx, `
with offered as (
  select w.id as watch_id, w.profile_id, w.created_at as watched_at,
         j.id as job_id, j.title, j.location, j.posted_at, j.first_seen_at,
         c.name as company_name
  from linear_job.jobtrace_company_watches w
  join linear_job.jobtrace_companies c on c.id = w.company_id
  cross join lateral (
    select j.id, j.title, j.location, j.posted_at, j.first_seen_at
    from linear_job.jobtrace_jobs j
    where j.id = any($2::uuid[])
      and j.company_id = $1
      and j.is_canonical and not j.hidden and j.status = 'active'
      and (coalesce(array_length(w.role_categories, 1), 0) = 0 or j.role_category = any(w.role_categories))
      and (not w.remote_only or j.remote)
      and (w.keyword = '' or strpos(lower(j.title), lower(w.keyword)) > 0)
    order by j.posted_at desc nulls last, j.first_seen_at desc, j.id
    limit 3
  ) j
  -- The employer's boards are worked out once, not per watch.
  where w.company_id = any((select linear_job.jobtrace_employer_board_ids(array[$1::uuid]))::uuid[])
    and w.active
),
per_member as (
  select o.*,
    row_number() over (
      partition by o.profile_id
      order by o.posted_at desc nulls last, o.first_seen_at desc, o.job_id) as rank
  from (
    select distinct on (profile_id, job_id) *
    from offered
    order by profile_id, job_id, watched_at, watch_id
  ) o
),
picked as (
  select * from per_member where rank <= 3
),
notified as (
  insert into linear_job.jobtrace_notifications (profile_id, job_id, kind, title, body)
  select profile_id, job_id, 'company_watch',
         left('New role at ' || company_name || ': ' || title, 200),
         left(coalesce(location, ''), 200)
  from picked
)
update linear_job.jobtrace_company_watches
set last_notified_at = now()
where id in (select watch_id from picked)`, companyID, newJobIDs); err != nil {
		slog.Warn("jobs: company watch notifications failed", "company", companyID.String(), "error", err)
	}
}
