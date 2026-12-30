package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

type extensionRowQueryer interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type ExtensionDevice struct {
	ID          string     `json:"id"`
	Name        string     `json:"name"`
	TokenPrefix string     `json:"tokenPrefix"`
	Scopes      []string   `json:"scopes"`
	LastUsedAt  *time.Time `json:"lastUsedAt"`
	ExpiresAt   time.Time  `json:"expiresAt"`
	CreatedAt   time.Time  `json:"createdAt"`
	// ClientVersion and ClientBuild are what the extension last reported in
	// X-Companion-Version and X-Companion-Build; "" until it does.
	ClientVersion string `json:"clientVersion"`
	ClientBuild   string `json:"clientBuild"`
}

var errExtensionRefreshUntracked = errors.New("job is not tracked")

type ExtensionCaptureInput struct {
	RefreshOnly      bool
	SourceURL        string
	CanonicalURL     string
	ATSProvider      string
	ATSTenant        string
	ExternalJobID    string
	ClientEventID    string
	Title            string
	Company          string
	Location         string
	Description      string
	Status           string
	AppliedAt        *time.Time
	CapturePayload   json.RawMessage
	DetectionPayload json.RawMessage
	// CatalogJobID is the catalog posting POST /catalog/match returned. An
	// unlinked application links to it (when the caller may see it) before
	// any URL/fingerprint matching or owner-scoped promotion.
	CatalogJobID string
	// ApplicationID, when set, is the profile's application the capture
	// attaches to instead of matching by URL or job identity.
	ApplicationID string
	// Separate saves the page as its own application even when the same role
	// is already saved from another website.
	Separate bool
	// Reserve runs before the capture is saved as a new application under
	// applicationID, and refuses it by returning an error. undo runs when no
	// application was created after all.
	Reserve func(ctx context.Context, applicationID string) (undo func(), err error)
}

// ExtensionCaptureLookup identifies a job page. Title, Company and Location,
// when given, also match the same job saved from another website.
type ExtensionCaptureLookup struct {
	SourceURL     string
	CanonicalURL  string
	ATSProvider   string
	ATSTenant     string
	ExternalJobID string
	ClientEventID string
	Title         string
	Company       string
	Location      string
}

func (input ExtensionCaptureInput) lookup() ExtensionCaptureLookup {
	lookup := ExtensionCaptureLookup{
		SourceURL:     input.SourceURL,
		CanonicalURL:  input.CanonicalURL,
		ATSProvider:   input.ATSProvider,
		ATSTenant:     input.ATSTenant,
		ExternalJobID: input.ExternalJobID,
		ClientEventID: input.ClientEventID,
	}
	if !input.Separate && !input.RefreshOnly {
		lookup.Title, lookup.Company, lookup.Location = input.Title, input.Company, input.Location
	}
	return lookup
}

type ExtensionCaptureRecord struct {
	ApplicationID string          `json:"applicationId"`
	SourceURL     string          `json:"sourceUrl"`
	CanonicalURL  string          `json:"canonicalUrl"`
	ATSProvider   string          `json:"atsProvider"`
	ATSTenant     string          `json:"atsTenant,omitempty"`
	ExternalJobID string          `json:"externalJobId"`
	Detection     json.RawMessage `json:"detection,omitempty"`
	MatchedBy     string          `json:"matchedBy"`
}

// CreateExtensionDevice stores a token with explicit scopes (the column
// default is the legacy full-access set, legacyExtensionScopes) and revokes
// the least recently used connections past maxLiveExtensionTokens.
func (r *Repository) CreateExtensionDevice(ctx context.Context, profileID, name, tokenHash, tokenPrefix string, scopes []string, expiresAt time.Time) (ExtensionDevice, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ExtensionDevice{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ExtensionDevice{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	out, err := insertExtensionDevice(ctx, tx, pid, extensionDeviceInput{name: name, tokenHash: tokenHash, tokenPrefix: tokenPrefix, scopes: scopes, expiresAt: expiresAt})
	if err != nil {
		return ExtensionDevice{}, err
	}
	return out, tx.Commit(ctx)
}

func (r *Repository) ListExtensionDevices(ctx context.Context, profileID string) ([]ExtensionDevice, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select `+extensionDeviceColumns+`
		from jobs.jobtrace_extension_tokens
		where profile_id = $1 and revoked_at is null and rotated_at is null and expires_at > now()
		order by created_at desc
	`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	devices := make([]ExtensionDevice, 0)
	for rows.Next() {
		device, err := scanExtensionDevice(rows)
		if err != nil {
			return nil, err
		}
		devices = append(devices, device)
	}
	return devices, rows.Err()
}

// RevokeExtensionDevice revokes the connection id together with the other half
// of a rotation still in its grace period: the token id replaced, and the token
// that replaced id, so disconnecting with either secret ends both.
func (r *Repository) RevokeExtensionDevice(ctx context.Context, profileID, id string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	uid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	var revoked bool
	err = r.db.Pool().QueryRow(ctx, `
		with revoked as (
			update jobs.jobtrace_extension_tokens
			set revoked_at = now()
			where profile_id = $2 and revoked_at is null and (
				id = $1 or replaced_by = $1
				or id = (select replaced_by from jobs.jobtrace_extension_tokens where id = $1 and profile_id = $2)
			)
			returning id
		)
		select exists (select 1 from revoked where id = $1)
	`, uid, pid).Scan(&revoked)
	return revoked, err
}

func (r *Repository) AuthenticateExtensionToken(ctx context.Context, tokenHash string) (string, []string, bool, error) {
	return authenticateExtensionToken(ctx, r.db.Pool(), r.profileLookup, tokenHash)
}

// authenticateExtensionToken resolves an active token, verifies its account is
// not suspended via profileLookup, and records use at most every five minutes
// so parallel calls from one token do not serialize on that row's lock.
func authenticateExtensionToken(ctx context.Context, queryer extensionRowQueryer, profiles jobcontract.ProfileLookupPort, tokenHash string) (string, []string, bool, error) {
	if profiles == nil {
		return "", nil, false, errors.New("profile lookup is required")
	}
	var tokenID, profileID string
	var scopes []string
	var shouldTouch bool
	err := queryer.QueryRow(ctx, `
		select id::text, profile_id::text, scopes,
			(last_used_at is null or last_used_at < now() - interval '5 minutes')
		from jobs.jobtrace_extension_tokens
		where token_hash = $1 and revoked_at is null and expires_at > now()
	`, tokenHash).Scan(&tokenID, &profileID, &scopes, &shouldTouch)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil, false, nil
	}
	if err != nil {
		return "", nil, false, err
	}
	profile, err := profiles.ProfileSummaryByID(ctx, profileID)
	if err != nil {
		return "", nil, false, err
	}
	if profile == nil || profile.AccountStatus == "suspended" {
		return "", nil, false, nil
	}
	if shouldTouch {
		if execer, ok := queryer.(interface {
			Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
		}); ok {
			_, _ = execer.Exec(ctx, `
				update jobs.jobtrace_extension_tokens
				set last_used_at = now()
				where id = $1::uuid
				  and (last_used_at is null or last_used_at < now() - interval '5 minutes')`,
				tokenID,
			)
		}
	}
	return profileID, scopes, true, nil
}

func (r *Repository) FindExtensionCapture(ctx context.Context, profileID string, lookup ExtensionCaptureLookup) (*ExtensionCaptureRecord, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var record ExtensionCaptureRecord
	err = r.db.Pool().QueryRow(ctx, `
		select
			a.id::text,
			a.source_url,
			a.canonical_url,
			a.ats_provider,
			a.ats_tenant,
			a.external_job_id,
			a.detection_payload,
			case
				when $7 <> '' and a.last_client_event_id = $7 then 'clientEventId'
				when $2 <> '' and a.canonical_url = $2 then 'canonicalUrl'
				when $4 <> '' and $5 <> '' and $6 <> '' and a.ats_provider = $4 and a.ats_tenant = $5 and a.external_job_id = $6 then 'externalJobId'
				when $2 <> '' and a.capture_payload->'seenOn' @> jsonb_build_array(jsonb_build_object('url', $2::text)) then 'seenOn'
				else 'applyUrl'
			end as matched_by
		from jobs.jobtrace_applications a
		left join jobs.jobtrace_jobs j on j.id = a.job_id
		where a.profile_id = $1
		  and (
			($7 <> '' and a.last_client_event_id = $7)
			or
			($2 <> '' and a.canonical_url = $2)
			or ($4 <> '' and $5 <> '' and $6 <> '' and a.ats_provider = $4 and a.ats_tenant = $5 and a.external_job_id = $6)
			or ($2 <> '' and a.capture_payload->'seenOn' @> jsonb_build_array(jsonb_build_object('url', $2::text)))
			or ($2 <> '' and a.capture_payload->>'applyUrl' = $2
                and (select count(*) from jobs.jobtrace_applications alias where alias.profile_id=$1 and alias.capture_payload->>'applyUrl'=$2)=1)
			or ($3 <> '' and lower(trim(j.apply_url)) = lower(trim($3)))
			or ($2 <> '' and lower(trim(j.apply_url)) = lower(trim($2)))
		  )
		order by ($7 <> '' and a.last_client_event_id = $7) desc, ($2 <> '' and a.canonical_url = $2) desc, a.updated_at desc
		limit 1
	`, pid, lookup.CanonicalURL, lookup.SourceURL, lookup.ATSProvider, lookup.ATSTenant, lookup.ExternalJobID, lookup.ClientEventID).Scan(
		&record.ApplicationID,
		&record.SourceURL,
		&record.CanonicalURL,
		&record.ATSProvider,
		&record.ATSTenant,
		&record.ExternalJobID,
		&record.Detection,
		&record.MatchedBy,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		if matched, applyErr := r.findExtensionCaptureByApplyURL(ctx, pid, lookup.CanonicalURL); matched != nil || applyErr != nil {
			return matched, applyErr
		}
		same, _, sameErr := r.findSameJobCapture(ctx, pid, lookup)
		return same, sameErr
	}
	return &record, err
}

func (r *Repository) findExtensionCaptureByApplyURL(ctx context.Context, profileID pgtype.UUID, canonicalURL string) (*ExtensionCaptureRecord, error) {
	if canonicalURL == "" {
		return nil, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
		select a.id::text, a.source_url, a.canonical_url, a.ats_provider, a.ats_tenant,
			a.external_job_id, a.detection_payload, j.apply_url
		from jobs.jobtrace_applications a
		join jobs.jobtrace_jobs j on j.id = a.job_id
		where a.profile_id = $1
		  and trim(j.apply_url) <> ''
		  and (j.canonical_apply_url = $2 or j.canonical_apply_url = '')
		order by (j.canonical_apply_url = $2) desc, a.updated_at desc
		limit 250
	`, profileID, canonicalURL)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var record ExtensionCaptureRecord
		var applyURL string
		if err := rows.Scan(&record.ApplicationID, &record.SourceURL, &record.CanonicalURL, &record.ATSProvider,
			&record.ATSTenant, &record.ExternalJobID, &record.Detection, &applyURL); err != nil {
			return nil, err
		}
		normalized, normalizeErr := canonicalizeExtensionURL(strings.TrimSpace(applyURL))
		if normalizeErr == nil && normalized == canonicalURL {
			record.MatchedBy = "applyUrl"
			return &record, nil
		}
	}
	return nil, rows.Err()
}

func (r *Repository) UpsertExtensionCapture(ctx context.Context, profileID string, input ExtensionCaptureInput) (ExtensionCaptureRecord, bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ExtensionCaptureRecord{}, false, err
	}
	if record, attached, attachErr := r.attachExtensionCapture(ctx, pid, input); attached || attachErr != nil {
		return record, false, attachErr
	}
	existing, err := r.FindExtensionCapture(ctx, profileID, input.lookup())
	if err != nil {
		return ExtensionCaptureRecord{}, false, err
	}
	if existing != nil {
		if existing.MatchedBy == "clientEventId" {
			return *existing, false, nil
		}
		updated, updateErr := r.updateMatchedCapture(ctx, pid, existing, input)
		return updated, false, updateErr
	}

	if input.RefreshOnly {
		return ExtensionCaptureRecord{}, false, errExtensionRefreshUntracked
	}

	var record ExtensionCaptureRecord
	var created bool
	insertTitle := input.Title
	if insertTitle == "" {
		insertTitle = "Job application"
	}
	insertCompany := input.Company
	if insertCompany == "" {
		insertCompany = captureCompanyFallback(input.CanonicalURL)
	}
	applicationID := uuid.NewString()
	if input.Reserve != nil {
		undo, reserveErr := input.Reserve(ctx, applicationID)
		if reserveErr != nil {
			return ExtensionCaptureRecord{}, false, reserveErr
		}
		defer func() {
			if !created {
				undo()
			}
		}()
	}
	err = r.db.Pool().QueryRow(ctx, `
		insert into jobs.jobtrace_applications (
			id, profile_id, job_id, status, job_title, job_company, applied_at, in_progress_started_at, apply_method,
			source_url, canonical_url, ats_provider, ats_tenant, external_job_id, capture_payload,
			detection_payload, last_client_event_id
		) values (
			$16, $1, null, $2, $3, $4,
			case when $2 = 'applied' then coalesce($5, now()) end,
			case when $2 = 'in_progress' then now() end,
			'external', $6, $7, $8, $9, $10, $11, $12, $13
		)
		on conflict (profile_id, canonical_url) where canonical_url <> '' do update
		set status = case
				when jobtrace_applications.status = 'saved' and excluded.status in ('in_progress', 'applied') then excluded.status
				when jobtrace_applications.status = 'in_progress' and excluded.status = 'applied' then excluded.status
				else jobtrace_applications.status
			end,
			in_progress_started_at = case
				when excluded.status = 'in_progress' and jobtrace_applications.status = 'saved' then now()
				when excluded.status = 'in_progress' and jobtrace_applications.status = 'in_progress' and jobtrace_applications.in_progress_started_at is null then now()
				else jobtrace_applications.in_progress_started_at
			end,
			in_progress_reminded_at = case
				when (jobtrace_applications.status = 'saved' and excluded.status in ('in_progress', 'applied'))
					or (jobtrace_applications.status = 'in_progress' and excluded.status = 'applied') then null
				else jobtrace_applications.in_progress_reminded_at
			end,
			in_progress_reminder_count = case
				when (jobtrace_applications.status = 'saved' and excluded.status in ('in_progress', 'applied'))
					or (jobtrace_applications.status = 'in_progress' and excluded.status = 'applied') then 0
				else jobtrace_applications.in_progress_reminder_count
			end,
			job_title = case when jobtrace_applications.job_title in ('','Job application') and $14 <> '' then $14 else jobtrace_applications.job_title end,
			job_company = case when (jobtrace_applications.job_company = '' or lower(jobtrace_applications.job_company) = regexp_replace(lower(split_part(split_part(excluded.canonical_url, '://', 2), '/', 1)), '^www\.', '')) and $15 <> '' then $15 else jobtrace_applications.job_company end,
			source_url = coalesce(nullif(excluded.source_url, ''), jobtrace_applications.source_url),
			ats_provider = case when excluded.ats_provider <> 'generic' and excluded.ats_tenant <> '' and excluded.external_job_id <> '' then excluded.ats_provider else jobtrace_applications.ats_provider end,
			ats_tenant = case when excluded.ats_provider <> 'generic' and excluded.ats_tenant <> '' and excluded.external_job_id <> '' then excluded.ats_tenant else jobtrace_applications.ats_tenant end,
			external_job_id = case when excluded.ats_provider <> 'generic' and excluded.ats_tenant <> '' and excluded.external_job_id <> '' then excluded.external_job_id else jobtrace_applications.external_job_id end,
			capture_payload = jobtrace_applications.capture_payload || coalesce((select jsonb_object_agg(field.key, field.value)
                from jsonb_each(excluded.capture_payload) as field
                where field.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)
                  and (field.key <> 'description' or position(coalesce(jobtrace_applications.capture_payload->>'description', '') in (field.value #>> '{}')) > 0)), '{}'::jsonb),
			detection_payload = `+extensionDetectionMergeSQL("jobtrace_applications.detection_payload", "excluded.detection_payload")+`,
			last_client_event_id = case when excluded.last_client_event_id <> '' then excluded.last_client_event_id else jobtrace_applications.last_client_event_id end,
			applied_at = case when excluded.status = 'applied' and jobtrace_applications.status in ('saved', 'in_progress', 'applied') then coalesce(jobtrace_applications.applied_at, excluded.applied_at, now()) else jobtrace_applications.applied_at end,
			updated_at = now()
		returning id::text, source_url, canonical_url, ats_provider, ats_tenant, external_job_id,
			detection_payload, (xmax = 0) as created
	`, pid, input.Status, insertTitle, insertCompany, input.AppliedAt, input.SourceURL,
		input.CanonicalURL, input.ATSProvider, input.ATSTenant, input.ExternalJobID, input.CapturePayload,
		input.DetectionPayload, input.ClientEventID, input.Title, input.Company, applicationID).Scan(
		&record.ApplicationID,
		&record.SourceURL,
		&record.CanonicalURL,
		&record.ATSProvider,
		&record.ATSTenant,
		&record.ExternalJobID,
		&record.Detection,
		&created,
	)
	if database.IsUniqueViolation(err) {
		existing, lookupErr := r.FindExtensionCapture(ctx, profileID, input.lookup())
		if lookupErr != nil {
			return ExtensionCaptureRecord{}, false, lookupErr
		}
		if existing != nil {
			updated, updateErr := r.updateMatchedCapture(ctx, pid, existing, input)
			return updated, false, updateErr
		}
	}
	if err != nil {
		return ExtensionCaptureRecord{}, false, err
	}
	record.MatchedBy = "canonicalUrl"
	if created {
		record.MatchedBy = "new"
	}
	r.promoteOrLinkExtensionJob(ctx, pid, record.ApplicationID, input)
	return record, created, nil
}

func (r *Repository) updateMatchedCapture(ctx context.Context, pid pgtype.UUID, existing *ExtensionCaptureRecord, input ExtensionCaptureInput) (ExtensionCaptureRecord, error) {
	if existing.MatchedBy == matchedBySameJob || existing.MatchedBy == matchedBySeenOn {
		return r.attachSameJobCapture(ctx, pid, existing, input)
	}
	updated, err := resolveExistingExtensionCapture(ctx, r.db.Pool(), pid, existing, input)
	if err == nil {
		r.promoteOrLinkExtensionJob(ctx, pid, updated.ApplicationID, input)
	}
	return updated, err
}

func resolveExistingExtensionCapture(ctx context.Context, queryer extensionRowQueryer, pid pgtype.UUID, existing *ExtensionCaptureRecord, input ExtensionCaptureInput) (ExtensionCaptureRecord, error) {
	if existing == nil {
		return ExtensionCaptureRecord{}, errors.New("extension capture not found")
	}
	if existing.MatchedBy == "clientEventId" {
		return *existing, nil
	}
	if input.ATSProvider == "generic" || input.ATSTenant == "" || input.ExternalJobID == "" {
		input.ATSProvider = existing.ATSProvider
		input.ATSTenant = existing.ATSTenant
		input.ExternalJobID = existing.ExternalJobID
	}
	uid, err := database.ParseUUID(existing.ApplicationID)
	if err != nil {
		return ExtensionCaptureRecord{}, err
	}
	updated := *existing
	err = queryer.QueryRow(ctx, `
		update jobs.jobtrace_applications
		set source_url = coalesce(nullif($3, ''), source_url),
			canonical_url = case when canonical_url = '' and not exists (
				select 1 from jobs.jobtrace_applications other
				where other.profile_id = $2 and other.canonical_url = $4 and other.id <> $1
			) then $4 else canonical_url end,
			ats_provider = case when held.taken then ats_provider else $5 end,
			ats_tenant = case when held.taken then ats_tenant else $6 end,
			external_job_id = case when held.taken then external_job_id else $7 end,
			last_client_event_id = case when $8 <> '' then $8 else last_client_event_id end,
			job_title = case when job_title in ('', 'Job application') and $9 <> '' then $9 else job_title end,
			job_company = case when (job_company = '' or lower(job_company) = regexp_replace(lower(split_part(split_part($4, '://', 2), '/', 1)), '^www\.', '')) and $10 <> '' then $10 else job_company end,
			status = case
				when not $15 and status = 'saved' and $11 in ('in_progress', 'applied') then $11
				when not $15 and status = 'in_progress' and $11 = 'applied' then $11
				else status
			end,
			in_progress_started_at = case
				when not $15 and status = 'saved' and $11 = 'in_progress' then now()
				when not $15 and status = 'in_progress' and $11 = 'in_progress' and in_progress_started_at is null then now()
				else in_progress_started_at
			end,
			in_progress_reminded_at = case
				when not $15 and ((status = 'saved' and $11 in ('in_progress', 'applied')) or (status = 'in_progress' and $11 = 'applied')) then null
				else in_progress_reminded_at
			end,
			in_progress_reminder_count = case
				when not $15 and ((status = 'saved' and $11 in ('in_progress', 'applied')) or (status = 'in_progress' and $11 = 'applied')) then 0
				else in_progress_reminder_count
			end,
			applied_at = case when not $15 and $11 = 'applied' and status in ('saved', 'in_progress', 'applied') then coalesce(applied_at, $12, now()) else applied_at end,
			capture_payload = capture_payload || coalesce((select jsonb_object_agg(field.key, field.value)
                from jsonb_each($13::jsonb) as field
                where field.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)
                  and (field.key <> 'description' or position(coalesce(capture_payload->>'description', '') in (field.value #>> '{}')) > 0)), '{}'::jsonb),
			detection_payload = `+extensionDetectionMergeSQL("detection_payload", "$14::jsonb")+`,
			updated_at = now()
		from (select exists (
			select 1 from jobs.jobtrace_applications other
			where other.profile_id = $2 and other.id <> $1
			  and $5 <> '' and $6 <> '' and $7 <> ''
			  and other.ats_provider = $5 and other.ats_tenant = $6 and other.external_job_id = $7
		) as taken) held
		where id = $1 and profile_id = $2
		returning source_url, canonical_url, ats_provider, ats_tenant, external_job_id, detection_payload
	`, uid, pid, input.SourceURL, input.CanonicalURL, input.ATSProvider, input.ATSTenant, input.ExternalJobID,
		input.ClientEventID, input.Title, input.Company, input.Status, input.AppliedAt,
		input.CapturePayload, input.DetectionPayload, input.RefreshOnly).Scan(
		&updated.SourceURL,
		&updated.CanonicalURL,
		&updated.ATSProvider,
		&updated.ATSTenant,
		&updated.ExternalJobID,
		&updated.Detection,
	)
	if err != nil {
		return ExtensionCaptureRecord{}, err
	}
	return updated, nil
}

// ApplyExtensionCaptureEdits writes a capture's notes and lead fields to an
// existing application unless the row is newer than observedUpdatedAt (to the
// millisecond) or clientEventID was the last event applied to it. The check
// and the write share one transaction under the row lock.
func (r *Repository) ApplyExtensionCaptureEdits(ctx context.Context, profileID, applicationID string, upd ApplicationUpdate, clientEventID string, observedUpdatedAt *time.Time) (extensionEditResult, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	uid, ok := database.ResourceUUID(applicationID)
	if !ok {
		return extensionEditsMissing, nil
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var stale bool
	err = tx.QueryRow(ctx, `
		select ($3 <> '' and last_client_event_id = $3)
			or coalesce(date_trunc('milliseconds', updated_at) > date_trunc('milliseconds', $4::timestamptz), false)
		from jobs.jobtrace_applications
		where id = $1 and profile_id = $2
		for update
	`, uid, pid, clientEventID, observedUpdatedAt).Scan(&stale)
	if database.IsNoRows(err) {
		return extensionEditsMissing, nil
	}
	if err != nil {
		return 0, err
	}
	if stale {
		return extensionEditsKept, nil
	}
	if upd.Notes != nil {
		if _, err := postgres.New(tx).UpdateJobtraceApplication(ctx, postgres.UpdateJobtraceApplicationParams{
			Notes: database.OptionalText(upd.Notes), ID: uid, ProfileID: pid,
		}); err != nil {
			return 0, err
		}
	}
	if err := applyApplicationLeadUpdate(ctx, tx, uid, pid, upd); err != nil {
		return 0, err
	}
	return extensionEditsApplied, tx.Commit(ctx)
}
