package jobs

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// applicationsResponse keeps the existing page fields at the top level and adds
// the pipeline-wide counts alongside them.
type applicationsResponse struct {
	ApplicationsPage
	Counts ApplicationCounts `json:"counts"`
}

func (h *Handler) handleListApplications(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	view, ok := applicationView(w, r)
	if !ok {
		return
	}
	if r.URL.Query().Has("applicationIds") {
		h.listChangedApplications(w, r, p.ID, view)
		return
	}
	if r.URL.Query().Has("jobIds") {
		h.listApplicationsByJob(w, r, p.ID, view)
		return
	}
	limit := defaultLimit
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = min(n, maxLimit)
		}
	}
	offset := 0
	if v := r.URL.Query().Get("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			// Clamp before the int32 conversion: a huge offset wrapped negative
			// (500 from Postgres) and deep offsets sort the whole catalog.
			offset = min(n, maxListOffset)
		}
	}
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	if status != "" && !applicationStatuses[status] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid status")
		return
	}
	search := strings.TrimSpace(r.URL.Query().Get("q"))
	if utf8.RuneCountInString(search) > 120 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "search is too long")
		return
	}
	if view == applicationViewCounts {
		counts, err := h.repo.ApplicationStats(ctx, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, applicationsResponse{
			ApplicationsPage: ApplicationsPage{Applications: []Application{}, Total: counts.Total},
			Counts:           counts,
		})
		return
	}
	page, counts, err := h.applicationPageWithCounts(ctx, p.ID, limit, offset, status, search)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	h.attachApplicationFits(ctx, p.ID, appPointers(page.Applications))
	if view == applicationViewSummary {
		summarizeApplications(page.Applications)
	}
	httputil.WriteJSON(w, http.StatusOK, applicationsResponse{ApplicationsPage: page, Counts: counts})
}

type applicationPageReader interface {
	listApplicationPage(
		ctx context.Context, profileID string, limit, offset int, status, search string, needTotal bool,
	) (ApplicationsPage, error)
}

func (h *Handler) applicationPageWithCounts(
	ctx context.Context, profileID string, limit, offset int, status, search string,
) (ApplicationsPage, ApplicationCounts, error) {
	var page ApplicationsPage
	var counts ApplicationCounts
	var pageErr, countErr error
	rows := h.storesView().applicationPageReader
	reuseCounts := rows != nil && search == ""
	inParallel(func() {
		if reuseCounts {
			page, pageErr = rows.listApplicationPage(ctx, profileID, limit, offset, status, search, false)
			return
		}
		page, pageErr = h.repo.ListApplications(ctx, profileID, limit, offset, status, search)
	}, func() {
		counts, countErr = h.repo.ApplicationStats(ctx, profileID)
	})
	if reuseCounts {
		page.Total = counts.forStatus(status)
	}
	return page, counts, errors.Join(pageErr, countErr)
}

// Views of the application list, chosen by `?view=`. Without one every row is
// complete, which the Job Companion and other callers rely on.
const (
	// applicationViewSummary leaves the captured posting and the saved answers
	// out of each row; GET /api/jobs/applications/{id} has them.
	applicationViewSummary = "summary"
	// applicationViewCounts answers the pipeline's counts and no rows.
	applicationViewCounts = "counts"
)

// applicationView reads `?view=`; false means it was refused.
func applicationView(w http.ResponseWriter, r *http.Request) (string, bool) {
	switch view := r.URL.Query().Get("view"); view {
	case "", applicationViewSummary, applicationViewCounts:
		return view, true
	default:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid view")
		return "", false
	}
}

// summarizeApplications drops the long texts a list never shows, and says
// where one was dropped so a reader can tell it from a posting never captured.
func summarizeApplications(apps []Application) {
	for i := range apps {
		app := &apps[i]
		app.DetailOmitted = app.CapturedDescription != "" || len(app.AnswersSnapshot) > 0
		app.CapturedDescription, app.AnswersSnapshot = "", nil
	}
}

func appPointers(apps []Application) []*Application {
	refs := make([]*Application, len(apps))
	for i := range apps {
		refs[i] = &apps[i]
	}
	return refs
}

// Return explicit nulls for missing rows. A partial or unrelated response
// must never be mistaken for a deletion by a live tracker.
func (h *Handler) listChangedApplications(w http.ResponseWriter, r *http.Request, profileID, view string) {
	ids := make([]string, 0)
	byID := make(map[string]*Application)
	for _, raw := range strings.Split(r.URL.Query().Get("applicationIds"), ",") {
		uid, ok := database.ResourceUUID(strings.TrimSpace(raw))
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
			return
		}
		id := uid.String()
		if _, seen := byID[id]; seen {
			continue
		}
		if len(ids) >= maxLimit {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "too many application ids")
			return
		}
		ids = append(ids, id)
		byID[id] = nil
	}
	apps, err := h.repo.ListApplicationsByIDs(r.Context(), profileID, ids)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	h.attachApplicationFits(r.Context(), profileID, appPointers(apps))
	if view == applicationViewSummary {
		summarizeApplications(apps)
	}
	for i := range apps {
		byID[apps[i].ID] = &apps[i]
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"byId": byID})
}

// listApplicationsByJob answers `?jobIds=a,b,…`: the caller's application for
// each listed catalog job, however old, in the same envelope as the paged list.
func (h *Handler) listApplicationsByJob(w http.ResponseWriter, r *http.Request, profileID, view string) {
	ctx := r.Context()
	seen := map[string]bool{}
	var jobIDs []string
	for _, raw := range strings.Split(r.URL.Query().Get("jobIds"), ",") {
		id := strings.TrimSpace(raw)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		jobIDs = append(jobIDs, id)
	}
	if len(jobIDs) > matchJobIDsCap {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "too many job ids")
		return
	}
	apps, err := h.repo.ListApplicationsByJobIDs(ctx, profileID, jobIDs)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	counts, err := h.repo.ApplicationStats(ctx, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if view == applicationViewSummary {
		summarizeApplications(apps)
	}
	httputil.WriteJSON(w, http.StatusOK, applicationsResponse{
		ApplicationsPage: ApplicationsPage{
			Applications: apps,
			Total:        len(apps),
			Limit:        len(jobIDs),
			Offset:       0,
		},
		Counts: counts,
	})
}

// sentDatesWindow is the furthest back `since` may reach.
const sentDatesWindow = 400 * 24 * time.Hour

type sentDatesStore interface {
	ListSentDates(ctx context.Context, profileID string, since time.Time) ([]time.Time, error)
}

type sentDatesResponse struct {
	// SentDates are instants, not days: the reader groups them in its own time
	// zone.
	SentDates []time.Time `json:"sentDates"`
}

// handleListSentDates serves GET /api/jobs/applications/sent-dates?since=, the
// dates behind Home's activity chart without the applications themselves.
func (h *Handler) handleListSentDates(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	since, err := time.Parse(time.RFC3339, r.URL.Query().Get("since"))
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "since must be an RFC 3339 time")
		return
	}
	if oldest := time.Now().Add(-sentDatesWindow); since.Before(oldest) {
		since = oldest
	}
	store := h.storesView().sentDatesStore
	ok = store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	dates, err := store.ListSentDates(r.Context(), p.ID, since)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, sentDatesResponse{SentDates: dates})
}
