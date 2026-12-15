package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"sync"
	"time"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/telemetry"
)

const autopilotStartupDelay = 90 * time.Second
const autopilotInterval = 12 * time.Hour

// autopilotProfileBatch bounds how many autopilot-enabled profiles one 12h
// pass scans (ListAutopilotPreferences), so a pass stays bounded no matter how
// large that set grows. There's no processing-touched timestamp on the
// preferences row to self-cursor by, so the batch resumes via an explicit
// profile_id cursor (see nextAutopilotProfileBatch) instead of the poll loop's
// last_polled_at-ordering trick.
const autopilotProfileBatch = 200

// autopilotCursorMu guards autopilotProfileCursor, the resume point for the
// next ListAutopilotPreferences batch. "" means "start a fresh sweep".
// Package-level rather than per-Handler because StartAutopilotWorker runs a
// single dedicated goroutine per process; a batch this small relative to the
// cap always exhausts in one call (see nextAutopilotProfileBatch), so this
// always restarts from "" in tests or any near-term production scale.
var (
	autopilotCursorMu      sync.Mutex
	autopilotProfileCursor string
)

// nextAutopilotProfileBatch fetches the next profile_id-ordered batch of
// autopilot-enabled profiles, advancing the package cursor to resume from
// where this batch left off. A batch shorter than autopilotProfileBatch means
// the sweep reached the end, so the cursor resets to "" and the next pass
// starts over from the beginning.
func nextAutopilotProfileBatch(ctx context.Context, h *Handler) ([]string, error) {
	autopilotCursorMu.Lock()
	cursor := autopilotProfileCursor
	autopilotCursorMu.Unlock()

	batch, err := h.repo.ListAutopilotPreferences(ctx, cursor, autopilotProfileBatch)
	if err != nil {
		return nil, err
	}

	next := ""
	if len(batch) == autopilotProfileBatch {
		next = batch[len(batch)-1]
	}
	autopilotCursorMu.Lock()
	autopilotProfileCursor = next
	autopilotCursorMu.Unlock()
	return batch, nil
}

// AutopilotRun is a snapshot of a profile's last (or in-flight) autopilot pass.
type AutopilotRun struct {
	State       string     `json:"state"` // idle | running | paused | failed
	LastRunAt   *time.Time `json:"lastRunAt"`
	StartedAt   *time.Time `json:"startedAt"`
	Candidates  int        `json:"candidates"`
	Queued      int        `json:"queued"`
	Runs        int        `json:"runs"`
	Error       string     `json:"error,omitempty"`
	IntervalSec int        `json:"intervalSec"`
}

// Every run is saved, so status, history and a pause hold across servers
// and restarts; a pass reads the saved pause between jobs.
type autopilotRunStore interface {
	StartAutopilotRun(context.Context, string) error
	UpdateAutopilotRunProgress(context.Context, string, int, int) error
	FinishAutopilotRun(context.Context, string, error) error
	SetAutopilotRunPaused(context.Context, string, bool) error
	GetAutopilotRun(context.Context, string) (AutopilotRun, error)
}

// autopilotFailedMessage is what the candidate sees for a failed pass; the
// cause (often a database or provider error naming hosts) stays in the logs.
const autopilotFailedMessage = "The matching pass failed. It will try again on the next run."

// idleAutopilotRun is the status of a profile with no saved run.
func idleAutopilotRun() AutopilotRun {
	return AutopilotRun{State: "idle", IntervalSec: int(autopilotInterval / time.Second)}
}

// StartAutopilotWorker runs the review-deck pre-assembly pass on a ticker.
// Every match is queued as "saved" for explicit human review. Passes are
// skipped while enabled is off.
func StartAutopilotWorker(ctx context.Context, h *Handler, enabled access.Switch) {
	if h == nil {
		return
	}
	timer := time.NewTimer(autopilotStartupDelay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return
	case <-timer.C:
	}
	if enabled.On(ctx) {
		RunAutopilotPass(ctx, h)
	}

	ticker := time.NewTicker(autopilotInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if enabled.On(ctx) {
				RunAutopilotPass(ctx, h)
			}
		}
	}
}

// RunAutopilotPass finds every profile with recommendations enabled, scores
// active jobs against the latest resume, and persists review-queue rows.
func RunAutopilotPass(ctx context.Context, h *Handler) {
	if h == nil || h.repo == nil {
		return
	}
	// One pass sweeps every enabled profile, a batch at a time: the cursor
	// lives in memory, so a pass that stopped after one batch would never
	// reach profiles past the first batch on a server that restarts more
	// often than the pass interval.
	for ctx.Err() == nil {
		profileIDs, err := nextAutopilotProfileBatch(ctx, h)
		if err != nil {
			telemetry.Failure(ctx, "worker.autopilot.scan", err)
			slog.Warn("jobs: autopilot could not list profiles", "error", err)
			return
		}
		telemetry.Event(ctx, "worker.autopilot.scan", "outcome", "success", "profiles", len(profileIDs))
		runAutopilotBatch(ctx, h, profileIDs)
		if len(profileIDs) < autopilotProfileBatch {
			return
		}
	}
}

func runAutopilotBatch(ctx context.Context, h *Handler, profileIDs []string) {
	for _, profileID := range profileIDs {
		if ctx.Err() != nil {
			return
		}
		if h.autopilotPausedPersisted(ctx, profileID) {
			continue
		}
		started := time.Now()
		store, hasStore := h.repo.(autopilotRunStore)
		if hasStore {
			if err := store.StartAutopilotRun(ctx, profileID); err != nil {
				slog.Warn("jobs: autopilot run start persistence failed", "profile", profileID, "error", err)
			}
		}
		added, err := runAutopilotForProfile(ctx, h, profileID)
		if hasStore {
			if persistErr := store.FinishAutopilotRun(ctx, profileID, err); persistErr != nil {
				slog.Warn("jobs: autopilot run finish persistence failed", "profile", profileID, "error", persistErr)
			}
		}
		if err != nil {
			telemetry.Failure(
				ctx, "worker.autopilot.run", err,
				"profileId", profileID,
				"queued", added,
				"durationMs", time.Since(started).Milliseconds(),
			)
			slog.Warn("jobs: autopilot pass failed", "profile", profileID, "error", err)
			continue
		}
		telemetry.Event(
			ctx, "worker.autopilot.run",
			"outcome", "success",
			"profileId", profileID,
			"queued", added,
			"durationMs", time.Since(started).Milliseconds(),
		)
		if added > 0 {
			slog.Info("jobs: autopilot pass", "profile", profileID, "queued", added)
		}
	}
}

func runAutopilotForProfile(ctx context.Context, h *Handler, profileID string) (queued int, err error) {
	p, err := h.profileByID(ctx, profileID)
	if err != nil || !h.hasEntitlement(ctx, p, entitlement.FlagAutoApply) {
		return 0, nil
	}
	_, added, picks, err := runAutopilotMatches(ctx, h, profileID)
	if err != nil {
		return added, err
	}
	h.queueAutoMatchPicks(ctx, profileID, picks, false)
	return added, nil
}

// autopilotPick is one matched application and its fit score after the
// candidate's rejection patterns.
type autopilotPick struct {
	AppID string
	Score int
}

// autoQueuesScore reports whether AI Apply sends a match of this score
// without review: everything in auto mode, high-fit matches in hybrid mode.
func autoQueuesScore(settings AIApplySettings, score int) bool {
	if !settings.Enabled {
		return false
	}
	switch settings.Mode {
	case "auto":
		return true
	case "hybrid":
		return score >= settings.AutoThreshold
	}
	return false
}

// limitReviewQueue keeps every match AI Apply will send on its own and only
// as many review-bound matches as the review queue has room for. results must
// be sorted best first.
func limitReviewQueue[T any](results []T, score func(T) int, settings AIApplySettings, waiting int) []T {
	room := settings.ReviewQueueCap - waiting
	out := results[:0:0]
	for _, r := range results {
		if autoQueuesScore(settings, score(r)) {
			out = append(out, r)
			continue
		}
		if room > 0 {
			room--
			out = append(out, r)
		}
	}
	return out
}

// runAutopilotMatches scores active jobs for one profile, tracks the best
// matches as saved applications, and returns how many matched, how many were
// newly tracked, and every matched application still waiting to be sent with
// its score (AI Apply's automatic and hybrid modes queue from those). Each
// role search takes its turn against one shared daily cap; a job one role
// tracked is not tracked again by the next.
func runAutopilotMatches(ctx context.Context, h *Handler, profileID string) (matched, queued int, picks []autopilotPick, err error) {
	if h.resumes == nil {
		return 0, 0, nil, nil
	}
	latestResumeID, found, err := h.resumes.LatestResumeIDForOwner(ctx, profileID)
	if err != nil || !found {
		return 0, 0, nil, err
	}

	prefs, err := h.repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		return 0, 0, nil, err
	}
	if prefs.DailyCap <= 0 {
		return 0, 0, nil, nil
	}
	recent, err := h.countBoardApplicationsSince(ctx, profileID, time.Now().Add(-24*time.Hour))
	if err != nil {
		return 0, 0, nil, err
	}
	remainingCap := prefs.DailyCap - recent
	if remainingCap <= 0 {
		return 0, 0, nil, nil
	}
	reviewed, err := h.repo.ListReviewedJobIDs(ctx, profileID)
	if err != nil {
		return 0, 0, nil, err
	}
	rejections := h.loadRejectionProfile(ctx, profileID)
	settings := defaultAIApplySettings()
	if store, ok := h.repo.(aiApplyStore); ok {
		if s, serr := store.GetAIApplySettings(ctx, profileID); serr == nil {
			settings = s
		}
	}
	waiting := 0
	if ls, ok := h.learningStore(); ok {
		if n, werr := ls.CountAIApplyWaitingForReview(ctx, profileID); werr == nil {
			waiting = n
		} else {
			slog.Warn("jobs: review queue count failed", "profile", profileID, "error", werr)
		}
	}

	now := time.Now().UTC()
	var recentPriors []priorSubmittedRow
	if settings.ReapplyCooldownDays > 0 {
		if histStore, ok := h.repo.(reapplyHistoryStore); ok {
			if priors, perr := histStore.ListRecentSubmittedApplications(ctx, profileID, now.Add(-time.Duration(settings.ReapplyCooldownDays)*24*time.Hour)); perr == nil {
				recentPriors = priors
			} else {
				return 0, 0, nil, perr
			}
		}
	}

	pass := autopilotPass{
		profileID:    profileID,
		reviewed:     reviewed,
		rejections:   rejections,
		settings:     settings,
		waiting:      waiting,
		recentPriors: recentPriors,
		now:          now,
	}
	for _, role := range h.autopilotRoles(ctx, profileID, prefs, latestResumeID) {
		if remainingCap <= 0 || h.autopilotPausedPersisted(ctx, profileID) {
			break
		}
		m, added, rolePicks, rerr := h.matchAutopilotRole(ctx, &pass, role, remainingCap)
		if rerr != nil {
			if matched == 0 && queued == 0 {
				return 0, 0, nil, rerr
			}
			slog.Warn("jobs: role search pass failed", "profile", profileID, "error", rerr)
			continue
		}
		matched += m
		queued += added
		picks = append(picks, rolePicks...)
		remainingCap -= m
	}
	if queued > 0 {
		if _, err := h.repo.CreateNotification(ctx, profileID,
			"autopilot",
			fmt.Sprintf("%d new match%s ready to review", queued, pluralSuffixES(queued)),
			"AI Apply found jobs matching your preferences. Review each one before building and submitting a kit.",
			nil, nil,
		); err != nil {
			slog.Warn("jobs: recommendation notification failed", "profile", profileID, "error", err)
		}
	}
	return matched, queued, picks, nil
}

// autopilotPass carries what every role's turn in one pass shares.
type autopilotPass struct {
	profileID    string
	reviewed     map[string]bool
	rejections   rejectionProfile
	settings     AIApplySettings
	waiting      int
	recentPriors []priorSubmittedRow
	now          time.Time
	matched      int
	added        int
}

// autopilotRole is one role's turn: its preferences and the résumé it scores.
type autopilotRole struct {
	role     *SearchRole
	prefs    ApplyPreferences
	resumeID string
}

// autopilotRoles lists the role searches to run, the main search first;
// paused roles sit out. Without role storage it is the main search alone.
func (h *Handler) autopilotRoles(ctx context.Context, profileID string, shared ApplyPreferences, latestResumeID string) []autopilotRole {
	main := autopilotRole{prefs: shared, resumeID: latestResumeID}
	store, ok := h.roles()
	if !ok {
		return []autopilotRole{main}
	}
	roles, err := store.ListSearchRoles(ctx, profileID)
	if err != nil {
		slog.Warn("jobs: role searches unavailable; running the main search", "profile", profileID, "error", err)
		return []autopilotRole{main}
	}
	out := make([]autopilotRole, 0, len(roles)+1)
	hasMain := false
	for _, role := range roles {
		hasMain = hasMain || role.IsDefault
	}
	if !hasMain {
		out = append(out, main)
	}
	for i := range roles {
		role := &roles[i]
		if role.Paused {
			continue
		}
		turn := autopilotRole{role: role, prefs: shared, resumeID: firstNonBlank(role.ResumeID, latestResumeID)}
		if !role.IsDefault {
			turn.prefs = withTargeting(shared, role.Targeting)
		}
		out = append(out, turn)
	}
	return out
}

// matchAutopilotRole runs one role's turn: score fresh jobs against its
// résumé, keep the best within the cap, and track them as applications filed
// under the role.
func (h *Handler) matchAutopilotRole(ctx context.Context, pass *autopilotPass, turn autopilotRole, remainingCap int) (matched, added int, picks []autopilotPick, err error) {
	profileID, prefs := pass.profileID, turn.prefs
	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, turn.resumeID, profileID)
	if err != nil || !found {
		return 0, 0, nil, err
	}
	remoteFilter := ""
	if prefs.RemotePref == "remote" {
		remoteFilter = "true"
	} else if prefs.RemotePref == "onsite" {
		remoteFilter = "false"
	}
	candidates, err := h.listApplyCandidates(ctx, turn.resumeID, profileID, remoteFilter, prefs, pass.reviewed)
	if err != nil {
		return 0, 0, nil, err
	}
	if len(candidates) == 0 {
		return 0, 0, nil, nil
	}
	ids := make([]string, len(candidates))
	for i, c := range candidates {
		ids[i] = c.ID
	}
	matchData, err := h.listJobsForMatch(ctx, ids, profileID)
	if err != nil {
		return 0, 0, nil, err
	}
	byID := make(map[string]JobMatchData, len(matchData))
	for _, m := range matchData {
		byID[m.ID] = m
	}
	type scored struct {
		job   JobSummary
		score int
	}
	results := make([]scored, 0, len(candidates))
	scores := make(map[string]MatchResult, len(candidates))
	matcher := newResumeMatcher(mapping)
	for _, job := range candidates {
		data, ok := byID[job.ID]
		if !ok {
			continue
		}
		result := matcher.evaluate(data)
		// The board stores the résumé's plain fit; rejection patterns are this
		// candidate's ranking only.
		scores[job.ID] = result
		ranked := result
		if pass.rejections.apply(job.Title, &ranked) {
			continue
		}
		if ranked.Score >= prefs.MatchFloor {
			if pass.settings.ReapplyCooldownDays > 0 && len(pass.recentPriors) > 0 {
				if detectReapplyConflict(reapplyTarget{
					TargetID:     job.ID,
					JobID:        job.ID,
					CanonicalURL: job.ApplyURL,
					Company:      job.CompanyName,
					Title:        job.Title,
				}, pass.recentPriors, pass.settings.ReapplyCooldownDays, pass.now) != nil {
					continue
				}
			}
			results = append(results, scored{job: job, score: ranked.Score})
		}
	}
	// Persist every score this pass computed, not just the ones clearing the
	// floor: the floor filter and the board-wide count are asked in SQL against
	// this table, so the rows below the floor still have to be there. Failures
	// are swallowed, so a scoring write can never abort the autopilot pass.
	h.persistMatchScores(ctx, turn.resumeID, scores)
	sort.SliceStable(results, func(i, j int) bool { return results[i].score > results[j].score })
	results = limitReviewQueue(results, func(s scored) int { return s.score }, pass.settings, pass.waiting)
	if len(results) > remainingCap {
		results = results[:remainingCap]
	}
	pass.matched += len(results)
	if store, ok := h.repo.(autopilotRunStore); ok {
		if err := store.UpdateAutopilotRunProgress(ctx, profileID, pass.matched, pass.added); err != nil {
			slog.Warn("jobs: recommendation progress persistence failed", "profile", profileID, "error", err)
		}
	}

	for _, s := range results {
		// A pause from any server is saved, so the pass reads the saved
		// state, not only this process's flag.
		if h.autopilotPausedPersisted(ctx, profileID) {
			slog.Info("jobs: recommendation pass paused mid-run", "profile", profileID, "queued", pass.added)
			break
		}
		// Whatever happens next, a later role does not take this job again.
		pass.reviewed[s.job.ID] = true
		app, created, err := h.repo.CreateApplication(ctx, profileID, s.job.ID, "saved", s.job.Title, s.job.CompanyName)
		if err != nil {
			slog.Warn("jobs: recommendation queue create failed", "profile", profileID, "job", s.job.ID, "error", err)
			continue
		}
		if app != nil && app.Status == "saved" {
			picks = append(picks, autopilotPick{AppID: app.ID, Score: s.score})
		}
		if created {
			if app != nil {
				h.tagApplicationRole(ctx, profileID, app.ID, turn.role)
			}
			added++
			pass.added++
			if !autoQueuesScore(pass.settings, s.score) {
				pass.waiting++
			}
			if store, ok := h.repo.(autopilotRunStore); ok {
				if err := store.UpdateAutopilotRunProgress(ctx, profileID, pass.matched, pass.added); err != nil {
					slog.Warn("jobs: recommendation progress persistence failed", "profile", profileID, "error", err)
				}
			}
		}
	}
	return len(results), added, picks, nil
}

// handleAutopilotStatus reports the profile's autopilot run state: whether a
// pass is running now, what it has done, and when it last ran.
func (h *Handler) handleAutopilotStatus(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	prefs, err := h.repo.GetApplyPreferences(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	run := idleAutopilotRun()
	if store, ok := h.repo.(autopilotRunStore); ok {
		run, err = store.GetAutopilotRun(r.Context(), p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"enabled": prefs.AutopilotEnabled,
		"run":     run,
	})
}

// handleAutopilotPause stops autopilot now: an in-flight pass on any server
// reads the saved toggle and pause between jobs and stops.
func (h *Handler) handleAutopilotPause(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	prefs, err := h.repo.GetApplyPreferences(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	prefs.AutopilotEnabled = false
	saved, err := h.repo.UpsertApplyPreferences(ctx, p.ID, prefs)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if store, ok := h.repo.(autopilotRunStore); ok {
		if err := store.SetAutopilotRunPaused(ctx, p.ID, true); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
			return
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"enabled": saved.AutopilotEnabled,
		"run":     h.persistedAutopilotRun(ctx, p.ID),
	})
}

// handleAutopilotResume re-enables autopilot; the next pass picks it up.
func (h *Handler) handleAutopilotResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	prefs, err := h.repo.GetApplyPreferences(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	prefs.AutopilotEnabled = true
	saved, err := h.repo.UpsertApplyPreferences(ctx, p.ID, prefs)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if store, ok := h.repo.(autopilotRunStore); ok {
		if err := store.SetAutopilotRunPaused(ctx, p.ID, false); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
			return
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"enabled": saved.AutopilotEnabled,
		"run":     h.persistedAutopilotRun(ctx, p.ID),
	})
}

// recentApplicationCounter counts the board jobs a profile started tracking
// since a time, for the daily cap.
type recentApplicationCounter interface {
	CountBoardApplicationsSince(ctx context.Context, profileID string, since time.Time) (int, error)
}

// countBoardApplicationsSince counts every board application created since
// since. Reading the newest page of applications instead would miss creations
// once older rows were touched more recently, and over-run the cap.
func (h *Handler) countBoardApplicationsSince(ctx context.Context, profileID string, since time.Time) (int, error) {
	if counter, ok := h.repo.(recentApplicationCounter); ok {
		return counter.CountBoardApplicationsSince(ctx, profileID, since)
	}
	apps, err := h.repo.ListApplications(ctx, profileID, 100, 0, "", "")
	if err != nil {
		return 0, err
	}
	recent := 0
	for _, a := range apps.Applications {
		if a.JobID != "" && !a.CreatedAt.IsZero() && !a.CreatedAt.Before(since) {
			recent++
		}
	}
	return recent, nil
}

func pluralSuffix(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}
