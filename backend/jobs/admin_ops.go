package jobs

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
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
	mux.HandleFunc("POST /api/jobs/admin/outbox/email_apply/repair-canceled-retrying", h.audited("jobs.outbox.repair_canceled_email_apply", "", h.handleAdminRepairCanceledEmailApplies))
	mux.HandleFunc("POST /api/jobs/admin/outbox/{kind}/{id}/retry", h.audited("jobs.outbox.retry", "id", h.handleAdminOutboxRetry))
	mux.HandleFunc("GET /api/jobs/admin/extension-tokens", h.handleAdminExtensionTokens)
	mux.HandleFunc("DELETE /api/jobs/admin/extension-tokens/{id}", h.audited("jobs.extension_token.revoke", "id", h.handleAdminRevokeExtensionToken))
	mux.HandleFunc("GET /api/jobs/admin/employer-verifications", h.handleAdminEmployerVerifications)
}

// adminOpsStore is the data interface backing the operator console; fakes answer 503.
type adminOpsStore interface {
	AdminKPIs(ctx context.Context) (JobsKPIs, error)
	ListExtensionTokensForAdminFiltered(ctx context.Context, profileID, q string, activeOnly bool, limit, offset int) ([]AdminExtensionToken, int, error)
	RevokeExtensionTokenForAdmin(ctx context.Context, id pgtype.UUID) (bool, error)
	ListPendingEmployerVerifications(ctx context.Context, limit, offset int) ([]PendingVerification, int, error)
	ListOutboxDeadLettersByState(ctx context.Context, kind, state string, limit, offset int) ([]OutboxItem, int, error)
	RetryOutboxItem(ctx context.Context, kind, id string) error
}

func (h *Handler) adminStore(w http.ResponseWriter, r *http.Request) (adminOpsStore, bool) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return nil, false
	}
	store := h.storesView().adminOpsStore
	ok := store != nil
	if !ok || (isDBChecked(h.repo) && !storeHasDB(h.repo)) {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return nil, false
	}
	return store, true
}

func isDBChecked(repo Store) bool {
	_, ok := repo.(dbHealthChecker)
	return ok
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
	AIApply struct {
		Queued          int `json:"queued"`
		Running         int `json:"running"`
		NeedsUser       int `json:"needsUser"`
		Failed24h       int `json:"failed24h"`
		Submitted24h    int `json:"submitted24h"`
		ActiveCooldowns int `json:"activeCooldowns"`
	} `json:"aiApply"`
}

func (h *Handler) handleAdminKPIs(w http.ResponseWriter, r *http.Request) {
	store, ok := h.adminStore(w, r)
	if !ok {
		return
	}
	kpis, err := store.AdminKPIs(r.Context())
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, kpis)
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
	store, ok := h.adminStore(w, r)
	if !ok {
		return
	}
	limit, offset, ok := adminPage(r)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid limit/offset")
		return
	}
	profileID := strings.TrimSpace(r.URL.Query().Get("profileId"))
	if profileID != "" {
		if _, err := database.ParseUUID(profileID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid profileId")
			return
		}
	}
	active := r.URL.Query().Get("active") != "false"
	q := clampLen(strings.TrimSpace(r.URL.Query().Get("q")), 120)
	tokens, total, err := store.ListExtensionTokensForAdminFiltered(r.Context(), profileID, q, active, limit, offset)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"tokens": tokens, "total": total, "limit": limit, "offset": offset})
}

// ListExtensionTokensForAdmin pages extension connections, newest first.
func (r *Repository) ListExtensionTokensForAdmin(ctx context.Context, profileID string, activeOnly bool, limit, offset int) ([]AdminExtensionToken, int, error) {
	return r.ListExtensionTokensForAdminFiltered(ctx, profileID, "", activeOnly, limit, offset)
}

func (h *Handler) handleAdminRevokeExtensionToken(w http.ResponseWriter, r *http.Request) {
	store, ok := h.adminStore(w, r)
	if !ok {
		return
	}
	id, valid := database.ResourceUUID(r.PathValue("id"))
	if !valid {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "connection not found")
		return
	}
	revoked, err := store.RevokeExtensionTokenForAdmin(r.Context(), id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "revoke failed")
		return
	}
	if !revoked {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "connection not found or already revoked")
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
	store, ok := h.adminStore(w, r)
	if !ok {
		return
	}
	limit, offset, ok := adminPage(r)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid limit/offset")
		return
	}
	out, total, err := store.ListPendingEmployerVerifications(r.Context(), limit, offset)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"organizations": out, "total": total, "limit": limit, "offset": offset})
}
