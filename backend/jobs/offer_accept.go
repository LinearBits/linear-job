package jobs

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// ResumeApplicationStat summarizes pipeline conversion metrics for one résumé
// version across the candidate's entire history.
type ResumeApplicationStat struct {
	ResumeID      string  `json:"resumeId"`
	Total         int     `json:"total"`
	Saved         int     `json:"saved"`
	Applied       int     `json:"applied"`
	Interviewing  int     `json:"interviewing"`
	Offer         int     `json:"offer"`
	Accepted      int     `json:"accepted"`
	Rejected      int     `json:"rejected"`
	Withdrawn     int     `json:"withdrawn"`
	NoResponse    int     `json:"noResponse"`
	Submitted     int     `json:"submitted"`
	ResponseRate  float64 `json:"responseRate"`
	InterviewRate float64 `json:"interviewRate"`
}

type offerLifecycleStore interface {
	AcceptOffer(ctx context.Context, profileID, applicationID string, acceptedAt time.Time, notes *string, withdrawOthers bool) (offerAcceptance, error)
	ListResumeApplicationStats(ctx context.Context, profileID string) ([]ResumeApplicationStat, error)
}

// offerAcceptance is what one accept-offer transaction changed: the stage
// the accepted application left, and the other open applications withdrawn
// with it, grouped by the stage each left.
type offerAcceptance struct {
	PreviousStatus string
	Withdrawn      map[string][]string
	CanceledRuns   int
}

func (a offerAcceptance) withdrawnIDs() []string {
	ids := []string{}
	for _, group := range a.Withdrawn {
		ids = append(ids, group...)
	}
	sort.Strings(ids)
	return ids
}

var (
	errOfferNotAcceptable = errors.New("only an active application can accept an offer")
	errOfferMissing       = errors.New("application not found")
)

// handleAcceptOffer completes the end-to-end job search journey: marks an
// application as accepted (hired), optionally pauses AI Apply and cancels
// pending queued runs, and optionally withdraws remaining open applications.
func (h *Handler) handleAcceptOffer(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	appID := r.PathValue("id")
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
		return
	}
	lifecycle := h.storesView().offerLifecycleStore
	ok = lifecycle != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	app, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "application lookup failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	}
	var body struct {
		AcceptedAt        string  `json:"acceptedAt"`
		PauseAIApply      *bool   `json:"pauseAIApply"`
		WithdrawOtherOpen bool    `json:"withdrawOtherOpen"`
		Notes             *string `json:"notes"`
	}
	if !decodeOptionalJSONBody(w, r, &body) {
		return
	}
	acceptedAt := time.Now().UTC()
	if raw := strings.TrimSpace(body.AcceptedAt); raw != "" {
		parsed, perr := time.Parse(time.RFC3339, raw)
		if perr != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "acceptedAt must be an RFC 3339 time")
			return
		}
		if !plausiblePastDate(parsed) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "acceptedAt must be a past date")
			return
		}
		acceptedAt = parsed.UTC()
	}
	pauseAI := true
	if body.PauseAIApply != nil {
		pauseAI = *body.PauseAIApply
	}
	var cleanNotes *string
	if body.Notes != nil {
		trimmed := clampLen(strings.TrimSpace(*body.Notes), maxCoverLetterLen)
		cleanNotes = &trimmed
	}

	accepted, err := lifecycle.AcceptOffer(ctx, p.ID, appID, acceptedAt, cleanNotes, body.WithdrawOtherOpen)
	switch {
	case errors.Is(err, errOfferMissing):
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	case errors.Is(err, errOfferNotAcceptable):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
		return
	case err != nil:
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "failed to accept offer")
		return
	}
	h.recordApplicationStageEvent(ctx, appID, p.ID, "milestone", accepted.PreviousStatus, "accepted", "Accepted offer")
	note := "Withdrawn after accepting an offer"
	if company := strings.TrimSpace(app.JobCompany); company != "" {
		note += " at " + company
	}
	for from, ids := range accepted.Withdrawn {
		h.recordApplicationStageEventsBatch(ctx, ids, p.ID, "stage_change", from, "withdrawn", note)
	}

	aiPaused := false
	canceledRuns := accepted.CanceledRuns
	if pauseAI {
		if store := h.storesView().aiApplyStore; store != nil {
			settings, serr := store.GetAIApplySettings(ctx, p.ID)
			if serr != nil {
				slog.WarnContext(r.Context(), "jobs: accept-offer load AI Apply settings failed", "profile", p.ID, "error", serr)
			} else if settings.Enabled {
				settings.Enabled = false
				if _, uerr := store.UpsertAIApplySettings(ctx, p.ID, settings); uerr != nil {
					slog.WarnContext(r.Context(), "jobs: accept-offer pause AI Apply failed", "profile", p.ID, "error", uerr)
				} else {
					aiPaused = true
				}
			}
		}
		if credStore, ok := h.aiApplyCredentialsStore(); ok {
			if n, cerr := credStore.CancelOpenAIApplyRuns(ctx, p.ID, "Offer accepted"); cerr != nil {
				slog.WarnContext(r.Context(), "jobs: accept-offer cancel open runs failed", "profile", p.ID, "error", cerr)
			} else {
				canceledRuns += n
			}
		}
		if prefs, perr := h.repo.GetApplyPreferences(ctx, p.ID); perr != nil {
			slog.WarnContext(r.Context(), "jobs: accept-offer load preferences failed", "profile", p.ID, "error", perr)
		} else if prefs.AutopilotEnabled {
			if _, perr := h.patchApplyPreferences(ctx, p.ID, ApplyPreferences{AutopilotEnabled: false}, []string{"autopilotEnabled"}); perr != nil {
				slog.WarnContext(r.Context(), "jobs: accept-offer pause autopilot failed", "profile", p.ID, "error", perr)
			}
		}
	}

	withdrawnIDs := accepted.withdrawnIDs()
	h.PublishApplicationChange(ctx, p.ID, appID, ApplicationChangeSourceWeb)
	for _, wid := range withdrawnIDs {
		h.PublishApplicationChange(ctx, p.ID, wid, ApplicationChangeSourceWeb)
	}
	updated, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil || updated == nil {
		updated = app
		updated.Status = "accepted"
	}
	h.attachApplicationFits(ctx, p.ID, []*Application{updated})
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"application":    updated,
		"acceptedAt":     acceptedAt,
		"aiApplyPaused":  aiPaused,
		"canceledRuns":   canceledRuns,
		"withdrawnCount": len(withdrawnIDs),
		"withdrawnIds":   withdrawnIDs,
	})
}

type batchApplicationEventsStore interface {
	InsertApplicationEventsBatch(ctx context.Context, applicationIDs []string, profileID, kind, fromStatus, toStatus, note string) error
}

func (h *Handler) recordApplicationStageEventsBatch(ctx context.Context, appIDs []string, profileID, kind, fromStatus, toStatus, note string) {
	if len(appIDs) == 0 || strings.TrimSpace(profileID) == "" {
		return
	}
	if batchStore := h.storesView().batchApplicationEventsStore; batchStore != nil {
		if err := batchStore.InsertApplicationEventsBatch(ctx, appIDs, profileID, kind, fromStatus, toStatus, note); err != nil {
			slog.DebugContext(ctx, "jobs: batch record application timeline events failed", "count", len(appIDs), "error", err)
		}
		return
	}
	for _, id := range appIDs {
		h.recordApplicationStageEvent(ctx, id, profileID, kind, fromStatus, toStatus, note)
	}
}

// handleResumeApplicationStats returns per-résumé pipeline performance stats.
func (h *Handler) handleResumeApplicationStats(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	lifecycle := h.storesView().offerLifecycleStore
	ok = lifecycle != nil
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"stats": []ResumeApplicationStat{}})
		return
	}
	stats, err := lifecycle.ListResumeApplicationStats(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "resume stats failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"stats": stats})
}

// handleApplicationPortal resolves the employer portal account (and shared
// credential summary) associated with one tracked application so Application
// Detail and Inbox can link straight into the employer portal with credentials.
func (h *Handler) handleApplicationPortal(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	appID := r.PathValue("id")
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
		return
	}
	app, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "application lookup failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	}

	jobApplyURL := ""
	if app.Job != nil {
		jobApplyURL = app.Job.ApplyURL
	}
	portalURL := firstNonBlank(jobApplyURL, app.CanonicalURL, app.SourceURL)
	if portalURL == "" && app.JobID != "" {
		if job, jerr := h.repo.GetJob(ctx, app.JobID); jerr == nil && job != nil {
			portalURL = job.ApplyURL
		}
	}
	provider := firstNonBlank(app.ATSProvider, detectApplyATS(portalURL, ""))
	siteKey := ""
	if portalURL != "" {
		siteKey = aiApplySiteKey(portalURL, provider)
	}

	siteKey, portalAccount := h.findSiteAccountForPortal(ctx, p.ID, siteKey, appID, app.JobCompany)
	_, identity := h.buildPortalIdentity(ctx, p.ID, p.DisplayName, p.Email)

	siteLabel := ""
	if portalAccount != nil && portalAccount.SiteLabel != "" {
		siteLabel = portalAccount.SiteLabel
	} else if app.JobCompany != "" || provider != "" {
		siteLabel = aiApplySiteLabel(app.JobCompany, provider)
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"siteKey":       siteKey,
		"siteLabel":     siteLabel,
		"portalUrl":     stripQuery(safeApplyURL(portalURL)),
		"atsProvider":   provider,
		"portalAccount": portalAccount,
		"defaultCredentials": map[string]any{
			"email":              identity.Email,
			"username":           identity.Username,
			"hasCustomPassword":  identity.HasCustomPassword,
			"sharedPasswordWeak": identity.SharedPasswordWeak,
			"secretsReady":       identity.SecretsReady,
		},
	})
}
