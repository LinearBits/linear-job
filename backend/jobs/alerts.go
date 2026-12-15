package jobs

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/jobmail"
	"github.com/LinearBits/linear-bits/shared/mail"
)

const (
	alertsStartupDelay  = 60 * time.Second
	alertsDispatchTick  = 5 * time.Minute
	alertsScanCap       = 200 // candidate jobs pulled per search per pass
	alertsMaxDigestJobs = 25  // rows rendered in one digest email
	// alertsLateCommitWindow re-scans jobs stamped shortly before the cursor:
	// first_seen_at is the ingest transaction's start time, so a long company
	// upsert can commit rows that sort behind a cursor an earlier pass already
	// advanced. Hits are deduped per (search, job), so the overlap is harmless.
	alertsLateCommitWindow = 10 * time.Minute
	// alertsSearchBatch bounds how many saved searches one 5-minute tick scans
	// (ListDueSavedSearches), so a tick stays bounded no matter how large the
	// active-search set grows. See nextSavedSearchBatch for how the batch
	// resumes across ticks.
	alertsSearchBatch = 500
)

// savedSearchCursorMu guards savedSearchCursor, the resume point for the next
// ListDueSavedSearches batch. "" means "start a fresh sweep". Package-level
// rather than per-Handler because StartAlertsWorker runs a single dedicated
// goroutine per process; a batch this small relative to the cap always
// exhausts in one call (see nextSavedSearchBatch), so repeated calls within a
// test — or across tests sharing the process — always restart from "" and
// never observe stale state from another run.
var (
	savedSearchCursorMu sync.Mutex
	savedSearchCursor   string
)

// nextSavedSearchBatch fetches the next id-ordered batch of due-eligible saved
// searches, advancing the package cursor to resume from where this batch left
// off. A batch shorter than alertsSearchBatch means the sweep reached the end,
// so the cursor resets to "" and the next tick starts over from the beginning.
func nextSavedSearchBatch(ctx context.Context, store savedSearchStore) ([]SavedSearch, error) {
	savedSearchCursorMu.Lock()
	cursor := savedSearchCursor
	savedSearchCursorMu.Unlock()

	batch, err := store.ListDueSavedSearches(ctx, cursor, alertsSearchBatch)
	if err != nil {
		return nil, err
	}

	next := ""
	if len(batch) == alertsSearchBatch {
		next = batch[len(batch)-1].ID
	}
	savedSearchCursorMu.Lock()
	savedSearchCursor = next
	savedSearchCursorMu.Unlock()
	return batch, nil
}

// StartAlertsWorker runs the saved-search alert dispatcher on its own ticker,
// decoupled from the 12h autopilot pass. A 5-minute tick with per-search cadence
// enforced in Go keeps instant searches responsive without a per-search timer.
// Ticks are skipped while enabled is off.
func StartAlertsWorker(ctx context.Context, h *Handler, enabled access.Switch) {
	if h == nil {
		return
	}
	if _, ok := h.savedSearchStore(); !ok {
		return
	}
	timer := time.NewTimer(alertsStartupDelay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return
	case <-timer.C:
	}
	dispatch := func() {
		if !enabled.On(ctx) {
			return
		}
		if err := h.DispatchSavedSearchAlerts(ctx); err != nil {
			slog.Warn("jobs: alerts dispatch failed", "error", err)
		}
	}
	dispatch()
	ticker := time.NewTicker(alertsDispatchTick)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			dispatch()
		}
	}
}

// DispatchSavedSearchAlerts runs every due saved search, records hits, and fans
// out to the enabled channels. Idempotent per (search, job) via
// jobtrace_saved_search_hits, so a retried or overlapping pass cannot
// double-notify.
func (h *Handler) DispatchSavedSearchAlerts(ctx context.Context) error {
	store, ok := h.savedSearchStore()
	if !ok {
		return nil
	}
	searches, err := nextSavedSearchBatch(ctx, store)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	for _, ss := range searches {
		if !savedSearchDue(ss, now) {
			continue
		}
		// Quiet hours hold the pass without touching the cursor or the cadence
		// clock, so held matches fold into the next window rather than dropping.
		if inQuietHours(ss, now) {
			continue
		}
		if err := h.dispatchSavedSearch(ctx, store, ss, now); err != nil {
			slog.Warn("jobs: saved-search dispatch failed", "search", ss.ID, "error", err)
		}
	}
	return nil
}

func (h *Handler) dispatchSavedSearch(ctx context.Context, store savedSearchStore, ss SavedSearch, now time.Time) error {
	if transactional, ok := h.repo.(savedSearchDispatchStore); ok {
		snapshot, err := store.GetSavedSearch(ctx, ss.ID, ss.ProfileID)
		if err != nil || snapshot == nil || !snapshot.Active || !savedSearchDue(*snapshot, now) || inQuietHours(*snapshot, now) {
			return err
		}
		candidates, matches, err := h.savedSearchCandidates(ctx, *snapshot)
		if err != nil || candidates == nil {
			return err
		}
		return transactional.WithSavedSearchDispatch(ctx, *snapshot, func(repo Store, searches savedSearchStore, current SavedSearch) error {
			// The scan and résumé lookup may use the same pool. Recheck their inputs under the
			// row lock before atomically consuming hits, advancing the cursor and queuing delivery.
			if !current.Active || !savedSearchDue(current, now) || inQuietHours(current, now) ||
				!snapshot.CursorAt.Equal(current.CursorAt) || snapshot.CursorJobID != current.CursorJobID ||
				!bytes.Equal(snapshot.Filter, current.Filter) || snapshot.ResumeID != current.ResumeID || snapshot.MatchFloor != current.MatchFloor {
				return nil
			}
			worker := *h
			worker.repo = repo
			return worker.recordSavedSearch(ctx, searches, current, now, candidates, matches)
		})
	}
	return h.dispatchOneSavedSearch(ctx, store, ss, now)
}

func (h *Handler) dispatchOneSavedSearch(ctx context.Context, store savedSearchStore, ss SavedSearch, now time.Time) error {
	candidates, matches, err := h.savedSearchCandidates(ctx, ss)
	if err != nil || candidates == nil {
		return err
	}
	return h.recordSavedSearch(ctx, store, ss, now, candidates, matches)
}

func (h *Handler) savedSearchCandidates(ctx context.Context, ss SavedSearch) ([]JobSummary, []JobSummary, error) {
	_, filter, err := normalizeSavedFilter(ss.Filter)
	if err != nil {
		return nil, nil, err
	}
	scan := func(after time.Time, afterID string) ([]JobSummary, error) {
		jf := filter.toJobFilter(ss.ResumeID, 0, alertsScanCap)
		jf.Sort = "first_seen"
		jf.SeenAfter, jf.SeenAfterID = &after, afterID
		jf.SkipAggregates = true
		jf.MutedBy, jf.ViewerProfileID = ss.ProfileID, ss.ProfileID
		page, err := h.repo.ListJobs(ctx, jf)
		return page.Jobs, err
	}
	fresh, err := scan(ss.CursorAt, ss.CursorJobID)
	if err != nil {
		return nil, nil, err
	}
	candidates := make([]JobSummary, 0, len(fresh))
	if !ss.CursorAt.IsZero() {
		late, err := scan(ss.CursorAt.Add(-alertsLateCommitWindow), "")
		if err != nil {
			return nil, nil, err
		}
		for _, job := range late {
			if !afterSavedSearchCursor(job, ss.CursorAt, ss.CursorJobID) {
				candidates = append(candidates, job)
			}
		}
	}
	for _, job := range fresh {
		if afterSavedSearchCursor(job, ss.CursorAt, ss.CursorJobID) {
			candidates = append(candidates, job)
		}
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].FirstSeenAt.Equal(candidates[j].FirstSeenAt) {
			return candidates[i].ID < candidates[j].ID
		}
		return candidates[i].FirstSeenAt.Before(candidates[j].FirstSeenAt)
	})
	matches := candidates
	if ss.ResumeID != "" {
		if ss.MatchFloor > 0 && h.resumes == nil {
			for _, job := range candidates {
				if job.MatchScore == nil {
					return nil, nil, nil
				}
			}
		}
		matches, err = h.scoreAndFloor(ctx, ss, candidates)
		if errors.Is(err, errSavedSearchResumeUnusable) {
			// The résumé was deleted or never yields skills: alert on the
			// filter alone rather than holding the cursor forever.
			slog.Info("jobs: saved search résumé unusable; alerting on filter only", "savedSearch", ss.ID, "error", err)
			matches, err = candidates, nil
		}
		if err != nil {
			return nil, nil, err
		}
	}
	return candidates, matches, nil
}

func (h *Handler) recordSavedSearch(ctx context.Context, store savedSearchStore, ss SavedSearch, now time.Time, candidates, matches []JobSummary) error {
	eligible := make(map[string]JobSummary, len(matches))
	for _, job := range matches {
		eligible[job.ID] = job
	}
	budget := len(matches)
	if ss.DailyCap > 0 {
		alreadyToday, err := store.CountSavedSearchHitsSince(ctx, ss.ID, now.Add(-24*time.Hour))
		if err != nil {
			return err
		}
		budget = max(0, ss.DailyCap-alreadyToday)
	}
	alerted := make([]JobSummary, 0, len(matches))
	newCursor, newCursorJobID := ss.CursorAt, ss.CursorJobID
	withheld := 0
	for i, candidate := range candidates {
		job, matched := eligible[candidate.ID]
		if matched {
			if len(alerted) >= budget {
				for _, remaining := range candidates[i:] {
					if _, ok := eligible[remaining.ID]; ok {
						withheld++
					}
				}
				break
			}
			inserted, err := store.InsertSavedSearchHit(ctx, ss.ID, job.ID, job.MatchScore)
			if err != nil {
				return err
			}
			if inserted {
				alerted = append(alerted, job)
			}
		}
		if afterSavedSearchCursor(candidate, newCursor, newCursorJobID) {
			newCursor, newCursorJobID = candidate.FirstSeenAt, candidate.ID
		}
	}
	if len(alerted) > 0 {
		if err := h.notifySavedSearch(ctx, ss, alerted, withheld); err != nil {
			return err
		}
	}
	return store.MarkSavedSearchAlerted(ctx, ss.ID, newCursor, newCursorJobID)
}

var errSavedSearchResumeUnusable = errors.New("saved search résumé unusable")

func afterSavedSearchCursor(job JobSummary, at time.Time, id string) bool {
	return job.FirstSeenAt.After(at) || job.FirstSeenAt.Equal(at) && job.ID > id
}

func (h *Handler) scoreAndFloor(ctx context.Context, ss SavedSearch, candidates []JobSummary) ([]JobSummary, error) {
	unscored := make([]string, 0, len(candidates))
	for _, job := range candidates {
		if job.MatchScore == nil {
			unscored = append(unscored, job.ID)
		}
	}
	scores := make(map[string]MatchResult, len(unscored))
	if len(unscored) > 0 && h.resumes != nil {
		mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, ss.ResumeID, ss.ProfileID)
		if err != nil {
			return nil, fmt.Errorf("resume lookup for saved search %s: %w", ss.ID, err)
		}
		if !found || len(mapping) == 0 || strings.TrimSpace(string(mapping)) == "null" {
			return nil, fmt.Errorf("resume %s for saved search %s: %w", ss.ResumeID, ss.ID, errSavedSearchResumeUnusable)
		}
		if ss.MatchFloor > 0 && len(resumeSkillSet(mapping)) == 0 {
			return nil, fmt.Errorf("resume %s has no matchable skills: %w", ss.ResumeID, errSavedSearchResumeUnusable)
		}
		data, err := h.listJobsForMatch(ctx, unscored, ss.ProfileID)
		if err != nil {
			return nil, fmt.Errorf("score saved-search candidates: %w", err)
		}
		matcher := newResumeMatcher(mapping)
		for _, job := range data {
			scores[job.ID] = matcher.evaluate(job)
		}
		for _, id := range unscored {
			if _, ok := scores[id]; !ok {
				return nil, fmt.Errorf("saved-search candidate %s unavailable for scoring", id)
			}
		}
		h.persistMatchScores(ctx, ss.ResumeID, scores)
	}
	out := make([]JobSummary, 0, len(candidates))
	for _, job := range candidates {
		if result, ok := scores[job.ID]; ok {
			score := result.Score
			job.MatchScore = &score
			job.MatchVerdict = result.Verdict
		}
		if ss.MatchFloor == 0 || job.MatchScore != nil && *job.MatchScore >= ss.MatchFloor {
			out = append(out, job)
		}
	}
	return out, nil
}

// notifySavedSearch joins the notification and opted-in digest to the dispatch
// transaction; external webhooks are deferred until commit.
func (h *Handler) notifySavedSearch(ctx context.Context, ss SavedSearch, jobs []JobSummary, withheld int) error {
	base := ""
	if h.mail != nil {
		base = strings.TrimRight(h.mail.AppBaseURL(), "/")
	}

	notification, err := h.notifySavedSearchInApp(ctx, ss, len(jobs), withheld)
	if err != nil {
		return err
	}
	if queue, ok := h.repo.(savedSearchDeliveryQueue); ok {
		return queue.QueueSavedSearchDelivery(ctx, ss, notification, jobs, withheld, base, func() {
			h.deliverSavedSearchWebhook(ctx, ss, jobs)
		})
	}
	h.deliverSavedSearchWebhook(ctx, ss, jobs)

	// Email is opt-in per search and best-effort.
	if !channelEnabled(ss.Channels, "email") || h.mail == nil || !h.mail.Available() {
		return nil
	}
	email := h.ownerEmail(ctx, ss.ProfileID)
	if email == "" {
		return nil
	}
	if err := jobmail.SendSavedSearchDigest(ctx, h.mail, email, buildSavedSearchDigest(base, ss, jobs, withheld)); err != nil {
		return err
	}
	return nil
}

func (h *Handler) notifySavedSearchInApp(ctx context.Context, ss SavedSearch, count, withheld int) (Notification, error) {
	title := fmt.Sprintf("%d new match%s for \"%s\"", count, pluralSuffix2(count), ss.Name)
	body := "New roles matched your saved search. Open Your Jobs to review and apply."
	if withheld > 0 {
		body = fmt.Sprintf("%s (%d more held by your daily cap).", strings.TrimRight(body, "."), withheld)
	}
	return h.repo.CreateNotification(ctx, ss.ProfileID, "saved_search", title, body, nil, nil)
}

// buildSavedSearchDigest renders at most alertsMaxDigestJobs rows. Alerted jobs
// past the row cap already have hit rows (they will never re-alert), so they
// fold into Withheld alongside the daily-cap holds — otherwise the email
// silently hides matches and its totals disagree with the in-app notification.
func buildSavedSearchDigest(base string, ss SavedSearch, jobs []JobSummary, withheld int) mail.SavedSearchDigestData {
	items := make([]mail.SavedSearchDigestItem, 0, len(jobs))
	for i, j := range jobs {
		if i >= alertsMaxDigestJobs {
			break
		}
		item := mail.SavedSearchDigestItem{
			Title:     j.Title,
			Company:   j.CompanyName,
			Location:  j.Location,
			ActionURL: base + "/jobs/search?savedSearch=" + url.QueryEscape(ss.ID) + "&job=" + url.QueryEscape(j.ID),
		}
		if j.MatchScore != nil {
			item.Score = fmt.Sprintf("%d%%", *j.MatchScore)
		}
		if j.PostedAt != nil {
			item.PostedAt = j.PostedAt.Format("Jan 2")
		}
		items = append(items, item)
	}
	if truncated := len(jobs) - alertsMaxDigestJobs; truncated > 0 {
		withheld += truncated
	}
	return mail.SavedSearchDigestData{
		UserName:       "",
		SearchName:     ss.Name,
		Jobs:           items,
		Withheld:       withheld,
		ActionURL:      base + "/jobs/search?savedSearch=" + url.QueryEscape(ss.ID),
		UnsubscribeURL: base + "/jobs/search?savedSearch=" + url.QueryEscape(ss.ID) + "&unsubscribe=1",
	}
}

func (h *Handler) ownerEmail(ctx context.Context, profileID string) string {
	lookup, ok := h.profiles.(interviewProfileLookup)
	if !ok {
		return ""
	}
	owner, err := lookup.ProfileByID(ctx, profileID)
	if err != nil || owner == nil {
		return ""
	}
	return strings.TrimSpace(owner.Email)
}

// savedSearchDue reports whether a search's cadence is due relative to its last
// alert time. instant is always due; hourly/daily gate on last_alert_at.
//
// last_alert_at is the database's now() at the end of a pass, always a little
// after the tick's now, so an exact comparison missed the tick one cadence
// later and every hourly alert slipped to 65 minutes (daily: 5 minutes more a
// day). Half a tick of slack lands it on the tick it was meant for.
func savedSearchDue(ss SavedSearch, now time.Time) bool {
	const slack = alertsDispatchTick / 2
	switch ss.Cadence {
	case "off":
		return false
	case "instant":
		return true
	case "hourly":
		return ss.LastAlertAt == nil || now.Sub(*ss.LastAlertAt) >= time.Hour-slack
	case "daily":
		return ss.LastAlertAt == nil || now.Sub(*ss.LastAlertAt) >= 24*time.Hour-slack
	}
	return false
}

// inQuietHours reports whether now (in the search's timezone) falls inside the
// [start, end) quiet window. Handles windows that wrap past midnight.
func inQuietHours(ss SavedSearch, now time.Time) bool {
	if ss.QuietStart == nil || ss.QuietEnd == nil || *ss.QuietStart == *ss.QuietEnd {
		return false
	}
	loc, err := time.LoadLocation(ss.Timezone)
	if err != nil {
		loc = time.UTC
	}
	hour := now.In(loc).Hour()
	start, end := *ss.QuietStart, *ss.QuietEnd
	if start < end {
		return hour >= start && hour < end
	}
	// Wraps midnight, e.g. 22..6.
	return hour >= start || hour < end
}

func channelEnabled(channels []string, want string) bool {
	for _, c := range channels {
		if c == want {
			return true
		}
	}
	return false
}

func pluralSuffix2(n int) string {
	if n == 1 {
		return ""
	}
	return "es"
}
