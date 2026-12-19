package jobs

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5/pgtype"
)

// --- #10 Application Stage Audit Timeline ---

// recordApplicationStageEvent writes an audit timeline event best-effort without
// blocking core create/update handlers when the optional feature store is absent.
// applicationStatusLabels are the stage names people read in the tracker; the
// stored keys (no_response, …) never appear in a user-facing note.
var applicationStatusLabels = map[string]string{
	"tentative":    "Tentative",
	"saved":        "Saved",
	"in_progress":  "In progress",
	"applied":      "Applied",
	"interviewing": "Interviewing",
	"offer":        "Offer",
	"accepted":     "Offer accepted",
	"rejected":     "Rejected",
	"withdrawn":    "Withdrawn",
	"no_response":  "No response",
}

func applicationStatusLabel(status string) string {
	if label, ok := applicationStatusLabels[status]; ok {
		return label
	}
	return status
}

func (h *Handler) recordApplicationStageEvent(ctx context.Context, appID, profileID, kind, fromStatus, toStatus, note string) {
	store, ok := h.pipelineStore()
	if !ok || strings.TrimSpace(appID) == "" || strings.TrimSpace(profileID) == "" {
		return
	}
	if _, err := store.InsertApplicationEvent(ctx, appID, profileID, kind, fromStatus, toStatus, note, nil); err != nil {
		slog.Debug("jobs: record application timeline event failed", "applicationId", appID, "error", err)
	}
}

func (h *Handler) handleListApplicationTimeline(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.pipelineStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	events, err := store.ListApplicationEvents(r.Context(), appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"events": events})
}

func (h *Handler) handleCreateApplicationTimelineEvent(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.pipelineStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	app, err := h.repo.GetApplication(r.Context(), appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if app == nil {
		httputil.WriteErr(w, http.StatusNotFound, "application not found")
		return
	}
	var body struct {
		Kind string `json:"kind"`
		Note string `json:"note"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	kind := strings.TrimSpace(strings.ToLower(body.Kind))
	// stage_change rows are written by the server when a stage really moves; a
	// client-logged one (from = to = current stage) would read as a fake move.
	switch kind {
	case "note", "call", "outreach":
	case "":
		kind = "note"
	default:
		httputil.WriteErr(w, http.StatusBadRequest, "invalid event kind")
		return
	}
	note := strings.TrimSpace(body.Note)
	if note == "" || utf8.RuneCountInString(note) > 2000 {
		httputil.WriteErr(w, http.StatusBadRequest, "note must be 1-2000 characters")
		return
	}
	ev, err := store.InsertApplicationEvent(r.Context(), appID, p.ID, kind, app.Status, app.Status, note, nil)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"event": ev})
}

// --- #11 Follow-Up Reminders & Stale Pipeline Nudges ---

func (h *Handler) handleListApplicationReminders(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.pipelineStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	// The timeline keeps only the newest 100 events, which can crowd out
	// reminders on a busy application.
	if lister, ok := store.(applicationReminderLister); ok {
		reminders, err := lister.ListApplicationReminders(r.Context(), appID, p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"reminders": reminders})
		return
	}
	all, err := store.ListApplicationEvents(r.Context(), appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	reminders := make([]ApplicationEventDTO, 0)
	for _, ev := range all {
		if ev.Kind == "reminder" {
			reminders = append(reminders, ev)
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"reminders": reminders})
}

// applicationReminderLister is optional so handler fakes need not implement it.
type applicationReminderLister interface {
	ListApplicationReminders(ctx context.Context, applicationID, profileID string) ([]ApplicationEventDTO, error)
}

// ListApplicationReminders lists one application's reminders, newest first,
// whatever else its timeline holds.
func (r *Repository) ListApplicationReminders(ctx context.Context, applicationID, profileID string) ([]ApplicationEventDTO, error) {
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, application_id::text, kind, from_status, to_status, note, due_at, completed_at, created_at
  from linear_job.jobtrace_application_events
 where application_id = $1 and profile_id = $2 and kind = 'reminder'
 order by created_at desc
 limit 100`, aid, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ApplicationEventDTO, 0)
	for rows.Next() {
		var ev ApplicationEventDTO
		var due, completed pgtype.Timestamptz
		var created time.Time
		if err := rows.Scan(&ev.ID, &ev.ApplicationID, &ev.Kind, &ev.FromStatus, &ev.ToStatus, &ev.Note,
			&due, &completed, &created); err != nil {
			return nil, err
		}
		ev.DueAt, ev.CompletedAt, ev.CreatedAt = pgTimestamptzPtr(due), pgTimestamptzPtr(completed), created
		out = append(out, ev)
	}
	return out, rows.Err()
}

func (h *Handler) handleCreateApplicationReminder(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.pipelineStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	app, err := h.repo.GetApplication(r.Context(), appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if app == nil {
		httputil.WriteErr(w, http.StatusNotFound, "application not found")
		return
	}
	var body struct {
		Note  string `json:"note"`
		DueAt string `json:"dueAt"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	note := strings.TrimSpace(body.Note)
	if note == "" {
		note = "Follow up on application"
	}
	if utf8.RuneCountInString(note) > 1000 {
		httputil.WriteErr(w, http.StatusBadRequest, "note too long")
		return
	}
	var duePtr *time.Time
	if strings.TrimSpace(body.DueAt) != "" {
		parsed, err := time.Parse(time.RFC3339, strings.TrimSpace(body.DueAt))
		if err != nil {
			if d, derr := time.Parse("2006-01-02", strings.TrimSpace(body.DueAt)); derr == nil {
				parsed = d.Add(9 * time.Hour)
			} else {
				httputil.WriteErr(w, http.StatusBadRequest, "invalid dueAt timestamp")
				return
			}
		}
		// A reminder holds the application open against auto-close, so one
		// set decades out would pin it forever.
		if parsed.After(time.Now().Add(365 * 24 * time.Hour)) {
			httputil.WriteErr(w, http.StatusBadRequest, "Set the reminder within the next year.")
			return
		}
		duePtr = &parsed
	} else {
		defDue := time.Now().UTC().Add(7 * 24 * time.Hour)
		duePtr = &defDue
	}
	ev, err := store.InsertApplicationEvent(r.Context(), appID, p.ID, "reminder", app.Status, app.Status, note, duePtr)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"reminder": ev})
}

func (h *Handler) handleCompleteReminder(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.pipelineStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	updated, err := store.CompleteApplicationReminder(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !updated {
		httputil.WriteErr(w, http.StatusNotFound, "reminder not found or already completed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"completed": true})
}

func (h *Handler) handlePipelineNudges(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.pipelineStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	reminders, err := store.ListDueApplicationReminders(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	stale, err := store.ListStaleApplications(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"reminders":         reminders,
		"staleApplications": stale,
	})
}

// --- #14 Formula-Safe Pipeline CSV & JSON Export ---

// sanitizeCSVCell keeps a spreadsheet from running a cell as a formula: a
// leading = + - @, tab or CR, or one of = + - @ after leading whitespace, is
// escaped. Mail and notes are written by strangers.
func sanitizeCSVCell(s string) string {
	trimmed := strings.TrimLeft(s, " \t\r\n")
	if trimmed == "" {
		return s
	}
	if s[0] == '\t' || s[0] == '\r' || strings.IndexByte("=+-@", trimmed[0]) >= 0 {
		return "'" + s
	}
	return s
}

func (h *Handler) handleExportApplications(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	if status != "" && !applicationStatuses[status] {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid status")
		return
	}
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "" {
		format = "csv"
	}
	if format != "csv" && format != "json" {
		httputil.WriteErr(w, http.StatusBadRequest, "format must be csv or json")
		return
	}
	const exportMaxRows = 10000
	apps, err := h.repo.ExportApplications(r.Context(), p.ID, status, exportMaxRows)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "export failed")
		return
	}
	if format == "json" {
		payload, err := json.MarshalIndent(map[string]any{
			"exportedAt":   time.Now().UTC(),
			"total":        len(apps),
			"applications": apps,
		}, "", "  ")
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "marshal failed")
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="applications.json"`)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(payload)
		return
	}

	var buf bytes.Buffer
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{
		"ID", "Company", "Role Title", "Status", "Apply Method",
		"Location", "Remote", "Salary Min", "Salary Max", "Currency", "Pay Unit",
		"Apply URL", "Applied At", "Updated At", "Notes",
	})
	itoa := func(v *int) string {
		if v == nil {
			return ""
		}
		return strconv.Itoa(*v)
	}
	for _, app := range apps {
		location := app.CapturedLocation
		remote := ""
		sMin, sMax, sCur, sUnit := itoa(app.CompMin), itoa(app.CompMax), app.CompCurrency, app.CompUnit
		applyURL := app.CanonicalURL
		if applyURL == "" {
			applyURL = app.SourceURL
		}
		if app.Job != nil {
			if location == "" {
				location = app.Job.Location
			}
			remote = strconv.FormatBool(app.Job.Remote)
			if sMin == "" && sMax == "" && (app.Job.SalaryMin != nil || app.Job.SalaryMax != nil) {
				sMin, sMax, sCur, sUnit = itoa(app.Job.SalaryMin), itoa(app.Job.SalaryMax), app.Job.SalaryCurrency, "year"
			}
			if applyURL == "" {
				applyURL = app.Job.ApplyURL
			}
		}
		appliedAt := ""
		if app.AppliedAt != nil {
			appliedAt = app.AppliedAt.UTC().Format(time.RFC3339)
		}
		_ = cw.Write([]string{
			sanitizeCSVCell(app.ID),
			sanitizeCSVCell(app.JobCompany),
			sanitizeCSVCell(app.JobTitle),
			sanitizeCSVCell(app.Status),
			sanitizeCSVCell(app.ApplyMethod),
			sanitizeCSVCell(location),
			remote,
			sMin,
			sMax,
			sanitizeCSVCell(sCur),
			sanitizeCSVCell(sUnit),
			sanitizeCSVCell(applyURL),
			appliedAt,
			app.UpdatedAt.UTC().Format(time.RFC3339),
			sanitizeCSVCell(app.Notes),
		})
	}
	cw.Flush()
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="applications.csv"`)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func (r *Repository) InsertApplicationEvent(ctx context.Context, applicationID, profileID, kind, fromStatus, toStatus, note string, dueAt *time.Time) (ApplicationEventDTO, error) {
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return ApplicationEventDTO{}, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ApplicationEventDTO{}, err
	}
	var pgDue pgtype.Timestamptz
	if dueAt != nil {
		pgDue = pgtype.Timestamptz{Time: dueAt.UTC(), Valid: true}
	}
	row, err := r.db.Q.InsertApplicationEvent(ctx, postgres.InsertApplicationEventParams{
		ApplicationID: aid,
		ProfileID:     pid,
		Kind:          kind,
		FromStatus:    fromStatus,
		ToStatus:      toStatus,
		Note:          note,
		DueAt:         pgDue,
	})
	if err != nil {
		return ApplicationEventDTO{}, err
	}
	return ApplicationEventDTO{
		ID:            row.ID,
		ApplicationID: row.ApplicationID,
		Kind:          row.Kind,
		FromStatus:    row.FromStatus,
		ToStatus:      row.ToStatus,
		Note:          row.Note,
		DueAt:         pgTimestamptzPtr(row.DueAt),
		CompletedAt:   pgTimestamptzPtr(row.CompletedAt),
		CreatedAt:     database.PgTimestamptzTime(row.CreatedAt),
	}, nil
}

func (r *Repository) ListApplicationEvents(ctx context.Context, applicationID, profileID string) ([]ApplicationEventDTO, error) {
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListApplicationEvents(ctx, postgres.ListApplicationEventsParams{
		ApplicationID: aid,
		ProfileID:     pid,
	})
	if err != nil {
		return nil, err
	}
	out := make([]ApplicationEventDTO, len(rows))
	for i, row := range rows {
		out[i] = ApplicationEventDTO{
			ID:            row.ID,
			ApplicationID: row.ApplicationID,
			Kind:          row.Kind,
			FromStatus:    row.FromStatus,
			ToStatus:      row.ToStatus,
			Note:          row.Note,
			DueAt:         pgTimestamptzPtr(row.DueAt),
			CompletedAt:   pgTimestamptzPtr(row.CompletedAt),
			CreatedAt:     database.PgTimestamptzTime(row.CreatedAt),
		}
	}
	return out, nil
}

func (r *Repository) CompleteApplicationReminder(ctx context.Context, id, profileID string) (bool, error) {
	rid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.CompleteApplicationReminder(ctx, postgres.CompleteApplicationReminderParams{
		ID:        rid,
		ProfileID: pid,
	})
	return n > 0, err
}

func (r *Repository) ListDueApplicationReminders(ctx context.Context, profileID string) ([]DueReminderDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListDueApplicationReminders(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make([]DueReminderDTO, len(rows))
	for i, row := range rows {
		out[i] = DueReminderDTO{
			ID:                row.EID,
			ApplicationID:     row.EApplicationID,
			Note:              row.Note,
			DueAt:             pgTimestamptzPtr(row.DueAt),
			CreatedAt:         database.PgTimestamptzTime(row.CreatedAt),
			JobTitle:          row.JobTitle,
			JobCompany:        row.JobCompany,
			ApplicationStatus: row.ApplicationStatus,
		}
	}
	return out, nil
}
