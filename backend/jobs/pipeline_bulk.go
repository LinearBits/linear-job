package jobs

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const maxBulkApplications = 50

// BulkApplicationRequest executes an atomic per-item batch mutation across up
// to 50 tracked applications (move_status, add_tag, remove_tag, set_priority,
// snooze, schedule_follow_up, archive, unarchive).
type BulkApplicationRequest struct {
	ApplicationIDs []string `json:"applicationIds"`
	Action         string   `json:"action"`
	Status         string   `json:"status,omitempty"`
	Tag            string   `json:"tag,omitempty"`
	Priority       string   `json:"priority,omitempty"`
	SnoozeDays     int      `json:"snoozeDays,omitempty"`
	FollowUpDays   int      `json:"followUpDays,omitempty"`
	NextAction     string   `json:"nextAction,omitempty"`
}

// BulkApplicationFailure describes one application that could not be updated.
type BulkApplicationFailure struct {
	ID     string `json:"id"`
	Reason string `json:"reason"`
}

// BulkApplicationResponse summarizes outcomes for POST /api/jobs/applications/bulk.
type BulkApplicationResponse struct {
	Action       string                   `json:"action"`
	UpdatedCount int                      `json:"updatedCount"`
	SkippedCount int                      `json:"skippedCount"`
	Applications []Application            `json:"applications"`
	Failures     []BulkApplicationFailure `json:"failures"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "pipeline-bulk",
		Group:       "pipeline",
		Description: "Atomic server-backed bulk triage across up to 50 tracked applications.",
		Workspace:   "pipeline",
		Endpoints:   []string{"POST /api/jobs/applications/bulk"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("POST /api/jobs/applications/bulk", h.handleBulkApplications)
		},
	})
}

func (h *Handler) handleBulkApplications(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireMemberWrite(w, r)
	if !ok {
		return
	}
	var req BulkApplicationRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	action := strings.ToLower(strings.TrimSpace(req.Action))
	if msg := validateBulkApplicationRequest(action, req); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "validation_error", msg)
		return
	}
	ids := uniqueAIApplyIDs(req.ApplicationIDs)
	if len(ids) == 0 || len(ids) > maxBulkApplications {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "validation_error", "Select between 1 and 50 applications.")
		return
	}
	validIDs := make([]string, 0, len(ids))
	failures := []BulkApplicationFailure{}
	for _, id := range ids {
		trimmed := strings.TrimSpace(id)
		if _, err := database.ParseUUID(trimmed); err != nil {
			failures = append(failures, BulkApplicationFailure{ID: trimmed, Reason: "invalid application id"})
			continue
		}
		validIDs = append(validIDs, trimmed)
	}

	existing := map[string]Application{}
	if len(validIDs) > 0 {
		list, err := h.repo.ListApplicationsByIDs(ctx, p.ID, validIDs)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "load failed")
			return
		}
		for _, a := range list {
			existing[a.ID] = a
		}
	}

	now := time.Now().UTC()
	writer := applicationWriter{ProfileID: p.ID, Source: ApplicationChangeSourceWeb}
	updated := make([]Application, 0, len(validIDs))
	for _, id := range validIDs {
		app, found := existing[id]
		if !found {
			failures = append(failures, BulkApplicationFailure{ID: id, Reason: "application not found"})
			continue
		}
		upd, changed := buildBulkApplicationUpdate(action, req, app, now)
		if !changed {
			failures = append(failures, BulkApplicationFailure{ID: id, Reason: "no change required"})
			continue
		}
		saved, err := h.patchApplication(ctx, writer, id, upd)
		if err != nil || saved == nil {
			failures = append(failures, BulkApplicationFailure{ID: id, Reason: bulkUpdateFailure(err)})
			continue
		}
		updated = append(updated, *saved)
	}

	writeNoStoreJSON(w, http.StatusOK, BulkApplicationResponse{
		Action:       action,
		UpdatedCount: len(updated),
		SkippedCount: len(failures),
		Applications: updated,
		Failures:     failures,
	})
}

func bulkUpdateFailure(err error) string {
	var limit *dailyJobLimitError
	switch {
	case err == nil, errors.Is(err, errApplicationStageMissing):
		return "application not found"
	case errors.Is(err, errTentativeReviewRequired):
		return "Review the forwarded application before changing its stage"
	case errors.As(err, &limit):
		return limit.msg
	case errors.Is(err, errApplicationVersionConflict):
		return applicationConflictMessage
	default:
		return "update failed"
	}
}

func validateBulkApplicationRequest(action string, req BulkApplicationRequest) string {
	switch action {
	case "move_status":
		st := strings.ToLower(strings.TrimSpace(req.Status))
		if !applicationStatuses[st] || st == "tentative" {
			return "Pick a valid target status."
		}
	case "add_tag", "remove_tag":
		if strings.TrimSpace(req.Tag) == "" || tooLong(req.Tag, 48) {
			return "Provide a tag between 1 and 48 characters."
		}
	case "set_priority":
		switch strings.ToLower(strings.TrimSpace(req.Priority)) {
		case "high", "medium", "low":
		default:
			return "Priority must be high, medium, or low."
		}
	case "snooze":
		if req.SnoozeDays < 1 || req.SnoozeDays > 90 {
			return "snoozeDays must be between 1 and 90."
		}
	case "schedule_follow_up":
		if req.FollowUpDays < 1 || req.FollowUpDays > 90 {
			return "followUpDays must be between 1 and 90."
		}
	case "clear_snooze", "archive", "unarchive":
	default:
		return "Unsupported bulk action. Use move_status, add_tag, remove_tag, set_priority, snooze, clear_snooze, schedule_follow_up, archive, or unarchive."
	}
	return ""
}

func buildBulkApplicationUpdate(action string, req BulkApplicationRequest, app Application, now time.Time) (ApplicationUpdate, bool) {
	var upd ApplicationUpdate
	switch action {
	case "move_status":
		st := strings.ToLower(strings.TrimSpace(req.Status))
		if app.Status == st {
			return upd, false
		}
		upd.Status = &st
		return upd, true
	case "add_tag":
		tag := clampLen(strings.TrimSpace(req.Tag), 48)
		if containsFold(app.Tags, tag) {
			return upd, false
		}
		next := append(append([]string(nil), app.Tags...), tag)
		upd.Tags = cleanStringList(next, 20)
		upd.SetTags = true
		return upd, true
	case "remove_tag":
		tag := strings.TrimSpace(req.Tag)
		next := make([]string, 0, len(app.Tags))
		removed := false
		for _, existingTag := range app.Tags {
			if strings.EqualFold(existingTag, tag) {
				removed = true
				continue
			}
			next = append(next, existingTag)
		}
		if !removed {
			return upd, false
		}
		upd.Tags = next
		upd.SetTags = true
		return upd, true
	case "set_priority":
		pri := strings.ToLower(strings.TrimSpace(req.Priority))
		if strings.EqualFold(app.Priority, pri) {
			return upd, false
		}
		upd.Priority = &pri
		return upd, true
	case "snooze":
		until := now.AddDate(0, 0, req.SnoozeDays)
		upd.SetSnoozedUntil = true
		upd.SnoozedUntil = &until
		return upd, true
	case "clear_snooze":
		if app.SnoozedUntil == nil {
			return upd, false
		}
		upd.SetSnoozedUntil = true
		upd.SnoozedUntil = nil
		return upd, true
	case "schedule_follow_up":
		due := now.AddDate(0, 0, req.FollowUpDays)
		upd.SetNextFollowUpAt = true
		upd.NextFollowUpAt = &due
		if act := clampLen(strings.TrimSpace(req.NextAction), 200); act != "" {
			upd.NextAction = &act
		}
		return upd, true
	case "archive":
		v := true
		upd.Archived = &v
		return upd, true
	case "unarchive":
		v := false
		upd.Archived = &v
		return upd, true
	}
	return upd, false
}
