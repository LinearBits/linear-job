package jobs

import (
	"context"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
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

// AcceptOffer marks the application accepted and, when asked, withdraws the
// other open ones, in one transaction under the row lock: a concurrent stage
// change cannot slip between the check and the write.
func (r *Repository) AcceptOffer(ctx context.Context, profileID, applicationID string, acceptedAt time.Time, notes *string, withdrawOthers bool) (offerAcceptance, error) {
	out := offerAcceptance{Withdrawn: map[string][]string{}}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return out, err
	}
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return out, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := tx.QueryRow(ctx, `select status from linear_job.jobtrace_applications where id=$1 and profile_id=$2 for update`, aid, pid).Scan(&out.PreviousStatus); err != nil {
		if database.IsNoRows(err) {
			return out, errOfferMissing
		}
		return out, err
	}
	switch out.PreviousStatus {
	case "tentative", "withdrawn", "rejected":
		return out, errOfferNotAcceptable
	}
	var noteVal any
	if notes != nil {
		noteVal = *notes
	}
	if _, err := tx.Exec(ctx, `
update linear_job.jobtrace_applications
set status = 'accepted',
    accepted_at = $3,
    notes = coalesce($4, notes),
    updated_at = now()
where id = $1 and profile_id = $2`, aid, pid, acceptedAt.UTC(), noteVal); err != nil {
		return out, err
	}
	if withdrawOthers {
		rows, err := tx.Query(ctx, `
with open as (
  select id, status from linear_job.jobtrace_applications
  where profile_id = $1 and id <> $2 and status in ('saved', 'applied', 'interviewing')
  for update
)
update linear_job.jobtrace_applications a
set status = 'withdrawn', updated_at = now()
from open
where a.id = open.id
returning a.id::text, open.status`, pid, aid)
		if err != nil {
			return out, err
		}
		for rows.Next() {
			var id, from string
			if err := rows.Scan(&id, &from); err != nil {
				rows.Close()
				return out, err
			}
			out.Withdrawn[from] = append(out.Withdrawn[from], id)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return out, err
		}
	}
	return out, tx.Commit(ctx)
}

func (r *Repository) ListResumeApplicationStats(ctx context.Context, profileID string) ([]ResumeApplicationStat, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  coalesce(resume_id::text, '') as resume_id,
  count(*)::int as total,
  count(*) filter (where status = 'saved')::int as saved,
  count(*) filter (where status = 'applied')::int as applied,
  count(*) filter (where status = 'interviewing')::int as interviewing,
  count(*) filter (where status = 'offer')::int as offer,
  count(*) filter (where status = 'accepted')::int as accepted,
  count(*) filter (where status = 'rejected')::int as rejected,
  count(*) filter (where status = 'withdrawn')::int as withdrawn,
  count(*) filter (where status = 'no_response')::int as no_response
from linear_job.jobtrace_applications
where profile_id = $1
  and status <> 'tentative'
  and resume_id is not null
group by resume_id
order by count(*) desc`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ResumeApplicationStat{}
	for rows.Next() {
		var s ResumeApplicationStat
		if err := rows.Scan(&s.ResumeID, &s.Total, &s.Saved, &s.Applied, &s.Interviewing, &s.Offer, &s.Accepted, &s.Rejected, &s.Withdrawn, &s.NoResponse); err != nil {
			return nil, err
		}
		s.Submitted = s.Applied + s.Interviewing + s.Offer + s.Accepted + s.Rejected + s.Withdrawn + s.NoResponse
		if s.Submitted > 0 {
			responded := s.Interviewing + s.Offer + s.Accepted + s.Rejected
			interviews := s.Interviewing + s.Offer + s.Accepted
			s.ResponseRate = math.Round((float64(responded)/float64(s.Submitted))*1000) / 10
			s.InterviewRate = math.Round((float64(interviews)/float64(s.Submitted))*1000) / 10
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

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
		httputil.WriteErr(w, http.StatusBadRequest, "invalid application id")
		return
	}
	lifecycle, ok := h.repo.(offerLifecycleStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	app, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "application lookup failed")
		return
	}
	if app == nil {
		httputil.WriteErr(w, http.StatusNotFound, "application not found")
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
			httputil.WriteErr(w, http.StatusBadRequest, "acceptedAt must be an RFC 3339 time")
			return
		}
		if !plausiblePastDate(parsed) {
			httputil.WriteErr(w, http.StatusBadRequest, "acceptedAt must be a past date")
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
		httputil.WriteErr(w, http.StatusNotFound, "application not found")
		return
	case errors.Is(err, errOfferNotAcceptable):
		httputil.WriteErr(w, http.StatusConflict, err.Error())
		return
	case err != nil:
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "failed to accept offer")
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
	canceledRuns := 0
	if pauseAI {
		if store, ok := h.repo.(aiApplyStore); ok {
			if settings, serr := store.GetAIApplySettings(ctx, p.ID); serr == nil && settings.Enabled {
				settings.Enabled = false
				if _, uerr := store.UpsertAIApplySettings(ctx, p.ID, settings); uerr == nil {
					aiPaused = true
				}
			}
		}
		if credStore, ok := h.aiApplyCredentialsStore(); ok {
			if n, cerr := credStore.CancelOpenAIApplyRuns(ctx, p.ID, "Offer accepted"); cerr == nil {
				canceledRuns = n
			} else {
				slog.Warn("jobs: accept-offer cancel open runs failed", "profile", p.ID, "error", cerr)
			}
		}
		if prefs, perr := h.repo.GetApplyPreferences(ctx, p.ID); perr != nil {
			slog.Warn("jobs: accept-offer load preferences failed", "profile", p.ID, "error", perr)
		} else if prefs.AutopilotEnabled {
			if _, perr := h.patchApplyPreferences(ctx, p.ID, ApplyPreferences{AutopilotEnabled: false}, []string{"autopilotEnabled"}); perr != nil {
				slog.Warn("jobs: accept-offer pause autopilot failed", "profile", p.ID, "error", perr)
			}
		}
		if runStore, ok := h.repo.(autopilotRunStore); ok {
			if perr := runStore.SetAutopilotRunPaused(ctx, p.ID, true); perr != nil {
				slog.Warn("jobs: accept-offer pause autopilot run failed", "profile", p.ID, "error", perr)
			}
		}
	}

	withdrawnIDs := accepted.withdrawnIDs()
	updated, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil || updated == nil {
		updated = app
		updated.Status = "accepted"
	}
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
	if batchStore, ok := h.repo.(batchApplicationEventsStore); ok {
		if err := batchStore.InsertApplicationEventsBatch(ctx, appIDs, profileID, kind, fromStatus, toStatus, note); err != nil {
			slog.Debug("jobs: batch record application timeline events failed", "count", len(appIDs), "error", err)
		}
		return
	}
	for _, id := range appIDs {
		h.recordApplicationStageEvent(ctx, id, profileID, kind, fromStatus, toStatus, note)
	}
}

func (r *Repository) InsertApplicationEventsBatch(ctx context.Context, applicationIDs []string, profileID, kind, fromStatus, toStatus, note string) error {
	if len(applicationIDs) == 0 {
		return nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	uids, err := database.ParseUUIDs(applicationIDs)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_application_events
  (application_id, profile_id, kind, from_status, to_status, note, due_at)
select app_id, $2::uuid, $3, $4, $5, $6, null
from unnest($1::uuid[]) as app_id`, uids, pid, kind, fromStatus, toStatus, note)
	return err
}

// handleResumeApplicationStats returns per-résumé pipeline performance stats.
func (h *Handler) handleResumeApplicationStats(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	lifecycle, ok := h.repo.(offerLifecycleStore)
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"stats": []ResumeApplicationStat{}})
		return
	}
	stats, err := lifecycle.ListResumeApplicationStats(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "resume stats failed")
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
		httputil.WriteErr(w, http.StatusBadRequest, "invalid application id")
		return
	}
	app, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "application lookup failed")
		return
	}
	if app == nil {
		httputil.WriteErr(w, http.StatusNotFound, "application not found")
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

	var portalAccount *SiteAccount
	if store, ok := h.repo.(aiApplyStore); ok {
		if siteKey != "" {
			if acct, aerr := store.GetSiteAccountByKey(ctx, p.ID, siteKey); aerr == nil && acct != nil {
				portalAccount = acct
			}
		}
		if portalAccount == nil {
			if run, rerr := store.GetOpenAIApplyRunForApplication(ctx, p.ID, appID); rerr == nil && run != nil && run.SiteKey != "" {
				siteKey = run.SiteKey
				if acct, aerr := store.GetSiteAccountByKey(ctx, p.ID, run.SiteKey); aerr == nil && acct != nil {
					portalAccount = acct
				}
			}
		}
		if portalAccount == nil && app.JobCompany != "" {
			// Match by company name in siteLabel if URL differed from redirected portal host.
			if all, lerr := store.ListSiteAccounts(ctx, p.ID); lerr == nil {
				needle := strings.ToLower(strings.TrimSpace(app.JobCompany))
				for i := range all {
					if needle != "" && strings.Contains(strings.ToLower(all[i].SiteLabel), needle) {
						portalAccount = &all[i]
						if siteKey == "" {
							siteKey = all[i].SiteKey
						}
						break
					}
				}
			}
		}
	}

	vault, _ := h.ensureApplyInbox(ctx, p.ID)
	defaultUsername := ""
	hasCustomPassword := false
	if credStore, ok := h.aiApplyCredentialsStore(); ok {
		if rec, cerr := credStore.GetAIApplyCredentials(ctx, p.ID); cerr == nil {
			defaultUsername = rec.Username
			hasCustomPassword = len(rec.PasswordEnc) > 0
		}
	}
	if defaultUsername == "" {
		if store, ok := h.repo.(aiApplyStore); ok {
			defaultUsername, _ = h.aiApplySiteUsername(ctx, store, p.ID, firstNonBlank(vault.FullName, p.DisplayName))
		}
	}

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
			"email":             vault.ApplyInboxAddress,
			"username":          defaultUsername,
			"hasCustomPassword": hasCustomPassword,
			"secretsReady":      sharedcrypto.SecretsEncryptionConfigured(),
		},
	})
}
