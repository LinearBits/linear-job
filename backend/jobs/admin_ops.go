package jobs

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// Operator console endpoints (native jobhub; every route needs
// CanManageJobSources). Crawled catalog/source/moderation endpoints are
// retired in the Zero-Crawl Career OS; operators manage Mail Outbox,
// Employers verification, Extension tokens, AI Providers, and AI Apply pacing.

const (
	defaultAdminPage = 50
	maxAdminPage     = 200

	// forwardStuckAttempts is when an undelivered personal forward counts as a
	// dead letter: its retry delay has reached the multi-hour ceiling.
	forwardStuckAttempts = 6
)

var errAdminNotFound = errors.New("not found")

// registerAdminOps mounts the operator console routes.
func (h *Handler) registerAdminOps(mux access.Router) {
	mux.HandleFunc("GET /api/jobs/admin/kpis", h.handleAdminKPIs)
	mux.HandleFunc("GET /api/jobs/admin/ai-apply/pacing", h.handleAdminGetAIApplyPacing)
	mux.HandleFunc("PUT /api/jobs/admin/ai-apply/pacing", h.audited("jobs.ai_apply.pacing.update", "", h.handleAdminPutAIApplyPacing))
	mux.HandleFunc("POST /api/jobs/admin/ai-apply/pacing/clear-cooldown", h.audited("jobs.ai_apply.pacing.clear_cooldown", "", h.handleAdminClearAIApplyCooldown))
	mux.HandleFunc("GET /api/jobs/admin/outbox", h.handleAdminOutboxList)
	mux.HandleFunc("POST /api/jobs/admin/outbox/{kind}/{id}/retry", h.audited("jobs.outbox.retry", "id", h.handleAdminOutboxRetry))
	mux.HandleFunc("GET /api/jobs/admin/extension-tokens", h.handleAdminExtensionTokens)
	mux.HandleFunc("DELETE /api/jobs/admin/extension-tokens/{id}", h.audited("jobs.extension_token.revoke", "id", h.handleAdminRevokeExtensionToken))
	mux.HandleFunc("GET /api/jobs/admin/employer-verifications", h.handleAdminEmployerVerifications)
}

// adminRepo is the concrete repository the console reads; fakes answer 503.
func (h *Handler) adminRepo(w http.ResponseWriter, r *http.Request) (*Repository, bool) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return nil, false
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return nil, false
	}
	return repo, true
}

func adminPage(r *http.Request) (limit, offset int, ok bool) {
	limit, offset = defaultAdminPage, 0
	q := r.URL.Query()
	if raw := q.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			return 0, 0, false
		}
		limit = min(n, maxAdminPage)
	}
	if raw := q.Get("offset"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 {
			return 0, 0, false
		}
		offset = n
	}
	return limit, offset, true
}

// JobsKPIs is GET /api/jobs/admin/kpis.
type JobsKPIs struct {
	GeneratedAt time.Time `json:"generatedAt"`
	Candidates  struct {
		Applications          int `json:"applications"`
		Applications7d        int `json:"applications7d"`
		Resumes               int `json:"resumes"`
		ActiveExtensionTokens int `json:"activeExtensionTokens"`
	} `json:"candidates"`
	Employers struct {
		Organizations     int `json:"organizations"`
		Verified          int `json:"verified"`
		ManualPending     int `json:"manualPending"`
		PublishedPostings int `json:"publishedPostings"`
		Submissions7d     int `json:"submissions7d"`
	} `json:"employers"`
	Credits struct {
		Spent30d   int `json:"spent30d"`
		Granted30d int `json:"granted30d"`
	} `json:"credits"`
	Outbox struct {
		NotificationPending   int `json:"notificationPending"`
		NotificationDead      int `json:"notificationDead"`
		ForwardPending        int `json:"forwardPending"`
		ForwardStuck          int `json:"forwardStuck"`
		EmailApplyNeedsReview int `json:"emailApplyNeedsReview"`
	} `json:"outbox"`
}

func (h *Handler) handleAdminKPIs(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.adminRepo(w, r)
	if !ok {
		return
	}
	kpis, err := repo.AdminKPIs(r.Context())
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, kpis)
}

// AdminKPIs aggregates the lean Jobs operator dashboard in one round trip.
func (r *Repository) AdminKPIs(ctx context.Context) (JobsKPIs, error) {
	var k JobsKPIs
	k.GeneratedAt = time.Now().UTC()
	err := r.db.Pool().QueryRow(ctx, `
select
  (select count(*) from linear_job.jobtrace_applications)::int,
  (select count(*) from linear_job.jobtrace_applications where created_at >= now() - interval '7 days')::int,
  (select count(*) from linear_job.resumes where deleted_at is null)::int,
  (select count(*) from linear_job.jobtrace_extension_tokens where revoked_at is null and expires_at > now())::int,
  (select count(*) from linear_job.employer_organizations)::int,
  (select count(*) from linear_job.employer_organizations where verification_status in ('verified', 'manual_verified'))::int,
  (select count(*) from linear_job.employer_organizations where verification_status = 'manual_pending')::int,
  (select count(*) from linear_job.employer_job_postings where status = 'published')::int,
  (select count(*) from linear_job.employer_application_submissions where submitted_at >= now() - interval '7 days')::int,
  (select coalesce(-sum(delta) filter (where delta < 0), 0) from linear_job.jobtrace_credit_ledger where created_at >= now() - interval '30 days')::int,
  (select coalesce(sum(delta) filter (where delta > 0), 0) from linear_job.jobtrace_credit_ledger where created_at >= now() - interval '30 days')::int,
  (select count(*) from linear_job.notification_email_outbox where delivered_at is null and dead_lettered_at is null and suppressed_at is null)::int,
  (select count(*) from linear_job.notification_email_outbox where dead_lettered_at is not null)::int,
  (select count(*) from linear_job.jobtrace_email_forward_outbox where delivered_at is null)::int,
  (select count(*) from linear_job.jobtrace_email_forward_outbox where delivered_at is null and attempts >= $1)::int,
  (select count(*) from linear_job.jobtrace_email_apply_operations where state = 'needs_review' and completed_at is null)::int`,
		forwardStuckAttempts,
	).Scan(
		&k.Candidates.Applications, &k.Candidates.Applications7d, &k.Candidates.Resumes,
		&k.Candidates.ActiveExtensionTokens,
		&k.Employers.Organizations, &k.Employers.Verified, &k.Employers.ManualPending,
		&k.Employers.PublishedPostings, &k.Employers.Submissions7d,
		&k.Credits.Spent30d, &k.Credits.Granted30d,
		&k.Outbox.NotificationPending, &k.Outbox.NotificationDead,
		&k.Outbox.ForwardPending, &k.Outbox.ForwardStuck, &k.Outbox.EmailApplyNeedsReview,
	)
	if err != nil {
		return JobsKPIs{}, fmt.Errorf("jobs kpis: %w", err)
	}
	return k, nil
}

const (
	outboxNotification = "notification"
	outboxForward      = "forward"
	outboxEmailApply   = "email_apply"
)

// AdminExtensionToken is one Job Companion connection, never its secret.
type AdminExtensionToken struct {
	ID          string     `json:"id"`
	ProfileID   string     `json:"profileId"`
	Email       string     `json:"email"`
	Name        string     `json:"name"`
	TokenPrefix string     `json:"tokenPrefix"`
	LastUsedAt  *time.Time `json:"lastUsedAt,omitempty"`
	ExpiresAt   time.Time  `json:"expiresAt"`
	RevokedAt   *time.Time `json:"revokedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
}

func (h *Handler) handleAdminExtensionTokens(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.adminRepo(w, r)
	if !ok {
		return
	}
	limit, offset, ok := adminPage(r)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid limit/offset")
		return
	}
	profileID := strings.TrimSpace(r.URL.Query().Get("profileId"))
	if profileID != "" {
		if _, err := database.ParseUUID(profileID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid profileId")
			return
		}
	}
	active := r.URL.Query().Get("active") != "false"
	q := clampLen(strings.TrimSpace(r.URL.Query().Get("q")), 120)
	tokens, total, err := repo.ListExtensionTokensForAdminFiltered(r.Context(), profileID, q, active, limit, offset)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"tokens": tokens, "total": total, "limit": limit, "offset": offset})
}

// ListExtensionTokensForAdmin pages extension connections, newest first.
func (r *Repository) ListExtensionTokensForAdmin(ctx context.Context, profileID string, activeOnly bool, limit, offset int) ([]AdminExtensionToken, int, error) {
	return r.ListExtensionTokensForAdminFiltered(ctx, profileID, "", activeOnly, limit, offset)
}

func (h *Handler) handleAdminRevokeExtensionToken(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.adminRepo(w, r)
	if !ok {
		return
	}
	id, valid := database.ResourceUUID(r.PathValue("id"))
	if !valid {
		httputil.WriteErr(w, http.StatusNotFound, "connection not found")
		return
	}
	tag, err := repo.db.Pool().Exec(r.Context(), `
update linear_job.jobtrace_extension_tokens set revoked_at = now()
where id = $1::uuid and revoked_at is null`, id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "revoke failed")
		return
	}
	if tag.RowsAffected() == 0 {
		httputil.WriteErr(w, http.StatusNotFound, "connection not found or already revoked")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// PendingVerification is an employer waiting for manual verification.
type PendingVerification struct {
	OrganizationID string    `json:"organizationId"`
	Name           string    `json:"name"`
	ClaimedDomain  string    `json:"claimedDomain"`
	Status         string    `json:"status"`
	UpdatedAt      time.Time `json:"updatedAt"`
}

func (h *Handler) handleAdminEmployerVerifications(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.adminRepo(w, r)
	if !ok {
		return
	}
	rows, err := repo.db.Pool().Query(r.Context(), `
select id::text, name, claimed_domain, verification_status, updated_at
from linear_job.employer_organizations
where verification_status = 'manual_pending'
order by updated_at
limit 200`)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	defer rows.Close()
	out := []PendingVerification{}
	for rows.Next() {
		var v PendingVerification
		if err := rows.Scan(&v.OrganizationID, &v.Name, &v.ClaimedDomain, &v.Status, &v.UpdatedAt); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		out = append(out, v)
	}
	if err := rows.Err(); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"organizations": out})
}
