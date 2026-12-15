package jobs

import (
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/LinearBits/linear-job/internal/jobai"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/aispend"
	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

const defaultReviewLimit = 10
const maxReviewLimit = 50
const reviewCandidatePoolSize = 120

// maxReviewCandidateScan caps how many fresh active jobs the review deck will
// page through before giving up, protecting against pathological cases where a
// very narrow profile (or a large reviewed-set) filters out everything. Six
// batches of reviewCandidatePoolSize.
const maxReviewCandidateScan = 720
const maxWhyItFitsCalls = 5

var remotePrefValues = map[string]bool{"any": true, "remote": true, "onsite": true, "hybrid": true}

func (h *Handler) handleGetApplyPreferences(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	prefs, role, found, err := h.rolePreferences(r.Context(), p.ID, r.URL.Query().Get(searchRoleQueryName))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "role not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"preferences": prefs, "role": role})
}

func (h *Handler) handlePutApplyPreferences(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var raw json.RawMessage
	if !decodeJSONBody(w, r, &raw) {
		return
	}
	var body ApplyPreferences
	var sent map[string]json.RawMessage
	if json.Unmarshal(raw, &body) != nil || json.Unmarshal(raw, &sent) != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	stored, role, found, err := h.rolePreferences(ctx, p.ID, r.URL.Query().Get(searchRoleQueryName))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "role not found")
		return
	}
	if missingAny(sent, preferenceExtraKeys) {
		keepOmittedPreferenceFields(&body, stored, sent)
	}
	if body.AutopilotEnabled {
		if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
			httputil.WriteErr(w, code, msg)
			return
		}
	}
	if !remotePrefValues[body.RemotePref] {
		body.RemotePref = "any"
	}
	if body.MatchFloor < 0 || body.MatchFloor > 100 {
		body.MatchFloor = 60
	}
	if body.DailyCap < 0 || body.DailyCap > 50 {
		body.DailyCap = 5
	}
	body.Titles = clampSlice(body.Titles, maxPrefArrayItems, maxPrefItemLen)
	body.Locations = clampSlice(body.Locations, maxPrefArrayItems, maxPrefItemLen)
	body.Sources = clampSlice(body.Sources, maxPrefArrayItems, maxPrefItemLen)
	body.ExcludedCompanies = clampSlice(body.ExcludedCompanies, maxPrefArrayItems, maxPrefItemLen)
	if err := normalizePreferenceFields(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, err.Error())
		return
	}
	// Only the fields the request sent are written, so a form loaded before
	// another save cannot undo it. A role keeps its targeting; only the shared
	// settings reach the shared row, whose own targeting is the main search's.
	fields := preferenceWriteFields(sent)
	merged := stored
	copyJSONFields(&merged, body, fields)
	if role != nil && !role.IsDefault {
		fields = sharedPreferenceWriteFields(fields)
	}
	saved, err := h.patchApplyPreferences(ctx, p.ID, body, fields)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if role != nil && !role.IsDefault {
		targeting := targetingOf(merged)
		store, _ := h.roles()
		if _, err := store.UpdateSearchRole(ctx, p.ID, role.ID, nil, nil, nil, &targeting); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
			return
		}
		saved = withTargeting(saved, targeting)
	}
	// An in-flight pass reads the saved toggle between jobs, so clearing it
	// stops the pass now. Persist the flip the way POST /autopilot/pause|resume do, so GET
	// /autopilot reads "paused" rather than a stale "idle". Only on a change: a
	// save that leaves autopilot on must not reset a running pass to idle, and a
	// never-enabled profile stays "Off" rather than "Paused".
	if stored.AutopilotEnabled != saved.AutopilotEnabled {
		if runStore, ok := h.repo.(autopilotRunStore); ok {
			if err := runStore.SetAutopilotRunPaused(ctx, p.ID, !saved.AutopilotEnabled); err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
				return
			}
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"preferences": saved, "role": role})
}

// handleReviewDeck returns the Quick Review feed: active jobs within the
// profile's apply preferences, scored against a resume, above the match
// floor, and not yet decided on or tracked.
func (h *Handler) handleReviewDeck(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}

	q := r.URL.Query()
	resumeID := strings.TrimSpace(q.Get("resumeId"))
	if resumeID == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "resumeId required")
		return
	}
	limit := defaultReviewLimit
	if v, err := strconv.Atoi(q.Get("limit")); err == nil && v > 0 && v <= maxReviewLimit {
		limit = v
	}
	if h.resumes == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "resume store not available")
		return
	}
	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "resume not found")
		return
	}

	prefs, _, found, err := h.rolePreferences(ctx, p.ID, q.Get(searchRoleQueryName))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "role not found")
		return
	}
	reviewed, err := h.repo.ListReviewedJobIDs(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	rejections := h.loadRejectionProfile(ctx, p.ID)

	remoteFilter := ""
	if prefs.RemotePref == "remote" {
		remoteFilter = "true"
	} else if prefs.RemotePref == "onsite" {
		remoteFilter = "false"
	}

	candidates, skipped, err := h.listApplyCandidates(ctx, resumeID, p.ID, remoteFilter, prefs, reviewed)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	candidates, skipReasons := withSkippedCandidates(candidates, skipped)
	cards := make([]reviewDeckCard, 0, len(candidates))
	descByJob := make(map[string]string, len(candidates))
	if len(candidates) > 0 {
		ids := make([]string, len(candidates))
		byID := make(map[string]JobSummary, len(candidates))
		for i, job := range candidates {
			ids[i] = job.ID
			byID[job.ID] = job
		}
		matchData, err := h.listJobsForMatch(ctx, ids, p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		matcher := newResumeMatcher(mapping)
		for _, data := range matchData {
			job, ok := byID[data.ID]
			if !ok {
				continue
			}
			result := matcher.evaluate(data)
			if rejections.apply(job.Title, &result) || result.Score < prefs.MatchFloor {
				continue
			}
			descByJob[job.ID] = data.Description
			cards = append(cards, reviewDeckCard{ReviewCard: ReviewCard{Job: job, Match: result}, SkipReason: skipReasons[job.ID]})
		}
	}

	if len(cards) == 0 {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"cards": []reviewDeckCard{}})
		return
	}

	// Freshness-weighted order: fit stays dominant, freshness breaks ties inside a
	// band, and ghost risk demotes stale postings. Each card carries its rank
	// components so the UI can explain the ordering. Cards AI Apply skips go last.
	now := time.Now().UTC()
	for i := range cards {
		cards[i].Rank = reviewRank(cards[i].ReviewCard, now)
	}
	sort.SliceStable(cards, func(i, j int) bool { return reviewDeckOrder(cards[i], cards[j]) })
	if len(cards) > limit {
		cards = cards[:limit]
	}

	if len(cards) > 0 {
		if ai, err := h.resolveAllowedAI(ctx, p); err == nil && ai != nil {
			for i := range cards {
				if i >= maxWhyItFitsCalls || ctx.Err() != nil {
					break
				}
				narrative, err := jobai.WhyItFits(ctx, ai, mapping, cards[i].Job.Title, cards[i].Job.CompanyName, descByJob[cards[i].Job.ID], cards[i].Match.MatchedSkills, cards[i].Match.MissingSkills, cards[i].Match.Score)
				if errors.Is(err, aispend.ErrKillSwitch) || errors.Is(err, aispend.ErrSpendCeiling) ||
					errors.Is(err, aispend.ErrAccountDailyCeiling) || errors.Is(err, resumeopenai.ErrCreditExhausted) {
					break
				}
				if err == nil && narrative != "" {
					cards[i].Match.WhyItFits = narrative
				}
			}
		}
	}

	httputil.WriteJSON(w, http.StatusOK, map[string]any{"cards": cards})
}

func matchesPreferences(job JobSummary, prefs ApplyPreferences) bool {
	if prefs.RemotePref == "hybrid" && jobWorkMode(job) != "hybrid" {
		return false
	}
	for _, excluded := range prefs.ExcludedCompanies {
		if strings.EqualFold(strings.TrimSpace(excluded), job.CompanyName) {
			return false
		}
	}
	if len(prefs.Sources) > 0 && !containsFold(prefs.Sources, job.Source) {
		return false
	}
	if len(prefs.Titles) > 0 {
		title := strings.ToLower(job.Title)
		matched := false
		for _, t := range prefs.Titles {
			if t != "" && strings.Contains(title, strings.ToLower(t)) {
				matched = true
				break
			}
		}
		if !matched {
			return false
		}
	}
	// The filters below pass a job that does not state the fact.
	if len(prefs.ExperienceLevels) > 0 && job.Seniority != "" && !containsFold(prefs.ExperienceLevels, job.Seniority) {
		return false
	}
	if len(prefs.JobTypes) > 0 && job.EmploymentType != "" && !containsFold(prefs.JobTypes, job.EmploymentType) {
		return false
	}
	if len(prefs.Industries) > 0 && job.Industry != "" && !industryMatches(prefs.Industries, job.Industry) {
		return false
	}
	if prefs.MinSalary != nil && *prefs.MinSalary > 0 && job.SalaryMax != nil &&
		strings.EqualFold(job.SalaryCurrency, prefs.SalaryCurrency) && *job.SalaryMax < *prefs.MinSalary {
		return false
	}
	if !matchesHourlyAndContractPrefs(job, prefs) {
		return false
	}
	return matchesPlaces(job, prefs)
}

// jobWorkMode is the posting's work mode, "remote" from its remote flag, or
// "" when the posting does not say (most leave remote unset rather than false).
func jobWorkMode(job JobSummary) string {
	switch job.WorkMode {
	case "remote", "hybrid", "on_site":
		return job.WorkMode
	}
	if job.Remote {
		return "remote"
	}
	return ""
}

// matchesPlaces checks the job against the candidate's places. A place with no
// modes takes any work mode; a job that states no mode is matched on place. A remote job passes when some place takes remote
// work; an on-site or hybrid job must be at, or within RadiusKm of, a place
// that takes its mode. Without places only the legacy name list applies, and
// it never filters remote jobs.
func matchesPlaces(job JobSummary, prefs ApplyPreferences) bool {
	loc := strings.ToLower(job.Location)
	if len(prefs.LocationPrefs) == 0 {
		if len(prefs.Locations) == 0 || job.Remote {
			return true
		}
		for _, l := range prefs.Locations {
			if l = strings.TrimSpace(l); l != "" && matchesLocationPref(loc, strings.ToLower(l)) {
				return true
			}
		}
		return false
	}
	mode := jobWorkMode(job)
	for _, place := range prefs.LocationPrefs {
		// A posting that does not state its mode is matched on place alone.
		if mode != "" && len(place.Modes) > 0 && !containsFold(place.Modes, mode) {
			continue
		}
		if mode == "remote" {
			return true
		}
		if strings.EqualFold(job.Country, strings.TrimSpace(place.Name)) || matchesLocationPref(loc, strings.ToLower(strings.TrimSpace(place.Name))) {
			return true
		}
		if prefs.RadiusKm != nil && place.Lat != nil && place.Lng != nil && job.Latitude != nil && job.Longitude != nil &&
			haversineKm(*place.Lat, *place.Lng, *job.Latitude, *job.Longitude) <= float64(*prefs.RadiusKm) {
			return true
		}
	}
	return false
}

func haversineKm(lat1, lng1, lat2, lng2 float64) float64 {
	const earthRadiusKm = 6371.0
	rad := math.Pi / 180
	dLat, dLng := (lat2-lat1)*rad, (lng2-lng1)*rad
	a := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * earthRadiusKm * math.Asin(math.Min(1, math.Sqrt(a)))
}

func isWordRune(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }

// matchesLocationPref reports whether pref occurs in loc on word boundaries
// rather than as a bare substring. Location preferences are short free-text
// tokens ("NY", "IN", "OR"), so an unanchored match sends "NY" applications to
// "Nairobi, Kenya". Boundaries are only enforced on ends of pref that are
// themselves word runes, so alias forms like "u.s." still match. Prefs are
// matched literally and country aliases are not collapsed, so a "us" pref does
// not match "..., USA". Both arguments must already be lowercased.
func matchesLocationPref(loc, pref string) bool {
	if pref == "" {
		return false
	}
	first, _ := utf8.DecodeRuneInString(pref)
	last, _ := utf8.DecodeLastRuneInString(pref)
	for from := 0; from+len(pref) <= len(loc); {
		idx := strings.Index(loc[from:], pref)
		if idx < 0 {
			return false
		}
		start := from + idx
		end := start + len(pref)
		leftOK := true
		if isWordRune(first) && start > 0 {
			prev, _ := utf8.DecodeLastRuneInString(loc[:start])
			leftOK = !isWordRune(prev)
		}
		rightOK := true
		if isWordRune(last) && end < len(loc) {
			next, _ := utf8.DecodeRuneInString(loc[end:])
			rightOK = !isWordRune(next)
		}
		if leftOK && rightOK {
			return true
		}
		_, size := utf8.DecodeRuneInString(loc[start:])
		from = start + size
	}
	return false
}

func containsFold(list []string, v string) bool {
	for _, s := range list {
		if strings.EqualFold(s, v) {
			return true
		}
	}
	return false
}

var reviewDecisions = map[string]bool{"apply": true, "skip": true, "decline": true}

func (h *Handler) handleReviewDecision(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var body struct {
		JobID        string `json:"jobId"`
		Decision     string `json:"decision"`
		Reason       string `json:"reason"`
		QueueAIApply bool   `json:"queueAiApply"`
		// ResumeID is the résumé the deck scored against; a decline learns
		// its missing skills from it (the latest résumé when empty).
		ResumeID string `json:"resumeId"`
		// RoleID is the role search the deck showed; the application is
		// filed under it.
		RoleID string `json:"roleId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.JobID = strings.TrimSpace(body.JobID)
	body.Decision = strings.ToLower(strings.TrimSpace(body.Decision))
	if body.JobID == "" || !reviewDecisions[body.Decision] {
		httputil.WriteErr(w, http.StatusBadRequest, "jobId and a valid decision are required")
		return
	}
	if _, err := database.ParseUUID(body.JobID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid jobId")
		return
	}
	body.Reason = clampLen(body.Reason, maxReasonLen)
	if body.Decision == "apply" {
		if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
			httputil.WriteErr(w, code, msg)
			return
		}
		// Approving into AI Apply spends the member's credit; an operator
		// acting as them may triage the deck but not queue.
		if body.QueueAIApply && h.refuseWhileImpersonating(w, r) {
			return
		}
	}
	jobs, err := h.listJobsForMatch(ctx, []string{body.JobID}, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if len(jobs) == 0 {
		httputil.WriteErr(w, http.StatusNotFound, "job not found")
		return
	}
	if visible, verr := h.jobVisibleTo(ctx, body.JobID, p.ID); verr != nil {
		httputil.LogAndWriteErr(w, verr, http.StatusInternalServerError, "query failed")
		return
	} else if !visible {
		httputil.WriteErr(w, http.StatusNotFound, "job not found")
		return
	}
	// Atomicity boundary: these two writes span different repo calls with no
	// enclosing transaction, so we order them to fail safe. For an 'apply'
	// decision, create the application first — it is idempotent via the unique
	// (profile_id, job_id) constraint (INSERT ... ON CONFLICT DO NOTHING), so a
	// retry is harmless — then record the review decision. If the review write
	// fails afterward we surface an error rather than a misleading success, and
	// the job stays un-reviewed so it reappears in the deck for a clean retry
	// (which reuses the existing application). The previous order could record
	// the decision, fail to create the application, and leave the job filtered
	// out of the deck with no application ever created.
	resp := map[string]any{"decision": body.Decision}
	if body.Decision == "apply" {
		app, created, err := h.repo.CreateApplication(ctx, p.ID, body.JobID, "saved", jobs[0].Title, jobs[0].CompanyName)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
			return
		}
		if created && app != nil {
			h.recordApplicationStageEvent(ctx, app.ID, p.ID, "stage_change", "", app.Status, trackedStageNote(app.Status)+" from review")
		}
		if created && app != nil && strings.TrimSpace(body.RoleID) != "" {
			if _, role, found, rerr := h.rolePreferences(ctx, p.ID, body.RoleID); rerr == nil && found {
				h.tagApplicationRole(ctx, p.ID, app.ID, role)
			}
		}
		resp["application"] = app
		if store, ok := h.repo.(aiApplyStore); ok {
			settings, serr := store.GetAIApplySettings(ctx, p.ID)
			queue := serr == nil && (body.QueueAIApply || (settings.Enabled && settings.Mode == "hybrid")) && !h.impersonating(ctx)
			// Eligibility before queueing: a job the candidate cannot take is saved
			// without spending AI Apply on it, and so is one that could not be checked.
			if queue {
				if skip, skerr := h.applySkipReasonForJob(ctx, p.ID, body.JobID); skip != "" || skerr != nil {
					slog.Warn("jobs: review approval not queued for AI Apply", "job", body.JobID, "reason", skip, "error", skerr)
					queue, resp["skipReason"] = false, firstNonBlank(skip, applySkipUnchecked)
				}
			}
			if queue {
				if err := ensureAIApplyEnabled(ctx, store, p.ID); err != nil {
					slog.Warn("jobs: review approval not queued for AI Apply", "job", body.JobID, "error", err)
					queue, resp["skipReason"] = false, applySkipUnchecked
				}
			}
			if queue {
				grant := aiApplyGrantCache{}
				run, _, _, qerr := h.queueAIApplyForApplication(ctx, store, p, app.ID, "hybrid", &grant)
				if qerr == nil && run.ID != "" {
					resp["run"] = run
				}
			}
		}
	}
	if err := h.repo.RecordReviewDecision(ctx, p.ID, body.JobID, body.Decision, strings.TrimSpace(body.Reason)); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if body.Decision == "decline" {
		h.learnFromDecline(ctx, p, jobs[0], body.Reason, strings.TrimSpace(body.ResumeID))
	} else {
		h.forgetDecline(ctx, p.ID, body.JobID)
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
}

// handleListDeclinedJobs returns the jobs this profile declined, newest first,
// so a decline can be seen and undone instead of being write-only.
func (h *Handler) handleListDeclinedJobs(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	limit := defaultLimit
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= maxLimit {
			limit = n
		}
	}
	offset := 0
	if v := r.URL.Query().Get("offset"); v != "" {
		n, err := strconv.Atoi(v)
		// The board's paging ceiling; past it the int32 offset wrapped negative
		// and Postgres answered 500.
		if errors.Is(err, strconv.ErrRange) || (err == nil && n > maxListOffset) {
			httputil.WriteErr(w, http.StatusBadRequest, "offset too large")
			return
		}
		if err == nil && n >= 0 {
			offset = n
		}
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	declined, total, err := repo.ListDeclinedJobs(r.Context(), p.ID, limit, offset)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"declined": declined, "total": total})
}

// handleUndoReviewDecision clears the profile's decision on a job, returning it
// to the review deck and to autopilot.
func (h *Handler) handleUndoReviewDecision(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	jobID := strings.TrimSpace(r.PathValue("jobId"))
	if _, err := database.ParseUUID(jobID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid jobId")
		return
	}
	undone, err := repo.ClearReviewDecision(r.Context(), p.ID, jobID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !undone {
		httputil.WriteErr(w, http.StatusNotFound, "decision not found")
		return
	}
	h.forgetDecline(r.Context(), p.ID, jobID)
	w.WriteHeader(http.StatusNoContent)
}
