package ingest

import (
	"context"
	"fmt"
	"html"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/LinearBits/linear-bits/shared/safe"
)

// capNewest orders feed postings newest first (undated last) and keeps limit.
func capNewest(jobs []CompanyJob, limit int) []CompanyJob {
	sort.SliceStable(jobs, func(i, k int) bool {
		a, b := jobs[i].Job.PostedAt, jobs[k].Job.PostedAt
		if a.IsZero() != b.IsZero() {
			return !a.IsZero()
		}
		return a.After(b)
	})
	if len(jobs) > limit {
		jobs = jobs[:limit]
	}
	return jobs
}

// feedJob finishes a feed posting: trims it and fingerprints it.
func feedJob(company, logo string, job RawJob) CompanyJob {
	return CompanyJob{
		CompanyName:    strings.TrimSpace(html.UnescapeString(company)),
		CompanyLogoURL: strings.TrimSpace(logo),
		Job:            finishJob(job),
	}
}

// --- Remotive ---

// remotiveFeedURL is Remotive's public API. Its terms ask for at most a few
// calls a day and a link back on every posting (the apply URL is Remotive's
// own page), so the seed paces it to one poll every six hours.
var remotiveFeedURL = "https://remotive.com/api/remote-jobs"

func FetchRemotive(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	var resp struct {
		Jobs []struct {
			ID                        int64    `json:"id"`
			URL                       string   `json:"url"`
			Title                     string   `json:"title"`
			CompanyName               string   `json:"company_name"`
			CompanyLogo               string   `json:"company_logo"`
			Category                  string   `json:"category"`
			Tags                      []string `json:"tags"`
			JobType                   string   `json:"job_type"`
			Salary                    string   `json:"salary"`
			PublicationDate           string   `json:"publication_date"`
			CandidateRequiredLocation string   `json:"candidate_required_location"`
			Description               string   `json:"description"`
		} `json:"jobs"`
	}
	if err := fetchJSONLimit(ctx, remotiveFeedURL, &resp, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]CompanyJob, 0, len(resp.Jobs))
	for _, j := range resp.Jobs {
		job := RawJob{
			ExternalID:     strconv.FormatInt(j.ID, 10),
			Title:          j.Title,
			Location:       j.CandidateRequiredLocation,
			Remote:         true,
			Department:     j.Category,
			EmploymentType: strings.TrimSpace(j.JobType),
			ApplyURL:       j.URL,
			Description:    htmlToText(j.Description),
			PostedAt:       parseFeedTime(j.PublicationDate),
			Tags:           append([]string(nil), j.Tags...),
		}
		if comp, ok := ParseCompRange(j.Salary, "posting"); ok {
			job.SalaryMin = comp.Min
			job.SalaryMax = comp.Max
			job.SalaryCurrency = comp.Currency
			job.SalaryUnit = comp.Unit
		}
		out = append(out, feedJob(j.CompanyName, j.CompanyLogo, job))
	}
	return capNewest(out, limit), nil
}

// --- Working Nomads ---

var workingNomadsIDRe = regexp.MustCompile(`/job/go/(\d+)`)

func FetchWorkingNomads(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	var resp []struct {
		URL          string `json:"url"`
		Title        string `json:"title"`
		Description  string `json:"description"`
		CompanyName  string `json:"company_name"`
		CategoryName string `json:"category_name"`
		Tags         string `json:"tags"`
		Location     string `json:"location"`
		PubDate      string `json:"pub_date"`
	}
	if err := fetchJSONLimit(ctx, "https://www.workingnomads.com/api/exposed_jobs/", &resp, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]CompanyJob, 0, len(resp))
	for _, j := range resp {
		id := j.URL
		if m := workingNomadsIDRe.FindStringSubmatch(j.URL); len(m) == 2 {
			id = m[1]
		}
		var tags []string
		for _, tag := range strings.Split(j.Tags, ",") {
			if tag = strings.TrimSpace(tag); tag != "" {
				tags = append(tags, tag)
			}
		}
		job := RawJob{
			ExternalID:  id,
			Title:       j.Title,
			Location:    j.Location,
			Remote:      true,
			Department:  j.CategoryName,
			ApplyURL:    j.URL,
			Description: htmlToText(j.Description),
			PostedAt:    parseFeedTime(j.PubDate),
			Tags:        tags,
		}
		out = append(out, feedJob(j.CompanyName, "", job))
	}
	return capNewest(out, limit), nil
}

// --- Hacker News: Who is hiring? ---

var (
	hnAlgoliaBase      = "https://hn.algolia.com/api/v1"
	hnWhoIsHiringTitle = regexp.MustCompile(`(?i)^ask hn: who is hiring\?`)
	hnLocationHintRe   = regexp.MustCompile(`(?i)\b(?:remote|onsite|on-site|hybrid|anywhere|worldwide|usa?|united states|europe|uk|canada|germany|london|berlin|new york|nyc|san francisco|sf|bay area|seattle|boston|austin|toronto|amsterdam|paris|[a-z .'-]+,\s*[A-Z]{2})\b`)
	// hnCityCountryRe is a "City, Country" segment ("Utrecht, The Netherlands").
	hnCityCountryRe = regexp.MustCompile(`^\p{Lu}[\p{L} .'-]+,\s*\p{Lu}[\p{L} .'-]+(?:,\s*\p{Lu}[\p{L} .'-]+)?$`)
	hnURLRe         = regexp.MustCompile(`https?://[^\s"'<>)]+`)
	hnRemoteRe      = regexp.MustCompile(`(?i)\bremote\b`)
	hnNotRemoteRe   = regexp.MustCompile(`(?i)\b(?:no remote|not remote|remote:? no)\b`)
)

// hnPosting reads the "Company | Role | Location | …" first line of a
// who-is-hiring post. ok=false when the line has no role a reader could name.
func hnPosting(text string) (company, title, location string, remote bool, ok bool) {
	firstLine, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	segments := strings.Split(firstLine, "|")
	if len(segments) < 2 {
		return "", "", "", false, false
	}
	for i := range segments {
		segments[i] = strings.TrimSpace(segments[i])
	}
	company = segments[0]
	if company == "" || len(company) > 120 {
		return "", "", "", false, false
	}
	titleIndex := -1
	for i := 1; i < len(segments); i++ {
		if roles.IsIT(segments[i], "") {
			titleIndex = i
			break
		}
	}
	if titleIndex < 0 {
		// Not a tech role by its title; keep the second segment so the tech
		// filter, not this parser, decides (and counts it as skipped).
		titleIndex = 1
	}
	title, ok = hnCleanTitle(segments[titleIndex])
	if !ok {
		return "", "", "", false, false
	}
	var locations []string
	for i := 1; i < len(segments); i++ {
		if i == titleIndex || len(segments[i]) > 80 {
			continue
		}
		if hnLocationHintRe.MatchString(segments[i]) || hnCityCountryRe.MatchString(segments[i]) {
			locations = append(locations, segments[i])
		}
	}
	location = strings.Join(locations, "; ")
	remote = hnRemoteRe.MatchString(firstLine) && !hnNotRemoteRe.MatchString(firstLine)
	return company, title, location, remote, true
}

var (
	hnEmailRe       = regexp.MustCompile(`\S+@\S+\.\S+`)
	hnLeadingModeRe = regexp.MustCompile(`(?i)^(?:remote|onsite|on-site|hybrid|in-office)\b[\s:,-]*`)
	// A sentence ends after a lowercase word, so "Sr. Engineer" stays whole.
	hnSentenceEndRe = regexp.MustCompile(`(\p{Ll}{3,})[.!?]\s+`)
)

// hnCleanTitle turns a header segment into a role a reader can scan: links,
// email addresses and "ping me" asides go, a leading work-mode word moves out
// (the location carries it), and only the first sentence stays. A segment
// that is still prose ("https://zed.dev/ Zed is a company for developers…")
// is not a title, so ok=false drops the post instead of listing a paragraph.
func hnCleanTitle(segment string) (string, bool) {
	text := strings.TrimSpace(segment)
	if strings.HasPrefix(strings.ToLower(text), "http") {
		return "", false
	}
	text = hnURLRe.ReplaceAllString(text, " ")
	if loc := hnEmailRe.FindStringIndex(text); loc != nil {
		text = text[:loc[0]]
	}
	if loc := hnSentenceEndRe.FindStringSubmatchIndex(text); loc != nil {
		text = text[:loc[3]]
	}
	text = hnLeadingModeRe.ReplaceAllString(text, "")
	text = strings.Trim(strings.Join(strings.Fields(text), " "), " .,;:-@")
	if text == "" || len(text) > 100 || len(strings.Fields(text)) > 14 {
		return "", false
	}
	return text, true
}

// hnApplyURL prefers a public ATS board link in the post (where the reader
// applies, and a board discovery can register), else the post itself.
func hnApplyURL(text, itemURL string) string {
	for _, link := range hnURLRe.FindAllString(text, -1) {
		link = strings.TrimRight(link, ".,;")
		if _, ok := ParseATSBoardURL(link); ok {
			return link
		}
	}
	return itemURL
}

// FetchHNWhoIsHiring reads the top-level posts of the newest monthly "Ask HN:
// Who is hiring?" thread through the Algolia HN API.
func FetchHNWhoIsHiring(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	var search struct {
		Hits []struct {
			Title    string `json:"title"`
			ObjectID string `json:"objectID"`
		} `json:"hits"`
	}
	if err := fetchJSON(ctx, hnAlgoliaBase+"/search_by_date?tags=story,author_whoishiring&hitsPerPage=10", &search); err != nil {
		return nil, err
	}
	threadID := ""
	for _, hit := range search.Hits {
		if hnWhoIsHiringTitle.MatchString(hit.Title) {
			threadID = hit.ObjectID
			break
		}
	}
	if threadID == "" {
		return nil, fmt.Errorf("no who-is-hiring thread in the newest whoishiring stories")
	}
	var thread struct {
		Children []struct {
			ID        int64  `json:"id"`
			Text      string `json:"text"`
			CreatedAt string `json:"created_at"`
		} `json:"children"`
	}
	if err := fetchJSONLimit(ctx, hnAlgoliaBase+"/items/"+url.PathEscape(threadID), &thread, maxContentBodyBytes); err != nil {
		return nil, err
	}
	out := make([]CompanyJob, 0, len(thread.Children))
	for _, post := range thread.Children {
		if strings.TrimSpace(post.Text) == "" {
			continue
		}
		plain := htmlToText(post.Text)
		company, title, location, remote, ok := hnPosting(plain)
		if !ok {
			continue
		}
		itemURL := fmt.Sprintf("https://news.ycombinator.com/item?id=%d", post.ID)
		job := RawJob{
			ExternalID:  fmt.Sprintf("hn-%d", post.ID),
			Title:       title,
			Location:    location,
			Remote:      remote,
			ApplyURL:    hnApplyURL(post.Text+" "+plain, itemURL),
			Description: plain,
			PostedAt:    parseFeedTime(post.CreatedAt),
		}
		out = append(out, feedJob(company, "", job))
	}
	return capNewest(out, limit), nil
}

// --- Hacker News jobs (YC companies) ---

var (
	hnFirebaseBase = "https://hacker-news.firebaseio.com/v0"
	hnJobTitleRe   = regexp.MustCompile(`(?i)^(.+?)\s+\((?:YC\s+)?[A-Z]\d{2}\)\s+(?:is\s+)?hiring\b\s*(.*)$`)
	hnHiringRe     = regexp.MustCompile(`(?i)^(.+?)\s+(?:is\s+)?hiring\b\s*(.*)$`)
	hnJobPlaceRe   = regexp.MustCompile(`\s+in\s+((?:[A-Z][\w.'-]*)(?:[ ,]+[A-Z][\w.'-]*)*)\s*$`)
	hnArticleRe    = regexp.MustCompile(`(?i)^(?:an?|the|our)\s+`)
)

// hnJobTitle reads "Acme (YC S21) Is Hiring a Senior Engineer in NYC".
func hnJobTitle(raw string) (company, title, location string, ok bool) {
	raw = strings.TrimSpace(raw)
	m := hnJobTitleRe.FindStringSubmatch(raw)
	if len(m) != 3 {
		m = hnHiringRe.FindStringSubmatch(raw)
	}
	if len(m) != 3 || strings.TrimSpace(m[1]) == "" {
		return "", "", "", false
	}
	company = strings.TrimSpace(m[1])
	title = strings.TrimSpace(m[2])
	if place := hnJobPlaceRe.FindStringSubmatch(title); len(place) == 2 {
		location = place[1]
		title = strings.TrimSpace(strings.TrimSuffix(title, place[0]))
	}
	title = hnArticleRe.ReplaceAllString(title, "")
	if title == "" {
		title = "Open roles"
	}
	return company, title, location, true
}

func FetchHNJobs(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	var ids []int64
	if err := fetchJSON(ctx, hnFirebaseBase+"/jobstories.json", &ids); err != nil {
		return nil, err
	}
	// Scan up to 2x limit (capped at 400) so non-matching posts can be skipped
	// without starving requested capacity, fetched concurrently with a cap of 10.
	scanCap := min(len(ids), max(limit*2, 100))
	if scanCap > 400 {
		scanCap = 400
	}
	ids = ids[:scanCap]
	type hnItem struct {
		ID    int64  `json:"id"`
		Title string `json:"title"`
		URL   string `json:"url"`
		Text  string `json:"text"`
		Time  int64  `json:"time"`
		Type  string `json:"type"`
	}
	items := make([]*hnItem, len(ids))
	sem := make(chan struct{}, 10)
	var wg sync.WaitGroup
	for idx, id := range ids {
		idx, id := idx, id
		safe.GoWG(ctx, &wg, "ingest.fetch_hn_item", func(ctx context.Context) {
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				return
			}
			var item hnItem
			if err := fetchJSON(ctx, fmt.Sprintf("%s/item/%d.json", hnFirebaseBase, id), &item); err != nil {
				return
			}
			items[idx] = &item
		})
	}
	wg.Wait()

	out := make([]CompanyJob, 0, min(limit, len(ids)))
	for _, item := range items {
		if item == nil {
			continue
		}
		company, title, location, ok := hnJobTitle(item.Title)
		if !ok {
			continue
		}
		applyURL := strings.TrimSpace(item.URL)
		if applyURL == "" {
			applyURL = fmt.Sprintf("https://news.ycombinator.com/item?id=%d", item.ID)
		}
		job := RawJob{
			ExternalID:  fmt.Sprintf("hnjob-%d", item.ID),
			Title:       title,
			Location:    location,
			Remote:      hnRemoteRe.MatchString(item.Title),
			ApplyURL:    applyURL,
			Description: htmlToText(item.Text),
			PostedAt:    unixFeedTime(item.Time),
		}
		out = append(out, feedJob(company, "", job))
	}
	return capNewest(out, limit), nil
}

// --- Simplify (community new-grad and internship lists) ---

var simplifyListingURL = func(repo string) string {
	return "https://raw.githubusercontent.com/SimplifyJobs/" + repo + "/dev/.github/scripts/listings.json"
}

// simplifyInternshipRepos names this season's internship list first: from
// August on, recruiting is for next summer.
func simplifyInternshipRepos(now time.Time) []string {
	year := now.Year()
	if now.Month() >= time.August {
		year++
	}
	return []string{fmt.Sprintf("Summer%d-Internships", year), fmt.Sprintf("Summer%d-Internships", year-1)}
}

// The list itself states the level: every New-Grad-Positions row is an
// entry-level role and every internship row is an internship. A title that
// names another level still wins (see DeriveSeniority).
func FetchSimplifyNewGrad(ctx context.Context, limit int) ([]CompanyJob, error) {
	return fetchSimplify(ctx, []string{"New-Grad-Positions"}, limit, "entry", "")
}

func FetchSimplifyInternships(ctx context.Context, limit int) ([]CompanyJob, error) {
	return fetchSimplify(ctx, simplifyInternshipRepos(time.Now()), limit, "intern", employmentInternship)
}

func parseSimplifySponsorship(s string) *bool {
	lower := strings.ToLower(strings.TrimSpace(s))
	if lower == "" || lower == "unknown" {
		return nil
	}
	if strings.Contains(lower, "does not offer") || strings.Contains(lower, "no sponsorship") || lower == "no" || lower == "false" {
		v := false
		return &v
	}
	if strings.Contains(lower, "offers") || strings.Contains(lower, "sponsorship") || strings.Contains(lower, "h1b") || lower == "yes" || lower == "true" {
		v := true
		return &v
	}
	return nil
}

func fetchSimplify(ctx context.Context, repos []string, limit int, seniority, employmentType string) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	type listing struct {
		ID          string   `json:"id"`
		CompanyName string   `json:"company_name"`
		Title       string   `json:"title"`
		Category    string   `json:"category"`
		Locations   []string `json:"locations"`
		URL         string   `json:"url"`
		Active      bool     `json:"active"`
		IsVisible   bool     `json:"is_visible"`
		DatePosted  int64    `json:"date_posted"`
		Sponsorship string   `json:"sponsorship"`
	}
	var (
		listings []listing
		lastErr  error
	)
	for _, repo := range repos {
		listings = nil
		if lastErr = fetchJSONLimit(ctx, simplifyListingURL(repo), &listings, 96<<20); lastErr == nil {
			break
		}
	}
	if lastErr != nil {
		return nil, lastErr
	}
	out := make([]CompanyJob, 0, limit)
	for _, l := range listings {
		if !l.Active || !l.IsVisible || strings.TrimSpace(l.URL) == "" {
			continue
		}
		location := strings.Join(l.Locations, "; ")
		job := RawJob{
			ExternalID:     l.ID,
			Title:          l.Title,
			Location:       location,
			Remote:         hnRemoteRe.MatchString(location),
			Department:     l.Category,
			ApplyURL:       l.URL,
			PostedAt:       unixFeedTime(l.DatePosted),
			Tags:           nonEmptyStrings(l.Category),
			Seniority:      seniority,
			EmploymentType: employmentType,
			Sponsorship:    parseSimplifySponsorship(l.Sponsorship),
		}
		out = append(out, feedJob(l.CompanyName, "", job))
	}
	return capNewest(out, limit), nil
}
