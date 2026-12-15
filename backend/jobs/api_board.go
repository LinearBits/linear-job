package jobs

import (
	"context"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/telemetry"
)

func (h *Handler) handleListJobs(w http.ResponseWriter, r *http.Request) {
	started := time.Now()
	// Public catalog browse (landing + guest board). Résumé-scoped match
	// decoration still goes through requireOwnedResume below. Company logos
	// stay on separate public routes; API rate limits cover anonymous paging.
	q := r.URL.Query()
	if name, ok := oversizedBoardText(q); !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid "+name)
		return
	}

	limit := defaultLimit
	if v := q.Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = min(n, maxLimit)
		}
	}
	offset := 0
	pastPaging := false
	if v := q.Get("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			// Clamp before the int32 conversion: a huge offset wrapped negative
			// (500 from Postgres) and deep offsets sort the whole catalog. A page
			// past the cap comes back empty (with the total), never as a repeat
			// of the last reachable page passed off as page 900.
			offset = min(n, maxListOffset)
			pastPaging = n > maxListOffset
		}
	}

	status := q.Get("status") // 'active' | 'gone' | '' = all
	if status != "active" && status != "gone" {
		status = ""
	}
	remote := q.Get("remote") // 'true' | 'false' | '' = all
	if remote != "true" && remote != "false" {
		remote = ""
	}
	ghostRisk := q.Get("ghostRisk")
	if ghostRisk != "fresh" && ghostRisk != "aging" && ghostRisk != "stale" {
		ghostRisk = ""
	}
	sort := q.Get("sort")
	if sort != "ghost" && sort != "company" && sort != "posted" && sort != "match" &&
		sort != "distance" && sort != "relevance" && sort != "salary" {
		sort = "fresh"
	}
	changedWithinDays := int32(0)
	if raw := q.Get("changedWithinDays"); raw != "" {
		if days, err := strconv.Atoi(raw); err == nil && (days == 1 || days == 3 || days == 7 || days == 30) {
			changedWithinDays = int32(days)
		} else {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid changedWithinDays")
			return
		}
	}
	postedWithinDays := int32(0)
	if raw := q.Get("postedWithinDays"); raw != "" {
		if days, err := strconv.Atoi(raw); err == nil &&
			(days == 1 || days == 3 || days == 7 || days == 14 || days == 30) {
			postedWithinDays = int32(days)
		} else {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid postedWithinDays")
			return
		}
	}
	postedWithinHours := int32(0)
	if raw := q.Get("postedWithinHours"); raw != "" {
		if hours, err := strconv.Atoi(raw); err == nil &&
			(hours == 1 || hours == 2 || hours == 4 || hours == 12 || hours == 24) {
			postedWithinHours = int32(hours)
		} else {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid postedWithinHours")
			return
		}
	}
	workMode := strings.TrimSpace(q.Get("workMode"))
	if workMode != "" && workMode != "remote" && workMode != "hybrid" && workMode != "on_site" {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid workMode")
		return
	}
	employmentType, contractTypes, payUnit, payPeriod, typePayErr := parseBoardTypePayParams(q)
	if typePayErr != "" {
		httputil.WriteErr(w, http.StatusBadRequest, typePayErr)
		return
	}
	applicationChannel := strings.TrimSpace(q.Get("applicationChannel"))
	switch applicationChannel {
	case "", "internal", "email", "external":
	default:
		httputil.WriteErr(w, http.StatusBadRequest, "invalid applicationChannel")
		return
	}
	sponsorship := strings.TrimSpace(q.Get("sponsorship"))
	if sponsorship != "" && sponsorship != "true" && sponsorship != "false" {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid sponsorship")
		return
	}
	salaryMin, okSalaryMin := parseNonnegativeInt32(q.Get("salaryMin"))
	salaryMax, okSalaryMax := parseNonnegativeInt32(q.Get("salaryMax"))
	if !okSalaryMin || !okSalaryMax || salaryMin > 0 && salaryMax > 0 && salaryMin > salaryMax {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid compensation range")
		return
	}
	salaryMin, salaryMax = applyHourlyBounds(salaryMin, salaryMax, payPeriod)

	// A résumé decorates the board with its stored scores and is what matchFloor
	// filters on, so it is owner-checked before it reaches the query.
	resumeID := strings.TrimSpace(q.Get("resumeId"))
	if resumeID != "" && !h.requireOwnedResume(w, r, resumeID) {
		return
	}
	matchFloor := int32(0)
	if v := q.Get("matchFloor"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 || n > 100 {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid matchFloor")
			return
		}
		// Rejected rather than ignored: with no résumé nothing is scored, so a
		// floor would silently empty the board instead of filtering it.
		if n > 0 && resumeID == "" {
			httputil.WriteErr(w, http.StatusBadRequest, "matchFloor requires resumeId")
			return
		}
		matchFloor = int32(n)
	}

	// Comma-separated canonical lexicon tokens; normalized here because the
	// column stores canonical forms ("golang" is stored as "go").
	var skills []string
	for _, s := range strings.Split(q.Get("skills"), ",") {
		if tok := normalizeSkillToken(s); tok != "" {
			skills = append(skills, tok)
		}
	}
	// Values that contain commas ("€1,000 referral bonus", "Toast, Inc.")
	// arrive one per singular param, so the comma list never splits them.
	benefits := appendNormalizedValues(splitNormalizedList(q.Get("benefits"), false), q["benefit"])
	excludedCompanies := appendNormalizedValues(splitNormalizedList(q.Get("excludeCompanies"), false), q["excludeCompany"])
	var excludedSkills []string
	for _, skill := range strings.Split(q.Get("excludeSkills"), ",") {
		if token := normalizeSkillToken(skill); token != "" {
			excludedSkills = append(excludedSkills, token)
		}
	}

	lat, lng, radiusKm, okNearby := parseNearbyQuery(q)
	if !okNearby {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid lat/lng/radiusKm")
		return
	}
	if sort == "distance" && radiusKm <= 0 {
		httputil.WriteErr(w, http.StatusBadRequest, "sort=distance requires lat, lng, and radiusKm")
		return
	}

	roleFilter, badRole, okRoles := parseRoleCategories(q.Get("role"))
	if !okRoles {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid role: "+badRole)
		return
	}

	country := normalizeGlobalCountry(q.Get("country"))

	var includeRemote *bool
	if rawIR := strings.TrimSpace(q.Get("includeRemote")); rawIR != "" {
		switch strings.ToLower(rawIR) {
		case "true", "1":
			v := true
			includeRemote = &v
		case "false", "0":
			v := false
			includeRemote = &v
		default:
			httputil.WriteErr(w, http.StatusBadRequest, "invalid includeRemote")
			return
		}
	}

	f := JobFilter{
		Q:                  strings.TrimSpace(q.Get("q")),
		Country:            country,
		Company:            strings.TrimSpace(q.Get("company")),
		Remote:             remote,
		Status:             status,
		Source:             strings.TrimSpace(q.Get("source")),
		Location:           strings.TrimSpace(q.Get("location")),
		Department:         strings.TrimSpace(q.Get("department")),
		WorkMode:           workMode,
		EmploymentType:     employmentType,
		ContractTypes:      contractTypes,
		PayUnit:            payUnit,
		Seniority:          strings.TrimSpace(q.Get("seniority")),
		SalaryMin:          salaryMin,
		SalaryMax:          salaryMax,
		SalaryCurrency:     strings.ToUpper(strings.TrimSpace(q.Get("salaryCurrency"))),
		Sponsorship:        sponsorship,
		Benefits:           benefits,
		Industry:           strings.TrimSpace(q.Get("industry")),
		CompanySize:        strings.TrimSpace(q.Get("companySize")),
		ApplicationChannel: applicationChannel,
		PostedWithinDays:   postedWithinDays,
		PostedWithinHours:  postedWithinHours,
		ExcludedCompanies:  excludedCompanies,
		ExcludedSkills:     excludedSkills,
		Roles:              roleFilter,
		ChangedWithinDays:  changedWithinDays,
		GhostRisk:          ghostRisk,
		Sort:               sort,
		ResumeID:           resumeID,
		MatchFloor:         matchFloor,
		Skills:             skills,
		Lat:                lat,
		Lng:                lng,
		RadiusKm:           radiusKm,
		IncludeRemote:      includeRemote,
		Limit:              int32(limit),
		Offset:             int32(offset),
	}
	// The board stays public; a signed-in viewer's mutes ("Mute role" / "Mute
	// company" in the job dialog) drop out of its rows, total and facets, and
	// owner-clipped personal jobs become visible to their owner.
	if session, code, _ := h.auth.ProfileFromRequest(r.Context(), r); code == 0 && session != nil && !session.IsAnonymous {
		f.MutedBy = session.ID
	}

	var (
		page JobsPage
		err  error
	)
	if h.boardCache != nil && canCachePublicBoardListing(f, pastPaging) {
		page, err = h.boardCache.load(publicBoardCacheKey(f), func() (JobsPage, error) {
			fillCtx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 10*time.Second)
			defer cancel()
			return h.repo.ListJobs(fillCtx, f)
		})
	} else {
		page, err = h.repo.ListJobs(r.Context(), f)
	}
	if err != nil {
		telemetry.Failure(r.Context(), "jobs.search", err, "sort", f.Sort, "hasQuery", f.Q != "")
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if pastPaging {
		page.Jobs = []JobSummary{}
	}
	telemetry.Event(
		r.Context(), "jobs.search",
		"outcome", "success",
		"durationMs", time.Since(started).Milliseconds(),
		"sort", f.Sort,
		"hasQuery", f.Q != "",
		"country", f.Country,
		"returned", len(page.Jobs),
		"total", page.Total,
	)
	page.Jobs = slices.Clone(page.Jobs)
	for i := range page.Jobs {
		result := page.Jobs[i].applicationEligibility()
		page.Jobs[i].ApplicationEligibility = &result
	}
	httputil.WriteJSON(w, http.StatusOK, page)
}

func canCachePublicBoardListing(f JobFilter, pastPaging bool) bool {
	return !pastPaging &&
		f.Q == "" &&
		f.Company == "" &&
		f.MutedBy == "" &&
		f.ViewerProfileID == "" &&
		f.ResumeID == "" &&
		f.MatchFloor == 0 &&
		f.priorityAlertSearchID == "" &&
		f.SeenAfter == nil
}

func publicBoardCacheKey(f JobFilter) string {
	includeRemote := ""
	if f.IncludeRemote != nil {
		includeRemote = strconv.FormatBool(*f.IncludeRemote)
	}
	return strings.Join([]string{
		f.Country, f.Remote, f.Status, f.Source, f.Location, f.Department,
		f.WorkMode, f.EmploymentType, strings.Join(f.ContractTypes, ","), f.PayUnit, f.Seniority,
		strconv.Itoa(int(f.SalaryMin)), strconv.Itoa(int(f.SalaryMax)), f.SalaryCurrency,
		f.Sponsorship, strings.Join(f.Benefits, ","), f.Industry, f.CompanySize, f.ApplicationChannel,
		strconv.Itoa(int(f.PostedWithinDays)), strconv.Itoa(int(f.PostedWithinHours)),
		strings.Join(f.ExcludedCompanies, ","), strings.Join(f.ExcludedSkills, ","),
		strings.Join(f.Roles, ","), strconv.Itoa(int(f.ChangedWithinDays)), f.GhostRisk, f.Sort,
		strings.Join(f.Skills, ","), strconv.FormatFloat(f.Lat, 'f', 4, 64),
		strconv.FormatFloat(f.Lng, 'f', 4, 64), strconv.FormatFloat(f.RadiusKm, 'f', 2, 64),
		includeRemote, strconv.Itoa(int(f.Limit)), strconv.Itoa(int(f.Offset)),
	}, "\x00")
}

// appendNormalizedValues adds whole values (lower-cased, deduplicated) to a
// normalized list, keeping splitNormalizedList's 50-value cap.
func appendNormalizedValues(list, values []string) []string {
	seen := make(map[string]bool, len(list))
	for _, value := range list {
		seen[value] = true
	}
	for _, value := range values {
		key := strings.ToLower(strings.TrimSpace(value))
		if key == "" || seen[key] || len(list) >= 50 {
			continue
		}
		seen[key] = true
		list = append(list, key)
	}
	return list
}

func splitNormalizedList(raw string, preserveCase bool) []string {
	var out []string
	seen := map[string]bool{}
	for _, value := range strings.Split(raw, ",") {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		key := strings.ToLower(value)
		if seen[key] {
			continue
		}
		seen[key] = true
		if !preserveCase {
			value = key
		}
		out = append(out, value)
		if len(out) == 50 {
			break
		}
	}
	return out
}

// handleSuggestSearch serves the hero search typeahead. Public like the board
// itself, and answers a too-short query with an empty list rather than an
// error so the client can fire on every keystroke without special-casing.
func (h *Handler) handleSuggestSearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if len([]rune(q)) < minSuggestQueryLen {
		httputil.WriteJSON(w, http.StatusOK, SearchSuggestions{Suggestions: []SearchSuggestion{}})
		return
	}

	limit := defaultSuggestLimit
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= maxSuggestLimit {
			limit = n
		}
	}

	suggestions, err := h.repo.SuggestSearch(r.Context(), q, limit)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if suggestions == nil {
		suggestions = []SearchSuggestion{}
	}
	httputil.WriteJSON(w, http.StatusOK, SearchSuggestions{Suggestions: suggestions})
}

func (h *Handler) handleGetJob(w http.ResponseWriter, r *http.Request) {
	job := h.visibleJobDetail(w, r, r.PathValue("id"))
	if job == nil {
		return
	}
	result := job.applicationEligibility()
	response := *job
	response.ApplicationEligibility = &result
	response.SalaryBenchmark = h.jobSalaryBenchmark(r.Context(), job)
	httputil.WriteJSON(w, http.StatusOK, response)
}

// jobSalaryBenchmark places a job's posted pay in its market from the same
// cached, seniority-aware benchmark GET /api/jobs/comp/benchmark serves, so
// the job card and the comp page agree. Only the detail view pays for it;
// internal GetJob callers never do.
func (h *Handler) jobSalaryBenchmark(ctx context.Context, job *JobDetail) *SalaryBenchmark {
	store, ok := h.repo.(featurePipelineStore)
	role := strings.TrimSpace(job.RoleCategory)
	currency := strings.ToUpper(strings.TrimSpace(job.SalaryCurrency))
	if !ok || role == "" || currency == "" || strings.TrimSpace(job.Country) == "" {
		return nil
	}
	bench, err := h.loadCompBenchmark(ctx, store, role, job.Country, job.Seniority, currency, 0)
	if err != nil {
		slog.Warn("jobs: salary benchmark failed", "error", err)
		return nil
	}
	if bench.SampleSize < minSalaryInsightSamples || bench.P50 <= 0 {
		return nil
	}
	p25, median, p75 := bench.P25, bench.P50, bench.P75
	salary := 0
	switch {
	case job.SalaryMin != nil && job.SalaryMax != nil:
		salary = (*job.SalaryMin + *job.SalaryMax) / 2
	case job.SalaryMax != nil:
		salary = *job.SalaryMax
	case job.SalaryMin != nil:
		salary = *job.SalaryMin
	}
	return &SalaryBenchmark{
		P25: &p25, Median: &median, P75: &p75, Currency: currency, SampleCount: bench.SampleSize,
		Verdict: computeSalaryVerdict(salary, &p25, &median, &p75),
	}
}

func (h *Handler) visibleJobDetail(w http.ResponseWriter, r *http.Request, id string) *JobDetail {
	job, err := h.repo.GetJob(r.Context(), id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return nil
	}
	if job == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return nil
	}
	if job.OwnerProfileID != "" {
		viewerID := ""
		if session, code, _ := h.auth.ProfileFromRequest(r.Context(), r); code == 0 && session != nil && !session.IsAnonymous {
			viewerID = session.ID
		}
		if viewerID == "" || viewerID != job.OwnerProfileID {
			httputil.WriteErr(w, http.StatusNotFound, "not found")
			return nil
		}
	}
	return job
}

// handleMatchCount serves the "Job Matches Found" tile: how many active jobs a
// résumé scores at or above the floor across the entire board. Counted in SQL
// over the stored scores, so it does not depend on what the client has loaded
// and does not re-score anything.
func (h *Handler) handleMatchCount(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	resumeID := strings.TrimSpace(q.Get("resumeId"))
	if resumeID == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "resumeId required")
		return
	}
	minScore := defaultMatchFloor
	if v := q.Get("minScore"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 || n > 100 {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid minScore")
			return
		}
		minScore = n
	}
	if !h.requireOwnedResume(w, r, resumeID) {
		return
	}
	count, err := h.repo.CountMatchesAtOrAbove(r.Context(), resumeID, minScore)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, MatchCount{ResumeID: resumeID, MinScore: minScore, Count: count})
}

const (
	defaultMatchesLimit = 20
	maxMatchesLimit     = 50
)

// handleListMatches serves ResumeLab's catalog-ranked match list from persisted
// hybrid scores (lexicon + vector), independent of the board page.
func (h *Handler) handleListMatches(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	resumeID := strings.TrimSpace(q.Get("resumeId"))
	if resumeID == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "resumeId required")
		return
	}
	if !h.requireOwnedResume(w, r, resumeID) {
		return
	}
	limit := defaultMatchesLimit
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxMatchesLimit {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid limit")
			return
		}
		limit = n
	}
	minScore := 0
	if v := q.Get("minScore"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 || n > 100 {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid minScore")
			return
		}
		minScore = n
	}

	ctx := r.Context()
	total, err := h.repo.CountMatchScoresForResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if total == 0 {
		httputil.WriteJSON(w, http.StatusOK, ResumeMatchesPage{
			ResumeID: resumeID,
			Scoring:  "pending",
			Matches:  []ResumeJobMatch{},
		})
		return
	}
	matchCountry := normalizeGlobalCountry(q.Get("country"))
	matches, err := h.repo.ListTopMatchesForResume(
		ctx, resumeID, matchCountry, minScore, limit,
	)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if matches == nil {
		matches = []ResumeJobMatch{}
	}
	for i := range matches {
		matches[i].Match.fillEmptyLists()
	}
	httputil.WriteJSON(w, http.StatusOK, ResumeMatchesPage{
		ResumeID: resumeID,
		Scoring:  "ready",
		Matches:  matches,
	})
}

func (h *Handler) handleStats(w http.ResponseWriter, r *http.Request) {
	// Public board totals for the landing hero — no session required. The
	// counts scan every stored job, so concurrent visitors share one result a
	// minute instead of each running the scan.
	stats, err := h.statsCache.load("", func() (Stats, error) {
		// Waiters share this call, so one visitor hanging up must not fail theirs.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 15*time.Second)
		defer cancel()
		return h.repo.Stats(ctx)
	})
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, stats)
}
