package notify

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type Workspace string

const (
	WorkspaceCandidate Workspace = "candidate"
	WorkspaceEmployer  Workspace = "employer"
)

type DBTX interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	Query(context.Context, string, ...any) (pgx.Rows, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

type Params struct {
	ProfileID         string
	OrganizationID    string
	Workspace         Workspace
	Event             string
	DedupeKey         string
	Subject           string
	Body              string
	EmployerMessageID *int64
	// DigestKey, when set, merges every daily or weekly mail of this kind
	// that is due at the same time into one row; DigestSubject titles it.
	DigestKey     string
	DigestSubject string
}

type emailPreference struct {
	Event           string
	Cadence         string
	Enabled         bool
	Timezone        string
	QuietHoursStart string
	QuietHoursEnd   string
}

func Enqueue(ctx context.Context, db DBTX, profiles jobcontract.ProfileLookupPort, params Params) (bool, error) {
	params, err := normalizeParams(params)
	if err != nil {
		return false, err
	}
	if profiles == nil {
		return false, fmt.Errorf("profile lookup is required")
	}
	profile, err := profiles.ProfileSummaryByID(ctx, params.ProfileID)
	if err != nil {
		return false, fmt.Errorf("resolve notification email recipient: %w", err)
	}
	if profile == nil || profile.IsAnonymous || profile.EmailVerifiedAt == nil || profile.EmailVerifiedAt.IsZero() {
		return false, nil
	}
	toAddress := strings.ToLower(strings.TrimSpace(profile.Email))
	if toAddress == "" {
		return false, nil
	}
	if params.Workspace == WorkspaceEmployer {
		var member bool
		err = db.QueryRow(ctx, `
			select exists (
			  select 1
			  from jobs.employer_memberships membership
			  where membership.organization_id=$1::uuid
			    and membership.profile_id=$2::uuid
			    and membership.status='active'
			)`,
			params.OrganizationID, params.ProfileID,
		).Scan(&member)
		if err != nil {
			return false, fmt.Errorf("resolve notification email recipient: %w", err)
		}
		if !member {
			return false, nil
		}
	}
	parsed, err := mail.ParseAddress(toAddress)
	if err != nil || !strings.EqualFold(parsed.Address, toAddress) {
		return false, nil //nolint:nilerr // unsendable address skips enqueue without failing caller
	}

	preference, err := resolveDeliveryPreference(ctx, db, params)
	if err != nil {
		return false, err
	}
	if !preference.Enabled || preference.Cadence == "off" {
		return false, nil
	}
	scheduledFor, err := scheduledAt(
		time.Now().UTC(),
		preference.Cadence,
		preference.Timezone,
		preference.QuietHoursStart,
		preference.QuietHoursEnd,
	)
	if err != nil {
		return false, fmt.Errorf("schedule notification email: %w", err)
	}

	if params.DigestKey != "" && preference.Cadence != "immediate" {
		digestKey := params.DigestKey + ":" + scheduledFor.UTC().Format(time.RFC3339)
		if utf8.RuneCountInString(digestKey) <= 240 {
			ok, err := insertOutbox(ctx, db, params, toAddress, preference.Cadence, scheduledFor, digestKey, true)
			if err != nil || ok {
				return ok, err
			}
			// The digest row is already being sent: queue this one on its own.
		}
	}
	return insertOutbox(ctx, db, params, toAddress, preference.Cadence, scheduledFor, params.DedupeKey, false)
}

func insertOutbox(ctx context.Context, db DBTX, params Params, toAddress, cadence string, scheduledFor time.Time, dedupeKey string, merge bool) (bool, error) {
	onConflict := "on conflict do nothing"
	if merge {
		onConflict = `on conflict (profile_id, (coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid)), workspace, event, dedupe_key)
		do update set
		  body_text = left(outbox.body_text || E'\n\n' || excluded.body_text, 100000),
		  subject = coalesce(nullif($12::text, ''), excluded.subject),
		  updated_at = now()
		where outbox.delivered_at is null and outbox.dead_lettered_at is null
		  and outbox.suppressed_at is null and outbox.lease_token = ''`
	}
	args := []any{
		params.ProfileID, params.OrganizationID, string(params.Workspace),
		params.Event, dedupeKey, toAddress, params.Subject, params.Body,
		params.EmployerMessageID, cadence, scheduledFor,
	}
	if merge {
		args = append(args, strings.TrimSpace(params.DigestSubject))
	}
	var id int64
	err := db.QueryRow(ctx, `
		insert into jobs.notification_email_outbox as outbox(
		  profile_id, organization_id, workspace, event, dedupe_key,
		  to_address, subject, body_text, employer_message_id, cadence,
		  scheduled_for, next_attempt_at
		) values (
		  $1::uuid, nullif($2, '')::uuid, $3, $4, $5,
		  $6, $7, $8, $9, $10, $11, $11
		)
		`+onConflict+`
		returning id`, args...).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("enqueue notification email: %w", err)
	}
	return true, nil
}

func listEmailPreferences(ctx context.Context, db DBTX, params Params) ([]emailPreference, error) {
	rows, err := db.Query(ctx, `
		select event, cadence, enabled, coalesce(nullif(timezone, ''), 'UTC'),
		  coalesce(to_char(quiet_hours_start, 'HH24:MI'), ''),
		  coalesce(to_char(quiet_hours_end, 'HH24:MI'), '')
		from jobs.notification_preferences
		where profile_id=$1::uuid
		  and organization_id is not distinct from nullif($2, '')::uuid
		  and workspace=$3
		  and channel='email'
		  and event in ($4, '*')
		order by updated_at desc`,
		params.ProfileID, params.OrganizationID, string(params.Workspace), params.Event,
	)
	if err != nil {
		return nil, fmt.Errorf("resolve notification email preference: %w", err)
	}
	defer rows.Close()
	preferences := make([]emailPreference, 0, 2)
	for rows.Next() {
		var preference emailPreference
		if err := rows.Scan(
			&preference.Event,
			&preference.Cadence,
			&preference.Enabled,
			&preference.Timezone,
			&preference.QuietHoursStart,
			&preference.QuietHoursEnd,
		); err != nil {
			return nil, err
		}
		preferences = append(preferences, preference)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return preferences, nil
}

func selectEmailPreference(workspace Workspace, event string, preferences []emailPreference) emailPreference {
	selected := defaultEmailPreference(workspace, event)
	for _, preference := range preferences {
		if preference.Event == event {
			return preference
		}
		if preference.Event == "*" {
			selected = preference
		}
	}
	return selected
}

func defaultEmailPreference(workspace Workspace, event string) emailPreference {
	cadence := "off"
	enabled := false
	switch workspace {
	case WorkspaceCandidate:
		switch event {
		case "reply", "interview", "stage_change", "ai_apply_needs_you":
			cadence, enabled = "immediate", true
		case "job_match", "in_progress_reminder":
			cadence, enabled = "daily", true
		}
	case WorkspaceEmployer:
		switch event {
		case "new_application", "candidate_reply", "interview", "stage_change":
			cadence, enabled = "immediate", true
		}
	}
	return emailPreference{
		Event:    event,
		Cadence:  cadence,
		Enabled:  enabled,
		Timezone: "UTC",
	}
}

func normalizeParams(params Params) (Params, error) {
	params.ProfileID = strings.TrimSpace(params.ProfileID)
	params.OrganizationID = strings.TrimSpace(params.OrganizationID)
	params.Event = strings.ToLower(strings.TrimSpace(params.Event))
	params.DedupeKey = strings.TrimSpace(params.DedupeKey)
	params.Subject = strings.TrimSpace(params.Subject)
	params.DigestSubject = strings.TrimSpace(params.DigestSubject)
	if params.ProfileID == "" {
		return params, fmt.Errorf("profile id is required")
	}
	switch params.Workspace {
	case WorkspaceCandidate:
		if params.OrganizationID != "" {
			return params, fmt.Errorf("candidate notifications cannot have an organization")
		}
	case WorkspaceEmployer:
		if params.OrganizationID == "" {
			return params, fmt.Errorf("employer notifications require an organization")
		}
	default:
		return params, fmt.Errorf("invalid notification workspace")
	}
	if params.Event == "" || utf8.RuneCountInString(params.Event) > 80 {
		return params, fmt.Errorf("event must contain 1 to 80 characters")
	}
	if params.DedupeKey == "" || utf8.RuneCountInString(params.DedupeKey) > 240 {
		return params, fmt.Errorf("dedupe key must contain 1 to 240 characters")
	}
	if params.Subject == "" || utf8.RuneCountInString(params.Subject) > 240 ||
		strings.ContainsAny(params.Subject, "\r\n") {
		return params, fmt.Errorf("subject must be a single line of 1 to 240 characters")
	}
	if params.DigestSubject != "" && (utf8.RuneCountInString(params.DigestSubject) > 240 ||
		strings.ContainsAny(params.DigestSubject, "\r\n")) {
		return params, fmt.Errorf("digest subject must be a single line of at most 240 characters")
	}
	if strings.TrimSpace(params.Body) == "" || utf8.RuneCountInString(params.Body) > 100_000 {
		return params, fmt.Errorf("body must contain 1 to 100000 characters")
	}
	if params.EmployerMessageID != nil && *params.EmployerMessageID <= 0 {
		return params, fmt.Errorf("employer message id must be positive")
	}
	return params, nil
}
