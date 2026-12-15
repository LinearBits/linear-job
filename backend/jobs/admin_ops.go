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
	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// Operator console endpoints (native jobhub; every route needs
// CanManageJobSources). They read and repair the Jobs data Learn serves.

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
	mux.HandleFunc("GET /api/jobs/admin/moderation", h.handleAdminModerationList)
	mux.HandleFunc("POST /api/jobs/admin/moderation/{jobId}/restore", h.audited("jobs.moderation.restore", "jobId", h.handleAdminModerationRestore))
	mux.HandleFunc("POST /api/jobs/admin/moderation/{jobId}/hide", h.audited("jobs.moderation.hide", "jobId", h.handleAdminModerationHide))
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
	Catalog     struct {
		Boards            int      `json:"boards"`
		PollEnabledBoards int      `json:"pollEnabledBoards"`
		PollFailedBoards  int      `json:"pollFailedBoards"`
		VisibleJobs       int      `json:"visibleJobs"`
		NewJobs24h        int      `json:"newJobs24h"`
		HiddenNotIT       int      `json:"hiddenNotIT"`
		HiddenByOperator  int      `json:"hiddenByOperator"`
		KeptByOperator    int      `json:"keptByOperator"`
		Unclassified      int      `json:"unclassified"`
		PollStaleMinutes  *float64 `json:"pollStaleMinutes"`
	} `json:"catalog"`
	ByRole     map[string]int `json:"byRole"`
	Candidates struct {
		Applications          int `json:"applications"`
		Applications7d        int `json:"applications7d"`
		Resumes               int `json:"resumes"`
		SavedSearches         int `json:"savedSearches"`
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

// AdminKPIs aggregates the Jobs operator dashboard in one round trip plus the
// role split.
func (r *Repository) AdminKPIs(ctx context.Context) (JobsKPIs, error) {
	var k JobsKPIs
	k.GeneratedAt = time.Now().UTC()
	err := r.db.Pool().QueryRow(ctx, `
select
  (select count(*) from linear_job.jobtrace_companies)::int,
  (select count(*) from linear_job.jobtrace_companies where poll_enabled)::int,
  (select count(*) from linear_job.jobtrace_companies where poll_enabled and last_poll_status = 'error')::int,
  (`+CountVisibleJobsSQL+`)::int,
  (select count(*) from linear_job.jobtrace_jobs where not hidden and first_seen_at >= now() - interval '24 hours')::int,
  (select count(*) from linear_job.jobtrace_jobs where hidden and moderation_reason = $1)::int,
  (select count(*) from linear_job.jobtrace_jobs where hidden and moderation_reason = $2)::int,
  (select count(*) from linear_job.jobtrace_jobs where moderation_reason = $3)::int,
  (select count(*) from linear_job.jobtrace_jobs where not hidden and role_category = '')::int,
  (select extract(epoch from (now() - max(last_polled_at))) / 60 from linear_job.jobtrace_companies where poll_enabled)::float8,
  (select count(*) from linear_job.jobtrace_applications)::int,
  (select count(*) from linear_job.jobtrace_applications where created_at >= now() - interval '7 days')::int,
  (select count(*) from linear_job.resumes where deleted_at is null)::int,
  (select count(*) from linear_job.jobtrace_saved_searches)::int,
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
  (select count(*) from linear_job.jobtrace_email_forward_outbox where delivered_at is null and attempts >= $4)::int,
  (select count(*) from linear_job.jobtrace_email_apply_operations where state = 'needs_review' and completed_at is null)::int`,
		ingest.NotITModerationReason, ingest.OperatorHiddenModerationReason, ingest.OperatorKeptModerationReason,
		forwardStuckAttempts,
	).Scan(
		&k.Catalog.Boards, &k.Catalog.PollEnabledBoards, &k.Catalog.PollFailedBoards,
		&k.Catalog.VisibleJobs, &k.Catalog.NewJobs24h,
		&k.Catalog.HiddenNotIT, &k.Catalog.HiddenByOperator, &k.Catalog.KeptByOperator, &k.Catalog.Unclassified,
		&k.Catalog.PollStaleMinutes,
		&k.Candidates.Applications, &k.Candidates.Applications7d, &k.Candidates.Resumes,
		&k.Candidates.SavedSearches, &k.Candidates.ActiveExtensionTokens,
		&k.Employers.Organizations, &k.Employers.Verified, &k.Employers.ManualPending,
		&k.Employers.PublishedPostings, &k.Employers.Submissions7d,
		&k.Credits.Spent30d, &k.Credits.Granted30d,
		&k.Outbox.NotificationPending, &k.Outbox.NotificationDead,
		&k.Outbox.ForwardPending, &k.Outbox.ForwardStuck, &k.Outbox.EmailApplyNeedsReview,
	)
	if err != nil {
		return JobsKPIs{}, fmt.Errorf("jobs kpis: %w", err)
	}
	k.ByRole = map[string]int{}
	rows, err := r.db.Pool().Query(ctx, `
select role_category, count(*)::int from linear_job.jobtrace_jobs
where status = 'active' and not hidden and role_category not in ('', 'other')
group by role_category`)
	if err != nil {
		return JobsKPIs{}, fmt.Errorf("jobs kpis by role: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var category string
		var n int
		if err := rows.Scan(&category, &n); err != nil {
			return JobsKPIs{}, err
		}
		k.ByRole[category] = n
	}
	return k, rows.Err()
}

// ModeratedJob is one hidden (or operator-kept) catalog row.
type ModeratedJob struct {
	ID               string    `json:"id"`
	Title            string    `json:"title"`
	Department       string    `json:"department"`
	CompanyID        string    `json:"companyId"`
	CompanyName      string    `json:"companyName"`
	CompanySlug      string    `json:"companySlug"`
	ApplyURL         string    `json:"applyUrl"`
	Status           string    `json:"status"`
	Hidden           bool      `json:"hidden"`
	ModerationReason string    `json:"moderationReason"`
	RoleCategory     string    `json:"roleCategory"`
	SuggestedRole    string    `json:"suggestedRole"`
	EmployerPosting  bool      `json:"employerPosting"`
	IsCanonical      bool      `json:"isCanonical"`
	FirstSeenAt      time.Time `json:"firstSeenAt"`
	LastSeenAt       time.Time `json:"lastSeenAt"`
}

func (h *Handler) handleAdminModerationList(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.adminRepo(w, r)
	if !ok {
		return
	}
	limit, offset, ok := adminPage(r)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid limit/offset")
		return
	}
	reason := strings.TrimSpace(r.URL.Query().Get("reason"))
	switch reason {
	case "":
		reason = ingest.NotITModerationReason
	case ingest.NotITModerationReason, ingest.OperatorHiddenModerationReason, ingest.OperatorKeptModerationReason, "all":
	default:
		httputil.WriteErr(w, http.StatusBadRequest, "invalid reason")
		return
	}
	jobs, total, err := repo.ListModeratedJobs(r.Context(), reason, strings.TrimSpace(r.URL.Query().Get("q")), limit, offset)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"jobs": jobs, "total": total, "limit": limit, "offset": offset})
}

// ListModeratedJobs pages the moderation queue. reason "all" is every hidden
// row plus the operator-kept ones.
func (r *Repository) ListModeratedJobs(ctx context.Context, reason, q string, limit, offset int) ([]ModeratedJob, int, error) {
	const filter = `
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
where (
    ($1 = 'all' and (j.hidden or j.moderation_reason = 'operator_kept'))
    or j.moderation_reason = $1
  )
  and ($2 = '' or j.title ilike '%' || $2 || '%' or c.name ilike '%' || $2 || '%')`
	var total int
	if err := r.db.Pool().QueryRow(ctx, `select count(*)::int`+filter, reason, q).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select j.id::text, j.title, j.department, c.id::text, c.name, c.slug, j.apply_url, j.status, j.hidden,
  coalesce(j.moderation_reason, ''), j.role_category, j.external_id like 'employer:%', j.is_canonical, j.first_seen_at, j.last_seen_at`+
		filter+`
order by j.last_seen_at desc, j.id
limit $3 offset $4`, reason, q, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []ModeratedJob{}
	for rows.Next() {
		var job ModeratedJob
		if err := rows.Scan(&job.ID, &job.Title, &job.Department, &job.CompanyID, &job.CompanyName, &job.CompanySlug,
			&job.ApplyURL, &job.Status, &job.Hidden, &job.ModerationReason, &job.RoleCategory, &job.EmployerPosting,
			&job.IsCanonical, &job.FirstSeenAt, &job.LastSeenAt); err != nil {
			return nil, 0, err
		}
		job.SuggestedRole = string(roles.Classify(job.Title, job.Department))
		out = append(out, job)
	}
	return out, total, rows.Err()
}

func (h *Handler) handleAdminModerationRestore(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.adminRepo(w, r)
	if !ok {
		return
	}
	var body struct {
		RoleCategory string `json:"roleCategory"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	category, valid := roles.Parse(body.RoleCategory)
	if !valid {
		httputil.WriteErr(w, http.StatusBadRequest, "roleCategory must be one of the tech role categories")
		return
	}
	h.writeModerationResult(w, repo.SetJobModeration(r.Context(), r.PathValue("jobId"), false, ingest.OperatorKeptModerationReason, string(category)))
}

func (h *Handler) handleAdminModerationHide(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.adminRepo(w, r)
	if !ok {
		return
	}
	h.writeModerationResult(w, repo.SetJobModeration(r.Context(), r.PathValue("jobId"), true, ingest.OperatorHiddenModerationReason, ""))
}

func (h *Handler) writeModerationResult(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errAdminNotFound):
		httputil.WriteErr(w, http.StatusNotFound, "job not found")
	case errors.Is(err, errModerationRestoreClosed), errors.Is(err, errModerationRestoreDuplicate):
		httputil.WriteErr(w, http.StatusConflict, err.Error())
	case err != nil:
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
	default:
		h.invalidateMarketCaches()
		httputil.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}
}

var (
	errModerationRestoreClosed    = errors.New("the posting has closed")
	errModerationRestoreDuplicate = errors.New("split the posting from its duplicate cluster before restoring")
)

// SetJobModeration hides or restores one catalog job by hand. A restore sets
// the operator's role category and marks the row operator_kept, which the
// IT sweep and ingest then leave alone.
func (r *Repository) SetJobModeration(ctx context.Context, jobID string, hidden bool, reason, category string) error {
	id, ok := database.ResourceUUID(jobID)
	if !ok {
		return errAdminNotFound
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var status string
	var canonical bool
	if err := tx.QueryRow(ctx, `
select status, is_canonical from linear_job.jobtrace_jobs where id = $1::uuid for update`, id).
		Scan(&status, &canonical); err != nil {
		if database.IsNoRows(err) {
			return errAdminNotFound
		}
		return err
	}
	if !hidden {
		if status != "active" {
			return errModerationRestoreClosed
		}
		if !canonical {
			return errModerationRestoreDuplicate
		}
	}
	_, err = tx.Exec(ctx, `
update linear_job.jobtrace_jobs
set hidden = $2, moderation_reason = $3,
    role_category = case when $4 = '' then role_category else $4 end,
    last_changed_at = now()
where id = $1::uuid`, id, hidden, reason, category)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// invalidateMarketCaches drops cached market reads after a catalog change an
// operator made, so the next read reflects it.
func (h *Handler) invalidateMarketCaches() {
	h.benchmarkCache.invalidate()
	h.directoryCache.invalidate()
	h.boardCache.invalidate()
	h.pulseCache.invalidate()
	h.trendsCache.invalidate()
	h.statsCache.invalidate()
}

// OutboxItem is one stuck or dead-lettered Jobs mail delivery.
type OutboxItem struct {
	Kind          string     `json:"kind"`
	ID            string     `json:"id"`
	ProfileID     string     `json:"profileId"`
	ToAddress     string     `json:"toAddress"`
	Subject       string     `json:"subject"`
	Event         string     `json:"event,omitempty"`
	State         string     `json:"state"`
	Attempts      int        `json:"attempts"`
	LastError     string     `json:"lastError"`
	NextAttemptAt *time.Time `json:"nextAttemptAt,omitempty"`
	CreatedAt     time.Time  `json:"createdAt"`
}

const (
	outboxNotification = "notification"
	outboxForward      = "forward"
	outboxEmailApply   = "email_apply"
)

func (h *Handler) handleAdminOutboxList(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.adminRepo(w, r)
	if !ok {
		return
	}
	limit, offset, ok := adminPage(r)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid limit/offset")
		return
	}
	kind := strings.TrimSpace(r.URL.Query().Get("kind"))
	switch kind {
	case outboxNotification, outboxForward, outboxEmailApply:
	default:
		httputil.WriteErr(w, http.StatusBadRequest, "kind must be notification, forward or email_apply")
		return
	}
	items, total, err := repo.ListOutboxDeadLetters(r.Context(), kind, limit, offset)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"kind": kind, "items": items, "total": total, "limit": limit, "offset": offset})
}

// outboxDeadLetterQueries are, per kind, the filter that makes a row a dead
// letter and the columns that describe it. Notification rows dead-letter after
// the worker's attempt cap; personal forwards never give up, so a row counts
// once its retry delay hits the ceiling; an email apply whose automatic window
// expired or whose send was ambiguous waits in needs_review.
var outboxDeadLetterQueries = map[string]struct{ from, columns string }{
	outboxNotification: {
		from: `from linear_job.notification_email_outbox where dead_lettered_at is not null`,
		columns: `id::text, profile_id::text, to_address, subject, event, 'dead_lettered', attempts, last_error,
  next_attempt_at, created_at`,
	},
	outboxForward: {
		from: fmt.Sprintf(`from linear_job.jobtrace_email_forward_outbox where delivered_at is null and attempts >= %d`, forwardStuckAttempts),
		columns: `message_id::text, profile_id::text, to_address, '', '', 'retrying', attempts, last_error,
  next_attempt_at, created_at`,
	},
	outboxEmailApply: {
		from: `from linear_job.jobtrace_email_apply_operations where state = 'needs_review' and completed_at is null`,
		columns: `id::text, profile_id::text, to_address, subject, '', state, attempts, last_error,
  next_attempt_at, created_at`,
	},
}

// ListOutboxDeadLetters pages one kind's dead letters, oldest first.
func (r *Repository) ListOutboxDeadLetters(ctx context.Context, kind string, limit, offset int) ([]OutboxItem, int, error) {
	query, ok := outboxDeadLetterQueries[kind]
	if !ok {
		return nil, 0, fmt.Errorf("unknown outbox kind %q", kind)
	}
	var total int
	if err := r.db.Pool().QueryRow(ctx, `select count(*)::int `+query.from).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := r.db.Pool().Query(ctx, `select `+query.columns+` `+query.from+` order by created_at limit $1 offset $2`, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []OutboxItem{}
	for rows.Next() {
		item := OutboxItem{Kind: kind}
		var next *time.Time
		if err := rows.Scan(&item.ID, &item.ProfileID, &item.ToAddress, &item.Subject, &item.Event, &item.State,
			&item.Attempts, &item.LastError, &next, &item.CreatedAt); err != nil {
			return nil, 0, err
		}
		item.NextAttemptAt = next
		out = append(out, item)
	}
	return out, total, rows.Err()
}

func (h *Handler) handleAdminOutboxRetry(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.adminRepo(w, r)
	if !ok {
		return
	}
	kind := r.PathValue("kind")
	if kind == outboxEmailApply {
		httputil.WriteErr(w, http.StatusConflict,
			"an email apply in review may already have been sent: resolve it with POST /api/jobs/email-apply-operations/{id}/resolve")
		return
	}
	if kind != outboxNotification && kind != outboxForward {
		httputil.WriteErr(w, http.StatusBadRequest, "kind must be notification or forward")
		return
	}
	err := repo.RetryOutboxItem(r.Context(), kind, r.PathValue("id"))
	switch {
	case errors.Is(err, errAdminNotFound):
		httputil.WriteErr(w, http.StatusNotFound, "no undelivered item with that id")
	case err != nil:
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "retry failed")
	default:
		httputil.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}
}

// RetryOutboxItem re-queues one undelivered notification or forward for an
// immediate attempt with a fresh attempt budget.
func (r *Repository) RetryOutboxItem(ctx context.Context, kind, id string) error {
	n, err := strconv.ParseInt(strings.TrimSpace(id), 10, 64)
	if err != nil || n <= 0 {
		return errAdminNotFound
	}
	var query string
	switch kind {
	case outboxNotification:
		query = `
update linear_job.notification_email_outbox
set dead_lettered_at = null, attempts = 0, next_attempt_at = now(), lease_token = '', lease_expires_at = null,
    last_error = '', updated_at = now()
where id = $1 and delivered_at is null and suppressed_at is null`
	case outboxForward:
		query = `
update linear_job.jobtrace_email_forward_outbox
set attempts = 0, next_attempt_at = now(), lease_token = '', lease_expires_at = null, last_error = '', updated_at = now()
where message_id = $1 and delivered_at is null`
	default:
		return fmt.Errorf("unknown outbox kind %q", kind)
	}
	tag, err := r.db.Pool().Exec(ctx, query, n)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errAdminNotFound
	}
	return nil
}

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
	tokens, total, err := repo.ListExtensionTokensForAdmin(r.Context(), profileID, active, limit, offset)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"tokens": tokens, "total": total, "limit": limit, "offset": offset})
}

// ListExtensionTokensForAdmin pages extension connections, newest first.
func (r *Repository) ListExtensionTokensForAdmin(ctx context.Context, profileID string, activeOnly bool, limit, offset int) ([]AdminExtensionToken, int, error) {
	const filter = `
from linear_job.jobtrace_extension_tokens t
left join public.profiles p on p.id = t.profile_id
where ($1 = '' or t.profile_id = nullif($1, '')::uuid)
  and (not $2 or (t.revoked_at is null and t.expires_at > now()))`
	var total int
	if err := r.db.Pool().QueryRow(ctx, `select count(*)::int`+filter, profileID, activeOnly).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select t.id::text, t.profile_id::text, coalesce(p.email, ''), t.name, t.token_prefix, t.last_used_at, t.expires_at,
  t.revoked_at, t.created_at`+filter+`
order by t.created_at desc
limit $3 offset $4`, profileID, activeOnly, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []AdminExtensionToken{}
	for rows.Next() {
		var token AdminExtensionToken
		if err := rows.Scan(&token.ID, &token.ProfileID, &token.Email, &token.Name, &token.TokenPrefix,
			&token.LastUsedAt, &token.ExpiresAt, &token.RevokedAt, &token.CreatedAt); err != nil {
			return nil, 0, err
		}
		out = append(out, token)
	}
	return out, total, rows.Err()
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
