package employer

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type preferenceDefault struct {
	Event   string
	Channel string
	Cadence string
	Enabled bool
}

var candidatePreferenceDefaults = []preferenceDefault{
	{Event: "*", Channel: "in_app", Cadence: "immediate", Enabled: true},
	{Event: "reply", Channel: "email", Cadence: "immediate", Enabled: true},
	{Event: "interview", Channel: "email", Cadence: "immediate", Enabled: true},
	{Event: "stage_change", Channel: "email", Cadence: "immediate", Enabled: true},
	{Event: "job_match", Channel: "email", Cadence: "daily", Enabled: true},
	{Event: "in_progress_reminder", Channel: "email", Cadence: "daily", Enabled: true},
	{Event: "ai_apply_needs_you", Channel: "email", Cadence: "immediate", Enabled: true},
	{Event: "*", Channel: "web_push", Cadence: "off", Enabled: false},
}

var employerPreferenceDefaults = []preferenceDefault{
	{Event: "*", Channel: "in_app", Cadence: "immediate", Enabled: true},
	{Event: "new_application", Channel: "email", Cadence: "immediate", Enabled: true},
	{Event: "candidate_reply", Channel: "email", Cadence: "immediate", Enabled: true},
	{Event: "interview", Channel: "email", Cadence: "immediate", Enabled: true},
	{Event: "stage_change", Channel: "email", Cadence: "immediate", Enabled: true},
	{Event: "*", Channel: "web_push", Cadence: "off", Enabled: false},
}

// knownPreferenceEvent is whether workspace has a preference row for event:
// the events it seeds by default, each of which includes the "*" wildcard.
// Anything else (a typo, or the employer-only candidate_reply on the
// candidate side) would be stored but never consulted.
func knownPreferenceEvent(workspace, event string) bool {
	defaults := candidatePreferenceDefaults
	if workspace == "employer" {
		defaults = employerPreferenceDefaults
	}
	for _, pref := range defaults {
		if pref.Event == event {
			return true
		}
	}
	return false
}

type preferenceExecer interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}

type preferenceQuerier interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func ensureDefaultPreferencesExec(ctx context.Context, exec preferenceExecer, profileID, organizationID, workspace string) error {
	defaults := candidatePreferenceDefaults
	if workspace == "employer" {
		defaults = employerPreferenceDefaults
	}
	events := make([]string, len(defaults))
	channels := make([]string, len(defaults))
	cadences := make([]string, len(defaults))
	enableds := make([]bool, len(defaults))
	for i, pref := range defaults {
		events[i] = pref.Event
		channels[i] = pref.Channel
		cadences[i] = pref.Cadence
		enableds[i] = pref.Enabled
	}
	_, err := exec.Exec(ctx, `
		insert into jobs.notification_preferences(
		  profile_id, organization_id, workspace, event, channel, cadence, enabled
		)
		select $1::uuid, nullif($2, '')::uuid, $3, d.event, d.channel, d.cadence, d.enabled
		from unnest($4::text[], $5::text[], $6::text[], $7::bool[]) as d(event, channel, cadence, enabled)
		where not exists (
		  select 1 from jobs.notification_preferences p
		  where p.profile_id = $1::uuid
		    and p.organization_id is not distinct from nullif($2, '')::uuid
		    and p.workspace = $3 and p.event = d.event and p.channel = d.channel
		)
		on conflict do nothing`,
		profileID, organizationID, workspace, events, channels, cadences, enableds)
	return err
}

func (r *Repository) EnsureDefaultPreferences(ctx context.Context, profileID, organizationID, workspace string) error {
	return ensureDefaultPreferencesExec(ctx, r.db.Pool(), profileID, organizationID, workspace)
}

func listPreferencesQuery(ctx context.Context, q preferenceQuerier, profileID, organizationID, workspace string) ([]NotificationPreference, error) {
	rows, err := q.Query(ctx, `
		select id::text, profile_id::text, coalesce(organization_id::text, ''),
		  workspace, event, channel, cadence, enabled, timezone,
		  case when quiet_hours_start is null then null else to_char(quiet_hours_start, 'HH24:MI') end,
		  case when quiet_hours_end is null then null else to_char(quiet_hours_end, 'HH24:MI') end
		from jobs.notification_preferences
		where profile_id=$1::uuid
		  and organization_id is not distinct from nullif($2, '')::uuid
		  and workspace=$3
		order by channel, event`, profileID, organizationID, workspace)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]NotificationPreference, 0)
	for rows.Next() {
		var pref NotificationPreference
		if err := rows.Scan(
			&pref.ID, &pref.ProfileID, &pref.OrganizationID, &pref.Workspace,
			&pref.Event, &pref.Channel, &pref.Cadence, &pref.Enabled, &pref.Timezone,
			&pref.QuietHoursStart, &pref.QuietHoursEnd,
		); err != nil {
			return nil, err
		}
		// A row for an unknown event (stored before events were checked) is
		// never consulted; hiding it keeps a client that saves back every row
		// it loaded from tripping the event check.
		if !knownPreferenceEvent(workspace, pref.Event) {
			continue
		}
		out = append(out, pref)
	}
	return out, rows.Err()
}

func (r *Repository) ListPreferences(ctx context.Context, profileID, organizationID, workspace string) ([]NotificationPreference, error) {
	if err := r.EnsureDefaultPreferences(ctx, profileID, organizationID, workspace); err != nil {
		return nil, err
	}
	return listPreferencesQuery(ctx, r.db.Pool(), profileID, organizationID, workspace)
}

func (r *Repository) PutPreferences(ctx context.Context, profileID, organizationID, workspace string, preferences []NotificationPreference) ([]NotificationPreference, error) {
	if len(preferences) == 0 {
		return r.ListPreferences(ctx, profileID, organizationID, workspace)
	}
	events := make([]string, len(preferences))
	channels := make([]string, len(preferences))
	cadences := make([]string, len(preferences))
	enableds := make([]bool, len(preferences))
	timezones := make([]string, len(preferences))
	quietStarts := make([]string, len(preferences))
	quietEnds := make([]string, len(preferences))
	for i, pref := range preferences {
		events[i] = pref.Event
		channels[i] = pref.Channel
		cadences[i] = pref.Cadence
		enableds[i] = pref.Enabled
		timezones[i] = pref.Timezone
		quietStarts[i] = stringValue(pref.QuietHoursStart)
		quietEnds[i] = stringValue(pref.QuietHoursEnd)
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer database.RollbackTx(ctx, tx)
	if _, err := tx.Exec(ctx, `
		update jobs.notification_preferences p
		set cadence = u.cadence,
		  enabled = u.enabled,
		  timezone = u.timezone,
		  quiet_hours_start = nullif(u.quiet_start, '')::time,
		  quiet_hours_end = nullif(u.quiet_end, '')::time,
		  updated_at = now()
		from unnest($4::text[], $5::text[], $6::text[], $7::bool[], $8::text[], $9::text[], $10::text[])
		  as u(event, channel, cadence, enabled, timezone, quiet_start, quiet_end)
		where p.profile_id = $1::uuid
		  and p.organization_id is not distinct from nullif($2, '')::uuid
		  and p.workspace = $3 and p.event = u.event and p.channel = u.channel`,
		profileID, organizationID, workspace,
		events, channels, cadences, enableds, timezones, quietStarts, quietEnds); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
		insert into jobs.notification_preferences(
		  profile_id, organization_id, workspace, event, channel, cadence,
		  enabled, timezone, quiet_hours_start, quiet_hours_end
		)
		select $1::uuid, nullif($2, '')::uuid, $3, u.event, u.channel, u.cadence,
		  u.enabled, u.timezone, nullif(u.quiet_start, '')::time, nullif(u.quiet_end, '')::time
		from unnest($4::text[], $5::text[], $6::text[], $7::bool[], $8::text[], $9::text[], $10::text[])
		  as u(event, channel, cadence, enabled, timezone, quiet_start, quiet_end)
		where not exists (
		  select 1 from jobs.notification_preferences p
		  where p.profile_id = $1::uuid
		    and p.organization_id is not distinct from nullif($2, '')::uuid
		    and p.workspace = $3 and p.event = u.event and p.channel = u.channel
		)
		on conflict do nothing`,
		profileID, organizationID, workspace,
		events, channels, cadences, enableds, timezones, quietStarts, quietEnds); err != nil {
		return nil, err
	}
	if err := ensureDefaultPreferencesExec(ctx, tx, profileID, organizationID, workspace); err != nil {
		return nil, err
	}
	out, err := listPreferencesQuery(ctx, tx, profileID, organizationID, workspace)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return out, nil
}

func stringValue(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

// notificationPageSize is how many events of each scope one stream read returns.
const notificationPageSize = 100

// NotificationReplayStart returns the cursors from which the newest page of
// each scope is replayed. A stream opened without a cursor would otherwise
// replay the member's whole history, a page per poll.
func (r *Repository) NotificationReplayStart(ctx context.Context, profileID, organizationID string) (candidateAfter, employerAfter int64, err error) {
	err = r.db.Pool().QueryRow(ctx, `
		select
		  coalesce((
		    select id from jobs.jobtrace_notifications
		    where profile_id=$1::uuid
		      and not (kind='ai_apply' and application_id is null and body like 'ai-apply-run:%')
		    order by id desc offset $3 limit 1), 0),
		  coalesce((
		    select id from jobs.employer_notifications
		    where profile_id=$1::uuid and organization_id=nullif($2, '')::uuid
		    order by id desc offset $3 limit 1), 0)`,
		profileID, organizationID, notificationPageSize).Scan(&candidateAfter, &employerAfter)
	return candidateAfter, employerAfter, err
}

func (r *Repository) ListNotificationEvents(ctx context.Context, profileID, organizationID string, candidateAfter, employerAfter int64) ([]NotificationEvent, int64, int64, error) {
	if r.profileLookup == nil {
		return nil, candidateAfter, employerAfter, errors.New("profile lookup is required")
	}
	profile, err := r.profileLookup.ProfileSummaryByID(ctx, profileID)
	if err != nil {
		return nil, candidateAfter, employerAfter, err
	}
	if profile == nil || profile.IsAnonymous || profile.AccountStatus == "suspended" {
		return nil, candidateAfter, employerAfter, errors.New("account is not active")
	}
	events := make([]NotificationEvent, 0)
	rows, err := r.db.Pool().Query(ctx, `
		select id, kind, title, body, created_at
		from jobs.jobtrace_notifications
		where profile_id=$1::uuid and id > $2
		  and not (kind='ai_apply' and application_id is null and body like 'ai-apply-run:%')
		order by id limit $3`, profileID, candidateAfter, notificationPageSize)
	if err != nil {
		return nil, candidateAfter, employerAfter, err
	}
	for rows.Next() {
		var event NotificationEvent
		event.Scope = "candidate"
		if err := rows.Scan(&event.ID, &event.Kind, &event.Title, &event.Body, &event.CreatedAt); err != nil {
			rows.Close()
			return nil, candidateAfter, employerAfter, err
		}
		if event.ID > candidateAfter {
			candidateAfter = event.ID
		}
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, candidateAfter, employerAfter, err
	}
	rows.Close()
	if organizationID == "" {
		return events, candidateAfter, employerAfter, nil
	}
	rows, err = r.db.Pool().Query(ctx, `
		select id, organization_id::text, kind, title, body, created_at
		from jobs.employer_notifications
		where profile_id=$1::uuid and organization_id=$2::uuid and id > $3
		order by id limit $4`, profileID, organizationID, employerAfter, notificationPageSize)
	if err != nil {
		return nil, candidateAfter, employerAfter, err
	}
	defer rows.Close()
	for rows.Next() {
		var event NotificationEvent
		event.Scope = "employer"
		if err := rows.Scan(
			&event.ID, &event.OrganizationID, &event.Kind,
			&event.Title, &event.Body, &event.CreatedAt,
		); err != nil {
			return nil, candidateAfter, employerAfter, err
		}
		if event.ID > employerAfter {
			employerAfter = event.ID
		}
		events = append(events, event)
	}
	return events, candidateAfter, employerAfter, rows.Err()
}

func normalizePreference(pref NotificationPreference) NotificationPreference {
	pref.Event = strings.TrimSpace(pref.Event)
	pref.Channel = strings.TrimSpace(pref.Channel)
	pref.Cadence = strings.TrimSpace(pref.Cadence)
	pref.Timezone = strings.TrimSpace(pref.Timezone)
	pref.QuietHoursStart = normalizeQuietHour(pref.QuietHoursStart)
	pref.QuietHoursEnd = normalizeQuietHour(pref.QuietHoursEnd)
	if pref.Timezone == "" {
		pref.Timezone = "UTC"
	}
	return pref
}

func normalizeQuietHour(value *string) *string {
	if value == nil {
		return nil
	}
	normalized := strings.TrimSpace(*value)
	if normalized == "" {
		return nil
	}
	return &normalized
}

func validPreference(pref NotificationPreference) bool {
	if pref.Event == "" || len(pref.Event) > 80 {
		return false
	}
	if pref.Channel != "in_app" && pref.Channel != "email" && pref.Channel != "web_push" {
		return false
	}
	if pref.Cadence != "immediate" && pref.Cadence != "daily" &&
		pref.Cadence != "weekly" && pref.Cadence != "off" {
		return false
	}
	if !validTimezone(pref.Timezone) {
		return false
	}
	if (pref.QuietHoursStart == nil) != (pref.QuietHoursEnd == nil) {
		return false
	}
	for _, value := range []*string{pref.QuietHoursStart, pref.QuietHoursEnd} {
		if value != nil {
			if _, err := time.Parse("15:04", *value); err != nil {
				return false
			}
		}
	}
	if pref.QuietHoursStart != nil && *pref.QuietHoursStart == *pref.QuietHoursEnd {
		return false
	}
	return true
}

func notificationPreferenceProviderAvailable(pref NotificationPreference) bool {
	return pref.Channel != "web_push" || !pref.Enabled
}

func notificationPreferenceEvent(scope, kind string) string {
	switch kind {
	case "employer_stage_change", "applicant_stage_change":
		return "stage_change"
	case "interview_scheduled", "interview_updated", "interview_reminder", "interview_request":
		return "interview"
	case "employer_reply", "email_reply":
		return "reply"
	case "saved_search", "autopilot":
		return "job_match"
	case "candidate_reply":
		if scope == "employer" {
			return "candidate_reply"
		}
		return "reply"
	default:
		return kind
	}
}

type notificationDisposition int

const (
	notificationDeliver notificationDisposition = iota
	notificationSuppress
	notificationDefer
)

func notificationDispositionAt(preferences []NotificationPreference, event, channel string, at time.Time) notificationDisposition {
	var selected *NotificationPreference
	for i := range preferences {
		pref := &preferences[i]
		if pref.Channel != channel || pref.Event != event && pref.Event != "*" {
			continue
		}
		if selected == nil || pref.Event == event {
			selected = pref
		}
		if pref.Event == event {
			break
		}
	}
	if selected == nil {
		return notificationDeliver
	}
	if !selected.Enabled || selected.Cadence == "off" {
		return notificationSuppress
	}
	if selected.QuietHoursStart == nil || selected.QuietHoursEnd == nil {
		return notificationDeliver
	}
	location, err := time.LoadLocation(selected.Timezone)
	if err != nil {
		return notificationSuppress
	}
	local := at.In(location)
	current := local.Hour()*60 + local.Minute()
	start, _ := time.Parse("15:04", *selected.QuietHoursStart)
	end, _ := time.Parse("15:04", *selected.QuietHoursEnd)
	startMinute := start.Hour()*60 + start.Minute()
	endMinute := end.Hour()*60 + end.Minute()
	quiet := current >= startMinute && current < endMinute
	if startMinute > endMinute {
		quiet = current >= startMinute || current < endMinute
	}
	if quiet {
		return notificationDefer
	}
	return notificationDeliver
}
