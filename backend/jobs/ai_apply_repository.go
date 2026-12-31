package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// AI Apply statuses. A run is "open" while queued, running, or waiting on the
// candidate; only one open run may exist per application (partial unique index).
const (
	aiRunQueued    = "queued"
	aiRunRunning   = "running"
	aiRunNeedsUser = "needs_user"
	aiRunSubmitted = "submitted"
	aiRunFailed    = "failed"
	aiRunCanceled  = "canceled"
)

// aiApplyMaxSteps caps the per-run step log so a looping runner cannot grow a
// row without bound; the newest steps are kept.
const aiApplyMaxSteps = 60

// AIApplySettings is the candidate's AI Apply configuration.
type AIApplySettings struct {
	Enabled                bool   `json:"enabled"`
	Mode                   string `json:"mode"`
	AcceptRequiredConsents bool   `json:"acceptRequiredConsents"`
	// AutoThreshold: in hybrid mode, matches at or above this fit score are
	// queued without review (45-95).
	AutoThreshold int `json:"autoThreshold"`
	// ReviewQueueCap: the most matched jobs that may wait for review at once.
	ReviewQueueCap int `json:"reviewQueueCap"`
	// AutoTailor: tailor the résumé and draft a cover letter per application.
	AutoTailor bool `json:"autoTailor"`
	// DailyLimit is the candidate's own ceiling on applications started per
	// day across every mode; 0 means the platform limit of each mode.
	DailyLimit int `json:"dailyLimit"`
	// ReapplyCooldownDays blocks AI Apply from re-submitting to the same job or
	// overlapping company+role within this many days; 0 disables the guard.
	ReapplyCooldownDays int `json:"reapplyCooldownDays"`
	// ReviewBeforeSubmit holds a run at Submit until the candidate approves
	// the free-text answers AI Apply wrote. On unless turned off.
	ReviewBeforeSubmit bool `json:"reviewBeforeSubmit"`
	// Consent is the record of AI Apply being turned on; nil before it was.
	// Written only by RecordAIApplyConsent, never by UpsertAIApplySettings.
	Consent *AIApplyConsent `json:"consent"`
}

const (
	defaultAutoThreshold  = 75
	minAutoThreshold      = 45
	maxAutoThreshold      = 95
	defaultReviewQueueCap = 15
	minReviewQueueCap     = 5
	maxReviewQueueCap     = 100
	maxPersonalDailyLimit = 500
)

// SiteAccount is one employer/ATS account AI Apply signs in with. LoginEmail
// (serialized as json:"loginEmail,omitempty") is returned alongside the other
// non-secret metadata; the password never leaves the server except through the
// explicit reveal endpoint and the runner's claim packet.
type SiteAccount struct {
	LoginEmail  string     `json:"loginEmail,omitempty"`
	ID          string     `json:"id"`
	SiteKey     string     `json:"siteKey"`
	SiteLabel   string     `json:"siteLabel"`
	LoginURL    string     `json:"loginUrl"`
	Username    string     `json:"username"`
	Status      string     `json:"status"`
	CreatedBy   string     `json:"createdBy"`
	LastUsedAt  *time.Time `json:"lastUsedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
	UpdatedAt   time.Time  `json:"updatedAt"`
	passwordEnc []byte
}

// SiteAccountInput upserts a site account. A nil PasswordEnc keeps the stored one.
type SiteAccountInput struct {
	LoginEmail  string
	SiteKey     string
	SiteLabel   string
	LoginURL    string
	Username    string
	PasswordEnc []byte
	Status      string
	CreatedBy   string
}

// AIApplyStep is one entry in a run's activity log.
type AIApplyStep struct {
	At        time.Time `json:"at"`
	Step      string    `json:"step"`
	Detail    string    `json:"detail,omitempty"`
	URL       string    `json:"url,omitempty"`
	Providers []string  `json:"providers,omitempty"`
}

// AIApplyRun tracks one application through runner attempts and manual retries.
type AIApplyRun struct {
	ID                  string          `json:"id"`
	ApplicationID       string          `json:"applicationId"`
	ApplicationStatus   string          `json:"applicationStatus,omitempty"`
	JobID               string          `json:"jobId,omitempty"`
	Origin              string          `json:"origin"`
	Channel             string          `json:"channel"`
	Status              string          `json:"status"`
	ApplyURL            string          `json:"applyUrl"`
	ATSProvider         string          `json:"atsProvider"`
	SiteKey             string          `json:"siteKey"`
	Attempts            int             `json:"attempts"`
	TotalAttempts       int             `json:"totalAttempts"`
	Reason              string          `json:"reason,omitempty"`
	Confirmation        string          `json:"confirmation,omitempty"`
	ConfirmationURL     string          `json:"confirmationUrl,omitempty"`
	ConfirmationSnippet string          `json:"confirmationSnippet,omitempty"`
	ProofHash           string          `json:"proofHash,omitempty"`
	ProofSignature      string          `json:"proofSignature,omitempty"`
	ProofCapturedAt     *time.Time      `json:"proofCapturedAt,omitempty"`
	ProofPayload        json.RawMessage `json:"-"`
	Steps               []AIApplyStep   `json:"steps"`
	CreditCharged       bool            `json:"creditCharged"`
	JobTitle            string          `json:"jobTitle"`
	JobCompany          string          `json:"jobCompany"`
	LeaseExpiresAt      *time.Time      `json:"leaseExpiresAt,omitempty"`
	QueuedAt            time.Time       `json:"queuedAt"`
	StartedAt           *time.Time      `json:"startedAt,omitempty"`
	FinishedAt          *time.Time      `json:"finishedAt,omitempty"`
	UpdatedAt           time.Time       `json:"updatedAt"`
	// HoldReason is why a queued run is waiting (a pacing code such as
	// "daily" or "site_cooldown"); HoldUntil is the earliest it may start.
	HoldReason string     `json:"holdReason,omitempty"`
	HoldUntil  *time.Time `json:"holdUntil,omitempty"`
	// Approved: the candidate approved the run's answers (review before
	// submit). ApprovedAnswers are what the runner fills in verbatim;
	// ReviewAnswers are the AI-written answers a review hold waits on.
	Approved         bool                   `json:"approved"`
	ApprovedAnswers  []ReviewedAnswer       `json:"approvedAnswers"`
	ReviewAnswers    []ReviewedAnswer       `json:"reviewAnswers"`
	ResumeSnapshot   *AIApplyResumeSnapshot `json:"resumeSnapshot,omitempty"`
	ProofScreenshots []AIApplyScreenshot    `json:"proofScreenshots"`

	// runnerID is the extension install that holds (or last held) the lease.
	runnerID string
}

// AIApplySubmissionProofRecord holds persisted verification artifacts captured
// when a run completes submission.
type AIApplySubmissionProofRecord struct {
	ConfirmationURL     string
	ConfirmationSnippet string
	ProofHash           string
	ProofSignature      string
	CapturedAt          time.Time
	Payload             json.RawMessage
}

// aiApplyProofStore is optionally satisfied by *Repository to persist
// cryptographic submission proof artifacts on a completed run.
type aiApplyProofStore interface {
	SaveAIApplySubmissionProof(ctx context.Context, profileID, runID string, proof AIApplySubmissionProofRecord) error
}

// AIApplyRunInput creates a run.
type AIApplyRunInput struct {
	ResumeSnapshot *AIApplyResumeSnapshot
	FreeTrial      bool
	ProfileID      string
	ApplicationID  string
	JobID          string
	Origin         string
	Channel        string
	Status         string
	ApplyURL       string
	ATSProvider    string
	SiteKey        string
	Reason         string
	Confirmation   string
	CreditCharged  bool
	InitialHold    *AIApplyHold
	// ConfirmNotSubmitted: the candidate says no earlier run for the
	// application submitted it (ReserveAIApplyRun).
	ConfirmNotSubmitted bool
}

type AIApplyOpenApplication struct {
	ApplicationID string `json:"applicationId"`
	RunID         string `json:"runId"`
	Status        string `json:"status"`
}

type AIApplyRunSearch struct {
	Query       string
	Status      string
	Origin      string
	BeforeAt    *time.Time
	BeforeID    string
	Limit       int
	OldestFirst bool
}

// inboundApplyMail is one message received on the candidate's apply inbox.
type inboundApplyMail struct {
	From       string
	Subject    string
	BodyText   string
	BodyHTML   string
	ReceivedAt time.Time
	// SenderVerified: the receiving server authenticated the sender.
	SenderVerified bool
}

// aiApplyStore is the persistence AI Apply needs; *Repository implements it.
type aiApplyStore interface {
	GetAIApplySettings(ctx context.Context, profileID string) (AIApplySettings, error)
	UpsertAIApplySettings(ctx context.Context, profileID string, settings AIApplySettings) (AIApplySettings, error)
	EnsureAIApplySiteUsername(ctx context.Context, profileID, candidate string) (string, error)
	ListSiteAccounts(ctx context.Context, profileID string) ([]SiteAccount, error)
	GetSiteAccount(ctx context.Context, profileID, id string) (*SiteAccount, error)
	GetSiteAccountByKey(ctx context.Context, profileID, siteKey string) (*SiteAccount, error)
	UpsertSiteAccount(ctx context.Context, profileID string, in SiteAccountInput) (SiteAccount, error)
	DeleteSiteAccount(ctx context.Context, profileID, id string) (bool, error)
	CreateAIApplyRun(ctx context.Context, in AIApplyRunInput) (AIApplyRun, bool, error)
	ReserveAIApplyRun(ctx context.Context, in AIApplyRunInput, initialGrant, queueMax int) (AIApplyRun, bool, error)
	ListAIApplyRuns(ctx context.Context, profileID string, limit int) ([]AIApplyRun, error)
	ListAIApplyActiveRuns(ctx context.Context, profileID string, limit int) ([]AIApplyRun, error)
	// AIApplyActiveCursor reads the database clock (the cursor the next
	// incremental read starts from) and the profile's open-run total.
	AIApplyActiveCursor(ctx context.Context, profileID string) (time.Time, int, error)
	// ListAIApplyActiveChanges returns runs changed after `since`: open runs,
	// and runs that finished (left the open set) since then.
	ListAIApplyActiveChanges(ctx context.Context, profileID string, since time.Time, limit int) ([]AIApplyRun, error)
	ListOpenAIApplyApplications(ctx context.Context, profileID string) ([]AIApplyOpenApplication, error)
	ListAIApplyHistory(ctx context.Context, profileID string, beforeAt *time.Time, beforeID string, limit int) ([]AIApplyRun, error)
	SearchAIApplyRuns(ctx context.Context, profileID string, search AIApplyRunSearch) ([]AIApplyRun, error)
	GetAIApplyRun(ctx context.Context, profileID, id string) (*AIApplyRun, error)
	GetOpenAIApplyRunForApplication(ctx context.Context, profileID, applicationID string) (*AIApplyRun, error)
	CountAIApplyRuns(ctx context.Context, profileID string) (map[string]int, error)
	ReleaseExpiredAIApplyRuns(ctx context.Context, profileID string) error
	ClaimAIApplyRun(ctx context.Context, profileID, runnerID string, lease time.Duration, maxRunning int) (*AIApplyRun, error)
	AppendAIApplyStep(ctx context.Context, profileID, id, runnerID string, step AIApplyStep, lease time.Duration) (*AIApplyRun, error)
	FinishAIApplyRun(ctx context.Context, profileID, id, status, reason, confirmation string, creditCharged bool, from []string, runnerID string) (*AIApplyRun, error)
	SubmitRunnerAIApplyRun(ctx context.Context, profileID, id, runnerID, confirmation string) (*AIApplyRun, bool, error)
	CompleteAIApplyRun(ctx context.Context, profileID, id string) (*AIApplyRun, error)
	RequeueAIApplyRun(ctx context.Context, profileID, id string, confirmedNotSubmitted bool) (*AIApplyRun, error)
	RecentInboundApplyMail(ctx context.Context, profileID string, since time.Time, limit int) ([]inboundApplyMail, error)
}

var errAIApplyRunOpen = errors.New("this application already has an AI Apply run in progress")
var errAIApplyQueueCapacity = errors.New("no application credits available to queue another run")
var errAIApplyQueueFull = errors.New("ai apply queue limit reached")
var errAIApplyApplicationChanged = errors.New("application is no longer saved")
var errAIApplyPossibleSubmit = errors.New("an earlier AI Apply run may already have submitted this application")

const (
	aiApplySiteRunningCountSQL     = `select count(*) from jobs.jobtrace_ai_apply_runs where site_key = $1 and status = 'running' and (lease_expires_at is null or lease_expires_at > now())`
	aiApplyProviderRunningCountSQL = `select count(*) from jobs.jobtrace_ai_apply_runs where ats_provider = $1 and status = 'running' and (lease_expires_at is null or lease_expires_at > now())`
)

// errAIApplyNoHeadroom: every remaining credit is already reserved by a run
// another runner is working.
var errAIApplyNoHeadroom = errors.New("every remaining application credit is in use by a running application")

func defaultAIApplySettings() AIApplySettings {
	return AIApplySettings{
		Enabled:             true,
		Mode:                "manual",
		AutoThreshold:       defaultAutoThreshold,
		ReviewQueueCap:      defaultReviewQueueCap,
		ReapplyCooldownDays: defaultReapplyCooldownDays,
		ReviewBeforeSubmit:  true,
	}
}

func (r *Repository) GetAIApplySettings(ctx context.Context, profileID string) (AIApplySettings, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return AIApplySettings{}, err
	}
	s := defaultAIApplySettings()
	var consent aiApplyConsentRow
	err = r.db.Pool().QueryRow(ctx, `
select enabled, mode, accept_required_consents, auto_threshold, review_queue_cap, auto_tailor, coalesce(daily_limit, 0), reapply_cooldown_days,
  review_before_submit, consent_at, consent_version, consent_actor
from jobs.jobtrace_ai_apply_settings where profile_id = $1`, pid).
		Scan(&s.Enabled, &s.Mode, &s.AcceptRequiredConsents, &s.AutoThreshold, &s.ReviewQueueCap, &s.AutoTailor, &s.DailyLimit, &s.ReapplyCooldownDays,
			&s.ReviewBeforeSubmit, &consent.at, &consent.version, &consent.actor)
	if errors.Is(err, pgx.ErrNoRows) {
		return defaultAIApplySettings(), nil
	}
	s.Consent = consent.record()
	return s, err
}

// EnsureAIApplySiteUsername returns the candidate's sign-up username, storing
// candidate on the first call. It never replaces a stored one; a candidate
// another profile already holds returns database.IsUniqueViolation.
func (r *Repository) EnsureAIApplySiteUsername(ctx context.Context, profileID, candidate string) (string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return "", err
	}
	var username string
	err = r.db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_ai_apply_settings as s (profile_id, site_username)
values ($1, $2)
on conflict (profile_id) do update set
  site_username = coalesce(s.site_username, excluded.site_username),
  updated_at = case when s.site_username is null then now() else s.updated_at end
returning site_username`, pid, candidate).Scan(&username)
	return username, err
}

func (r *Repository) UpsertAIApplySettings(ctx context.Context, profileID string, in AIApplySettings) (AIApplySettings, error) {
	return r.upsertAIApplySettings(ctx, profileID, in, false, "", "")
}

// SaveAIApplySettingsWithConsent updates AI Apply settings and, when
// recordConsent is true, records the consent stamp in the same transaction.
func (r *Repository) SaveAIApplySettingsWithConsent(ctx context.Context, profileID string, in AIApplySettings, recordConsent bool, version, actor string) (AIApplySettings, error) {
	return r.upsertAIApplySettings(ctx, profileID, in, recordConsent, version, actor)
}

func (r *Repository) upsertAIApplySettings(ctx context.Context, profileID string, in AIApplySettings, recordConsent bool, consentVersion, consentActor string) (AIApplySettings, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return AIApplySettings{}, err
	}
	in.AutoThreshold = clampInt(in.AutoThreshold, minAutoThreshold, maxAutoThreshold, defaultAutoThreshold)
	in.ReviewQueueCap = clampInt(in.ReviewQueueCap, minReviewQueueCap, maxReviewQueueCap, defaultReviewQueueCap)
	in.DailyLimit = max(0, min(in.DailyLimit, maxPersonalDailyLimit))
	if in.ReapplyCooldownDays < 0 {
		in.ReapplyCooldownDays = defaultReapplyCooldownDays
	} else if in.ReapplyCooldownDays > maxReapplyCooldownDays {
		in.ReapplyCooldownDays = maxReapplyCooldownDays
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return AIApplySettings{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var wasEnabled bool
	var oldLimit int
	err = tx.QueryRow(ctx, `select enabled, coalesce(daily_limit, 0) from jobs.jobtrace_ai_apply_settings
where profile_id = $1 for update`, pid).Scan(&wasEnabled, &oldLimit)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return AIApplySettings{}, err
	}
	var s AIApplySettings
	var consent aiApplyConsentRow
	if recordConsent {
		err = tx.QueryRow(ctx, `
insert into jobs.jobtrace_ai_apply_settings
  (profile_id, enabled, mode, accept_required_consents, auto_threshold, review_queue_cap, auto_tailor, daily_limit, reapply_cooldown_days,
   review_before_submit, consent_at, consent_version, consent_actor)
values ($1, $2, $3, $4, $5, $6, $7, nullif($8, 0), $9, $10, now(), $11, $12)
on conflict (profile_id) do update set
  enabled = excluded.enabled, mode = excluded.mode,
  accept_required_consents = excluded.accept_required_consents,
  auto_threshold = excluded.auto_threshold, review_queue_cap = excluded.review_queue_cap,
  auto_tailor = excluded.auto_tailor, daily_limit = excluded.daily_limit,
  reapply_cooldown_days = excluded.reapply_cooldown_days,
  review_before_submit = excluded.review_before_submit,
  consent_at = now(), consent_version = excluded.consent_version, consent_actor = excluded.consent_actor,
  updated_at = now()
returning enabled, mode, accept_required_consents, auto_threshold, review_queue_cap, auto_tailor, coalesce(daily_limit, 0), reapply_cooldown_days,
  review_before_submit, consent_at, consent_version, consent_actor`,
			pid, in.Enabled, in.Mode, in.AcceptRequiredConsents, in.AutoThreshold, in.ReviewQueueCap, in.AutoTailor, in.DailyLimit, in.ReapplyCooldownDays,
			in.ReviewBeforeSubmit, consentVersion, consentActor).
			Scan(&s.Enabled, &s.Mode, &s.AcceptRequiredConsents, &s.AutoThreshold, &s.ReviewQueueCap, &s.AutoTailor, &s.DailyLimit, &s.ReapplyCooldownDays,
				&s.ReviewBeforeSubmit, &consent.at, &consent.version, &consent.actor)
	} else {
		err = tx.QueryRow(ctx, `
insert into jobs.jobtrace_ai_apply_settings
  (profile_id, enabled, mode, accept_required_consents, auto_threshold, review_queue_cap, auto_tailor, daily_limit, reapply_cooldown_days,
   review_before_submit)
values ($1, $2, $3, $4, $5, $6, $7, nullif($8, 0), $9, $10)
on conflict (profile_id) do update set
  enabled = excluded.enabled, mode = excluded.mode,
  accept_required_consents = excluded.accept_required_consents,
  auto_threshold = excluded.auto_threshold, review_queue_cap = excluded.review_queue_cap,
  auto_tailor = excluded.auto_tailor, daily_limit = excluded.daily_limit,
  reapply_cooldown_days = excluded.reapply_cooldown_days,
  review_before_submit = excluded.review_before_submit, updated_at = now()
returning enabled, mode, accept_required_consents, auto_threshold, review_queue_cap, auto_tailor, coalesce(daily_limit, 0), reapply_cooldown_days,
  review_before_submit, consent_at, consent_version, consent_actor`,
			pid, in.Enabled, in.Mode, in.AcceptRequiredConsents, in.AutoThreshold, in.ReviewQueueCap, in.AutoTailor, in.DailyLimit, in.ReapplyCooldownDays,
			in.ReviewBeforeSubmit).
			Scan(&s.Enabled, &s.Mode, &s.AcceptRequiredConsents, &s.AutoThreshold, &s.ReviewQueueCap, &s.AutoTailor, &s.DailyLimit, &s.ReapplyCooldownDays,
				&s.ReviewBeforeSubmit, &consent.at, &consent.version, &consent.actor)
	}
	if err != nil {
		return AIApplySettings{}, err
	}
	s.Consent = consent.record()
	limitRaised := oldLimit > 0 && (s.DailyLimit == 0 || s.DailyLimit > oldLimit)
	if s.Enabled && (!wasEnabled || limitRaised) {
		// Email runs keep their stored hold until it ends; the next claim checks
		// the limits again and holds any run that still may not go.
		if _, err := tx.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set hold_reason = '', hold_until = null, updated_at = now()
where profile_id = $1 and channel = 'email' and status = 'queued'
  and hold_reason in ('`+aiHoldModePaused+`', '`+aiHoldPersonalDaily+`')`, pid); err != nil {
			return AIApplySettings{}, err
		}
	}
	return s, tx.Commit(ctx)
}

// clampInt returns v inside [lo, hi]; zero (unset) becomes def.
func clampInt(v, lo, hi, def int) int {
	switch {
	case v == 0:
		return def
	case v < lo:
		return lo
	case v > hi:
		return hi
	}
	return v
}

const siteAccountColumns = `id::text, site_key, site_label, login_url, username, status, created_by,
  last_used_at, created_at, updated_at, password_enc, login_email`
const siteAccountListColumns = `id::text, site_key, site_label, login_url, username, status, created_by,
  last_used_at, created_at, updated_at, null::bytea, login_email`

func scanSiteAccount(row pgx.Row) (SiteAccount, error) {
	var a SiteAccount
	err := row.Scan(&a.ID, &a.SiteKey, &a.SiteLabel, &a.LoginURL, &a.Username, &a.Status, &a.CreatedBy,
		&a.LastUsedAt, &a.CreatedAt, &a.UpdatedAt, &a.passwordEnc, &a.LoginEmail)
	return a, err
}

func (r *Repository) ListSiteAccounts(ctx context.Context, profileID string) ([]SiteAccount, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `select `+siteAccountListColumns+`
from jobs.jobtrace_site_accounts where profile_id = $1
order by coalesce(last_used_at, created_at) desc limit 500`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SiteAccount{}
	for rows.Next() {
		a, err := scanSiteAccount(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (r *Repository) GetSiteAccount(ctx context.Context, profileID, id string) (*SiteAccount, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	aid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	a, err := scanSiteAccount(r.db.Pool().QueryRow(ctx, `select `+siteAccountColumns+`
from jobs.jobtrace_site_accounts where profile_id = $1 and id = $2`, pid, aid))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (r *Repository) GetSiteAccountByKey(ctx context.Context, profileID, siteKey string) (*SiteAccount, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	a, err := scanSiteAccount(r.db.Pool().QueryRow(ctx, `select `+siteAccountColumns+`
from jobs.jobtrace_site_accounts where profile_id = $1 and site_key = $2`, pid, siteKey))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (r *Repository) UpsertSiteAccount(ctx context.Context, profileID string, in SiteAccountInput) (SiteAccount, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return SiteAccount{}, err
	}
	if in.Status == "" {
		in.Status = "created"
	}
	if in.CreatedBy == "" {
		in.CreatedBy = "ai"
	}
	return scanSiteAccount(r.db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_site_accounts
  (profile_id, site_key, site_label, login_url, username, password_enc, status, created_by, last_used_at, login_email)
values ($1, $2, $3, $4, $5, coalesce($6, ''::bytea), $7, $8, now(), coalesce(nullif($9,''), case when $5 ~ '^[^[:space:]@]+@[^[:space:]@]+$' then $5 end, (select apply_inbox_address from jobs.jobtrace_applicant_profile where profile_id=$1), ''))
on conflict (profile_id, site_key) do update set
  site_label = case when excluded.site_label <> '' then excluded.site_label else jobtrace_site_accounts.site_label end,
  login_url = case when excluded.login_url <> '' then excluded.login_url else jobtrace_site_accounts.login_url end,
  username = excluded.username,
  login_email = coalesce(nullif($9,''), nullif(jobtrace_site_accounts.login_email,''), excluded.login_email),
  password_enc = coalesce($6, jobtrace_site_accounts.password_enc),
  status = excluded.status,
  last_used_at = now(),
  updated_at = now()
returning `+siteAccountColumns,
		pid, in.SiteKey, in.SiteLabel, in.LoginURL, in.Username, in.PasswordEnc, in.Status, in.CreatedBy, in.LoginEmail))
}

func (r *Repository) DeleteSiteAccount(ctx context.Context, profileID, id string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	aid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `delete from jobs.jobtrace_site_accounts where profile_id = $1 and id = $2`, pid, aid)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}
