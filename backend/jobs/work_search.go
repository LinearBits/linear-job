package jobs

import (
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/access"
)

// The work-search log: activities a member logs by hand for the weekly record
// most US state unemployment programs require (job fairs, workshops,
// networking, applications sent outside Jobs). Tracked applications join that
// record on the page; these routes keep only the hand-logged part. Every route
// addresses an activity by the id the browser gave it, so saves are idempotent
// and a device's log can be uploaded twice (or from two tabs) without
// duplicates. Guests keep their log on the device and never reach these routes.

const (
	// maxWorkSearchActivities is a member's cap: years of weekly claims at
	// several activities a week, while bounding one account's rows.
	maxWorkSearchActivities = 2000
	// maxWorkSearchImportBatch keeps one upload well inside the JSON body limit.
	maxWorkSearchImportBatch = 200
	maxWorkSearchText        = 200
	maxWorkSearchNotes       = 1000
)

// workSearchClientID is the id manualActivities.ts gives an activity.
var workSearchClientID = regexp.MustCompile(`^wsa_[A-Za-z0-9_-]{1,60}$`)

// workSearchCategories maps each activity type to the result the log form
// fills in when the member leaves Result blank (ACTIVITY_CATEGORIES).
var workSearchCategories = map[string]string{
	"application": "Applied",
	"interview":   "Interviewed",
	"networking":  "Connected",
	"job_fair":    "Attended",
	"workshop":    "Completed",
	"other":       "Completed",
}

var workSearchMethods = map[string]bool{
	"Online": true, "In-person": true, "Phone": true, "Email": true, "Video": true,
}

// earliestWorkSearchDate matches the table's check: no claim predates it.
var earliestWorkSearchDate = time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC)

const (
	workSearchFullMessage       = "Your work-search record holds up to 2,000 activities. Delete ones you no longer need, then log this one again."
	workSearchImportFullMessage = "Your work-search record is full at 2,000 activities, so this one stayed on this device."
)

type workSearchBody struct {
	ID            string `json:"id"`
	Date          string `json:"date"`
	Category      string `json:"category"`
	Organization  string `json:"organization"`
	RoleOrTopic   string `json:"roleOrTopic"`
	ContactPerson string `json:"contactPerson"`
	Method        string `json:"method"`
	Result        string `json:"result"`
	Notes         string `json:"notes"`
	CreatedAt     string `json:"createdAt"`
}

func (h *Handler) registerWorkSearchRoutes(mux access.Router) {
	mux.HandleFunc("GET /api/jobs/work-search/activities", h.handleListWorkSearchActivities)
	mux.HandleFunc("PUT /api/jobs/work-search/activities/{id}", h.handlePutWorkSearchActivity)
	mux.HandleFunc("DELETE /api/jobs/work-search/activities/{id}", h.handleDeleteWorkSearchActivity)
	mux.HandleFunc("POST /api/jobs/work-search/activities/import", h.handleImportWorkSearchActivities)
}

func (h *Handler) workSearchStore(w http.ResponseWriter, r *http.Request) (workSearchStore, bool) {
	store := h.storesView().workSearchStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
	}
	return store, ok
}

// refuseWorkSearchWhileImpersonating keeps a claimant's record in their own
// hands: it is filed with a state agency in their name.
func (h *Handler) refuseWorkSearchWhileImpersonating(w http.ResponseWriter, r *http.Request) bool {
	if h.impersonating(r.Context()) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "Work-search changes are not available while impersonating a member.")
		return true
	}
	return false
}

// workSearchText trims s, drops control characters (a line break becomes a
// space unless multiline) and reports whether it fits in limit characters.
func workSearchText(s string, multiline bool, limit int) (string, bool) {
	cleaned := strings.Map(func(r rune) rune {
		switch {
		case r == '\n' && multiline:
			return r
		case r == '\n' || r == '\r' || r == '\t':
			return ' '
		case unicode.IsControl(r):
			return -1
		}
		return r
	}, s)
	cleaned = strings.TrimSpace(cleaned)
	return cleaned, utf8.RuneCountInString(cleaned) <= limit
}

// parseWorkSearchActivity checks one activity. Strict (a save from the log
// form) refuses what the form would refuse. Lenient (a device's existing log)
// keeps everything the device could show: over-long text is cut to the limit,
// an unknown contact method becomes Online, and a blank employer or title is
// kept blank, since dropping the entry would lose a record the member made.
// The error is a sentence for the member.
func parseWorkSearchActivity(id string, b workSearchBody, now time.Time, lenient bool) (WorkSearchActivityInput, string) {
	in := WorkSearchActivityInput{ClientID: strings.TrimSpace(id)}
	if !workSearchClientID.MatchString(in.ClientID) {
		return in, "This activity has an id the work-search log does not use. Reload the page and log it again."
	}
	date, err := time.Parse(time.DateOnly, strings.TrimSpace(b.Date))
	if err != nil || date.Before(earliestWorkSearchDate) {
		return in, "Pick the date you did this."
	}
	// The member's own today can be a day ahead of the server's in UTC.
	if latest := now.UTC().Truncate(24*time.Hour).AddDate(0, 0, 1); date.After(latest) {
		return in, "Log activities you have already done, not future ones."
	}
	in.Date = date
	in.Category = strings.TrimSpace(b.Category)
	defaultResult, ok := workSearchCategories[in.Category]
	if !ok {
		return in, "Pick the type of activity: application, interview, networking, job fair, workshop or other."
	}

	fields := []struct {
		value     string
		dst       *string
		multiline bool
		limit     int
		required  string
		tooLong   string
	}{
		{b.Organization, &in.Organization, false, maxWorkSearchText,
			"Add the employer or organization.", "Keep the employer or organization to 200 characters."},
		{b.RoleOrTopic, &in.RoleOrTopic, false, maxWorkSearchText,
			"Add the job title or what the event was about.", "Keep the job title or event to 200 characters."},
		{b.ContactPerson, &in.ContactPerson, false, maxWorkSearchText,
			"", "Keep the person you contacted to 200 characters."},
		{b.Result, &in.Result, false, maxWorkSearchText,
			"", "Keep the result to 200 characters."},
		{b.Notes, &in.Notes, true, maxWorkSearchNotes,
			"", "Keep the notes to 1,000 characters."},
	}
	for _, f := range fields {
		value, fits := workSearchText(f.value, f.multiline, f.limit)
		if !fits {
			if !lenient {
				return in, f.tooLong
			}
			value = strings.TrimSpace(clampLen(value, f.limit))
		}
		if value == "" && f.required != "" && !lenient {
			return in, f.required
		}
		*f.dst = value
	}
	if in.Result == "" {
		in.Result = defaultResult
	}

	in.Method = strings.TrimSpace(b.Method)
	if in.Method == "" {
		in.Method = "Online"
	}
	if !workSearchMethods[in.Method] {
		if !lenient {
			return in, "Pick how you made contact: online, in person, phone, email or video."
		}
		in.Method = "Online"
	}

	// Only an Undo or a device upload sends the original time; anything
	// unreadable or out of range is replaced by the time of saving.
	if raw := strings.TrimSpace(b.CreatedAt); raw != "" {
		if created, err := time.Parse(time.RFC3339Nano, raw); err == nil &&
			!created.After(now) && created.After(earliestWorkSearchDate) {
			created = created.UTC()
			in.CreatedAt = &created
		}
	}
	return in, ""
}

func (h *Handler) handleListWorkSearchActivities(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.workSearchStore(w, r)
	if !ok {
		return
	}
	list, err := store.ListWorkSearchActivities(r.Context(), p.ID, maxWorkSearchActivities)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"activities": list,
		"limit":      maxWorkSearchActivities,
	})
}

// handlePutWorkSearchActivity creates the activity or replaces the member's
// copy with the same id: 201 when it is new, 200 when it replaced one.
func (h *Handler) handlePutWorkSearchActivity(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWorkSearchWhileImpersonating(w, r) {
		return
	}
	store, ok := h.workSearchStore(w, r)
	if !ok {
		return
	}
	var body workSearchBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	in, problem := parseWorkSearchActivity(r.PathValue("id"), body, time.Now(), false)
	if problem != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", problem)
		return
	}
	activity, created, err := store.PutWorkSearchActivity(r.Context(), p.ID, in, maxWorkSearchActivities)
	if errors.Is(err, errWorkSearchFull) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", workSearchFullMessage)
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	httputil.WriteJSON(w, status, map[string]any{"activity": activity})
}

// handleDeleteWorkSearchActivity answers 204 whether or not the activity was
// there, so a retried delete (or one already made from another tab) is not an
// error. Only the member's own rows are ever matched.
func (h *Handler) handleDeleteWorkSearchActivity(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWorkSearchWhileImpersonating(w, r) {
		return
	}
	store, ok := h.workSearchStore(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if !workSearchClientID.MatchString(id) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "This activity has an id the work-search log does not use.")
		return
	}
	if _, err := store.DeleteWorkSearchActivity(r.Context(), p.ID, id); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type workSearchRejection struct {
	ID    string `json:"id"`
	Error string `json:"error"`
}

// handleImportWorkSearchActivities uploads a device's log once a member signs
// in. Activities the account already has are left as they are, so running it
// again (or from two tabs) changes nothing. Each activity it could not take
// comes back in rejected with the reason; the page keeps those on the device.
func (h *Handler) handleImportWorkSearchActivities(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWorkSearchWhileImpersonating(w, r) {
		return
	}
	store, ok := h.workSearchStore(w, r)
	if !ok {
		return
	}
	var body struct {
		Activities []workSearchBody `json:"activities"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if len(body.Activities) > maxWorkSearchImportBatch {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", fmt.Sprintf("Upload at most %d activities at a time.", maxWorkSearchImportBatch))
		return
	}
	now := time.Now()
	valid := make([]WorkSearchActivityInput, 0, len(body.Activities))
	rejected := []workSearchRejection{}
	for _, item := range body.Activities {
		in, problem := parseWorkSearchActivity(item.ID, item, now, true)
		if problem != "" {
			rejected = append(rejected, workSearchRejection{ID: strings.TrimSpace(item.ID), Error: problem})
			continue
		}
		valid = append(valid, in)
	}
	outcome, err := store.ImportWorkSearchActivities(r.Context(), p.ID, valid, maxWorkSearchActivities)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "upload failed")
		return
	}
	for _, id := range outcome.Full {
		rejected = append(rejected, workSearchRejection{ID: id, Error: workSearchImportFullMessage})
	}
	list, err := store.ListWorkSearchActivities(r.Context(), p.ID, maxWorkSearchActivities)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"imported":   outcome.Imported,
		"existing":   outcome.Existing,
		"rejected":   rejected,
		"activities": list,
		"limit":      maxWorkSearchActivities,
	})
}
