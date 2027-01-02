package jobs

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/telemetry"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const emailApplyReviewPageLimit = 50
const emailApplyReviewMaxLimit = 200

func emailApplyReviewLimit(raw string) (int, error) {
	if raw == "" {
		return emailApplyReviewPageLimit, nil
	}
	limit, err := strconv.Atoi(raw)
	if err != nil || limit < 1 || limit > emailApplyReviewMaxLimit {
		return 0, errors.New("invalid email review limit")
	}
	return limit, nil
}

func (h *Handler) handleListEmailApplyReviews(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	limit, err := emailApplyReviewLimit(r.URL.Query().Get("limit"))
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	beforeAtText := r.URL.Query().Get("beforeAt")
	beforeID := r.URL.Query().Get("beforeId")
	if (beforeAtText == "") != (beforeID == "") {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid email review cursor")
		return
	}
	var beforeAt *time.Time
	if beforeAtText != "" {
		parsed, err := time.Parse(time.RFC3339Nano, beforeAtText)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid email review cursor")
			return
		}
		if _, err := database.ParseUUID(beforeID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid email review cursor")
			return
		}
		beforeAt = &parsed
	}
	reviews, err := h.repo.ListEmailApplyReviews(r.Context(), p.ID, beforeAt, beforeID, limit+1)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "email reviews query failed")
		return
	}
	hasMore := len(reviews) > limit
	if hasMore {
		reviews = reviews[:limit]
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"reviews": reviews, "hasMore": hasMore})
}

func (h *Handler) handleResolveEmailApply(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	operationID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(operationID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid operation id")
		return
	}
	var body struct {
		Resolution string `json:"resolution"`
		ProviderID string `json:"providerId"`
		Note       string `json:"note"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.Resolution = strings.TrimSpace(body.Resolution)
	body.Note = strings.TrimSpace(body.Note)
	if body.Resolution != EmailApplyConfirmedSent && body.Resolution != EmailApplyConfirmedNotSent {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resolution must be confirmed_sent or confirmed_not_sent")
		return
	}
	if body.Note == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resolution note is required")
		return
	}
	result, err := h.repo.ResolveEmailApply(r.Context(), EmailApplyResolutionInput{
		OperationID: operationID, ActorID: p.ID, ActorIsAdmin: p.CanManageJobSources(),
		Resolution: body.Resolution, ProviderID: body.ProviderID, Note: body.Note,
	})
	if err != nil {
		switch {
		case errors.Is(err, ErrEmailApplyResolutionNotFound):
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "email apply operation not found")
		case errors.Is(err, ErrEmailApplyResolutionForbidden):
			httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "email apply operation is not owned by this profile")
		case errors.Is(err, ErrEmailApplyResolutionConflict):
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
		default:
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not resolve email apply operation")
		}
		return
	}
	telemetry.Event(
		r.Context(), "application.email.review_resolved",
		"actorProfileId", p.ID, "applicationId", result.ApplicationID,
		"operationId", result.OperationID, "resolution", result.Resolution,
		"actorWasAdmin", p.CanManageJobSources(), "alreadyResolved", result.AlreadyResolved,
	)
	httputil.WriteJSON(w, http.StatusOK, result)
}
