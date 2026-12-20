package jobs

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

var interviewEventStatuses = map[string]bool{
	"action_required": true,
	"scheduled":       true,
	"completed":       true,
	"dismissed":       true,
}

const interviewEventQueryPageSize int32 = 500

var ErrFirstPartyInterviewReadOnly = errors.New("first-party interviews are managed by the employer")

const listFirstPartyInterviewEventsSQL = `
	select interview.id::text, submission.candidate_profile_id::text,
	  coalesce((
	    select thread.id::text
	    from linear_job.employer_message_threads thread
	    where thread.submission_id=submission.id
	      and thread.organization_id=submission.organization_id
	    limit 1
	  ), ''),
	  submission.private_application_id::text,
	  coalesce(submission.catalog_job_id::text, ''),
	  interview.status, posting.title, organization.name,
	  interview.starts_at, interview.ends_at, interview.timezone,
	  interview.location, interview.meeting_url,
	  interview.created_at, interview.updated_at
	from linear_job.employer_interviews interview
	join linear_job.employer_application_submissions submission
	  on submission.id=interview.submission_id
	  and submission.organization_id=interview.organization_id
	join linear_job.employer_job_postings posting
	  on posting.id=submission.posting_id
	  and posting.organization_id=submission.organization_id
	join linear_job.employer_organizations organization
	  on organization.id=submission.organization_id
	where submission.candidate_profile_id=$1::uuid
	  and submission.private_application_id is not null
	  and posting.application_route='internal'
	  and organization.verification_status in ('verified', 'manual_verified')
	  and ($2 or interview.status='scheduled')
	order by interview.starts_at, interview.id
	limit 500`

func optionalInterviewUUID(raw string) (pgtype.UUID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return pgtype.UUID{}, nil
	}
	return database.ParseUUID(raw)
}

func optionalInterviewTime(value *time.Time) pgtype.Timestamptz {
	if value == nil || value.IsZero() {
		return pgtype.Timestamptz{}
	}
	return pgtype.Timestamptz{Time: value.UTC(), Valid: true}
}

func interviewTimePtr(value pgtype.Timestamptz) *time.Time {
	if !value.Valid {
		return nil
	}
	t := value.Time.UTC()
	return &t
}

func interviewEventFromFields(
	id string,
	profileID pgtype.UUID,
	sourceMessageID int64,
	threadID, applicationID, jobID, status, title, counterpart, summary string,
	confidence int32,
	startsAt, endsAt pgtype.Timestamptz,
	timezone, location, actionURL string,
	createdAt, updatedAt pgtype.Timestamptz,
) InterviewEvent {
	return InterviewEvent{
		ID:              id,
		ProfileID:       database.PgUUIDString(profileID),
		Source:          "apply_mail",
		SourceMessageID: sourceMessageID,
		ThreadID:        threadID,
		ApplicationID:   applicationID,
		JobID:           jobID,
		Status:          status,
		Title:           title,
		Counterpart:     counterpart,
		Summary:         summary,
		Confidence:      int(confidence),
		StartsAt:        interviewTimePtr(startsAt),
		EndsAt:          interviewTimePtr(endsAt),
		Timezone:        timezone,
		Location:        location,
		ActionURL:       actionURL,
		CreatedAt:       database.PgTimestamptzTime(createdAt),
		UpdatedAt:       database.PgTimestamptzTime(updatedAt),
	}
}

type firstPartyInterviewFields struct {
	ID               string
	ProfileID        string
	ThreadID         string
	ApplicationID    string
	JobID            string
	Status           string
	JobTitle         string
	OrganizationName string
	StartsAt         time.Time
	EndsAt           time.Time
	Timezone         string
	Location         string
	MeetingURL       string
	CreatedAt        time.Time
	UpdatedAt        time.Time
}

func firstPartyInterviewEvent(fields firstPartyInterviewFields) InterviewEvent {
	startsAt := fields.StartsAt.UTC()
	endsAt := fields.EndsAt.UTC()
	return InterviewEvent{
		ID:            fields.ID,
		ProfileID:     fields.ProfileID,
		Source:        "first_party",
		ThreadID:      fields.ThreadID,
		ApplicationID: fields.ApplicationID,
		JobID:         fields.JobID,
		Status:        firstPartyInterviewStatus(fields.Status),
		Title:         "Interview: " + fields.JobTitle,
		Counterpart:   fields.OrganizationName,
		Summary:       "Interview with " + fields.OrganizationName + " for " + fields.JobTitle + ".",
		Confidence:    100,
		StartsAt:      &startsAt,
		EndsAt:        &endsAt,
		Timezone:      fields.Timezone,
		Location:      fields.Location,
		ActionURL:     fields.MeetingURL,
		CreatedAt:     fields.CreatedAt.UTC(),
		UpdatedAt:     fields.UpdatedAt.UTC(),
	}
}

func firstPartyInterviewStatus(status string) string {
	switch status {
	case "completed":
		return "completed"
	case "cancelled":
		return "dismissed"
	default:
		return "scheduled"
	}
}

func (r *Repository) UpsertInterviewEvent(ctx context.Context, in InterviewEventInput) (InterviewEvent, error) {
	pid, err := database.ParseUUID(in.ProfileID)
	if err != nil {
		return InterviewEvent{}, err
	}
	if in.SourceMessageID <= 0 {
		return InterviewEvent{}, fmt.Errorf("source message id required")
	}
	tid, err := database.ParseUUID(in.ThreadID)
	if err != nil {
		return InterviewEvent{}, err
	}
	applicationID, err := optionalInterviewUUID(in.ApplicationID)
	if err != nil {
		return InterviewEvent{}, err
	}
	jobID, err := optionalInterviewUUID(in.JobID)
	if err != nil {
		return InterviewEvent{}, err
	}
	status := "action_required"
	if in.StartsAt != nil && !in.StartsAt.IsZero() {
		status = "scheduled"
		if in.EndsAt == nil || !in.EndsAt.After(*in.StartsAt) {
			end := in.StartsAt.Add(30 * time.Minute)
			in.EndsAt = &end
		}
	}
	if in.Confidence < 0 {
		in.Confidence = 0
	} else if in.Confidence > 100 {
		in.Confidence = 100
	}
	title := clampLen(strings.TrimSpace(in.Title), 200)
	if title == "" {
		title = "Interview request"
	}
	row, err := r.db.Q.UpsertJobtraceInterviewEvent(ctx, postgres.UpsertJobtraceInterviewEventParams{
		ProfileID:       pid,
		SourceMessageID: in.SourceMessageID,
		ThreadID:        tid,
		ApplicationID:   applicationID,
		JobID:           jobID,
		Status:          status,
		Title:           title,
		Counterpart:     clampLen(strings.TrimSpace(in.Counterpart), 320),
		Summary:         clampLen(strings.TrimSpace(in.Summary), 1000),
		Confidence:      int32(in.Confidence),
		StartsAt:        optionalInterviewTime(in.StartsAt),
		EndsAt:          optionalInterviewTime(in.EndsAt),
		Timezone:        clampLen(strings.TrimSpace(in.Timezone), 100),
		Location:        clampLen(strings.TrimSpace(in.Location), 500),
		ActionUrl:       clampLen(strings.TrimSpace(in.ActionURL), 2000),
	})
	if err != nil {
		return InterviewEvent{}, err
	}
	return interviewEventFromFields(
		row.ID, row.ProfileID, row.SourceMessageID, row.ThreadID, row.ApplicationID, row.JobID,
		row.Status, row.Title, row.Counterpart, row.Summary, row.Confidence,
		row.StartsAt, row.EndsAt, row.Timezone, row.Location, row.ActionUrl,
		row.CreatedAt, row.UpdatedAt,
	), nil
}

func (r *Repository) ListInterviewEvents(ctx context.Context, profileID string, includeClosed bool) ([]InterviewEvent, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobtraceInterviewEvents(ctx, postgres.ListJobtraceInterviewEventsParams{
		ProfileID: pid, IncludeClosed: includeClosed,
	})
	if err != nil {
		return nil, err
	}
	out := make([]InterviewEvent, len(rows))
	for i, row := range rows {
		out[i] = interviewEventFromFields(
			row.ID, row.ProfileID, row.SourceMessageID, row.ThreadID, row.ApplicationID, row.JobID,
			row.Status, row.Title, row.Counterpart, row.Summary, row.Confidence,
			row.StartsAt, row.EndsAt, row.Timezone, row.Location, row.ActionUrl,
			row.CreatedAt, row.UpdatedAt,
		)
	}
	firstPartyRows, err := r.db.Pool().Query(ctx, listFirstPartyInterviewEventsSQL,
		profileID, includeClosed,
	)
	if err != nil {
		return nil, err
	}
	defer firstPartyRows.Close()
	for firstPartyRows.Next() {
		var fields firstPartyInterviewFields
		if err := firstPartyRows.Scan(
			&fields.ID, &fields.ProfileID, &fields.ThreadID,
			&fields.ApplicationID, &fields.JobID, &fields.Status,
			&fields.JobTitle, &fields.OrganizationName,
			&fields.StartsAt, &fields.EndsAt, &fields.Timezone,
			&fields.Location, &fields.MeetingURL,
			&fields.CreatedAt, &fields.UpdatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, firstPartyInterviewEvent(fields))
	}
	if err := firstPartyRows.Err(); err != nil {
		return nil, err
	}
	sort.SliceStable(out, func(i, j int) bool {
		leftRank := interviewEventStatusRank(out[i].Status)
		rightRank := interviewEventStatusRank(out[j].Status)
		if leftRank != rightRank {
			return leftRank < rightRank
		}
		if out[i].StartsAt == nil || out[j].StartsAt == nil {
			if out[i].StartsAt == nil && out[j].StartsAt != nil {
				return true
			}
			if out[i].StartsAt != nil && out[j].StartsAt == nil {
				return false
			}
			return out[i].CreatedAt.After(out[j].CreatedAt)
		}
		if !out[i].StartsAt.Equal(*out[j].StartsAt) {
			return out[i].StartsAt.Before(*out[j].StartsAt)
		}
		return out[i].CreatedAt.After(out[j].CreatedAt)
	})
	return out, nil
}

func interviewEventStatusRank(status string) int {
	switch status {
	case "action_required":
		return 0
	case "scheduled":
		return 1
	default:
		return 2
	}
}

// isFirstPartyInterview reports whether id is an interview a verified employer
// scheduled with this candidate: those are managed by the employer, not here.
func (r *Repository) isFirstPartyInterview(ctx context.Context, id, profileID string) (bool, error) {
	var firstParty bool
	err := r.db.Pool().QueryRow(ctx, `
		select exists(
		  select 1
		  from linear_job.employer_interviews interview
		  join linear_job.employer_application_submissions submission
		    on submission.id=interview.submission_id
		    and submission.organization_id=interview.organization_id
		  join linear_job.employer_job_postings posting
		    on posting.id=submission.posting_id
		    and posting.organization_id=submission.organization_id
		  join linear_job.employer_organizations organization
		    on organization.id=submission.organization_id
		  where interview.id=$1::uuid
		    and submission.candidate_profile_id=$2::uuid
		    and submission.private_application_id is not null
		    and posting.application_route='internal'
		    and organization.verification_status in ('verified', 'manual_verified')
		)`,
		id, profileID,
	).Scan(&firstParty)
	return firstParty, err
}

func (r *Repository) SetInterviewEventStatus(ctx context.Context, id, profileID, status string) (*InterviewEvent, error) {
	status = strings.TrimSpace(status)
	if !interviewEventStatuses[status] {
		return nil, fmt.Errorf("invalid interview event status")
	}
	uid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	firstParty, err := r.isFirstPartyInterview(ctx, id, profileID)
	if err != nil {
		return nil, err
	}
	if firstParty {
		return nil, ErrFirstPartyInterviewReadOnly
	}
	row, err := r.db.Q.SetJobtraceInterviewEventStatus(ctx, postgres.SetJobtraceInterviewEventStatusParams{
		Status: status, ID: uid, ProfileID: pid,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	event := interviewEventFromFields(
		row.ID, row.ProfileID, row.SourceMessageID, row.ThreadID, row.ApplicationID, row.JobID,
		row.Status, row.Title, row.Counterpart, row.Summary, row.Confidence,
		row.StartsAt, row.EndsAt, row.Timezone, row.Location, row.ActionUrl,
		row.CreatedAt, row.UpdatedAt,
	)
	return &event, nil
}

// ReopenInterviewEvent undoes "mark handled" or "dismiss": the event goes back
// to scheduled when it has a time, else to awaiting the candidate's reply. An
// event that is already open comes back unchanged, so a repeated Undo is
// harmless; nil means no such event for this profile.
func (r *Repository) ReopenInterviewEvent(ctx context.Context, id, profileID string) (*InterviewEvent, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.ReopenJobtraceInterviewEvent(ctx, postgres.ReopenJobtraceInterviewEventParams{
		ID: uid, ProfileID: pid,
	})
	if err == nil {
		event := interviewEventFromFields(
			row.ID, row.ProfileID, row.SourceMessageID, row.ThreadID, row.ApplicationID, row.JobID,
			row.Status, row.Title, row.Counterpart, row.Summary, row.Confidence,
			row.StartsAt, row.EndsAt, row.Timezone, row.Location, row.ActionUrl,
			row.CreatedAt, row.UpdatedAt,
		)
		return &event, nil
	}
	if !database.IsNoRows(err) {
		return nil, err
	}
	current, err := r.db.Q.GetJobtraceInterviewEvent(ctx, postgres.GetJobtraceInterviewEventParams{
		ID: uid, ProfileID: pid,
	})
	if database.IsNoRows(err) {
		// Not an emailed request of this profile's; an employer's own interview is read-only.
		firstParty, ferr := r.isFirstPartyInterview(ctx, id, profileID)
		if ferr != nil {
			return nil, ferr
		}
		if firstParty {
			return nil, ErrFirstPartyInterviewReadOnly
		}
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	event := interviewEventFromFields(
		current.ID, current.ProfileID, current.SourceMessageID, current.ThreadID, current.ApplicationID, current.JobID,
		current.Status, current.Title, current.Counterpart, current.Summary, current.Confidence,
		current.StartsAt, current.EndsAt, current.Timezone, current.Location, current.ActionUrl,
		current.CreatedAt, current.UpdatedAt,
	)
	return &event, nil
}

func (r *Repository) ListUpcomingInterviewEvents(ctx context.Context, horizon time.Time) ([]InterviewEvent, error) {
	out := make([]InterviewEvent, 0, interviewEventQueryPageSize)
	var afterStartsAt pgtype.Timestamptz
	var afterID pgtype.UUID
	hasCursor := false
	for {
		rows, err := r.db.Q.ListUpcomingJobtraceInterviewEvents(ctx, postgres.ListUpcomingJobtraceInterviewEventsParams{
			Horizon:       pgtype.Timestamptz{Time: horizon.UTC(), Valid: true},
			HasCursor:     hasCursor,
			AfterStartsAt: afterStartsAt,
			AfterID:       afterID,
			PageSize:      interviewEventQueryPageSize,
		})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			out = append(out, interviewEventFromFields(
				row.ID, row.ProfileID, row.SourceMessageID, row.ThreadID, row.ApplicationID, row.JobID,
				row.Status, row.Title, row.Counterpart, row.Summary, row.Confidence,
				row.StartsAt, row.EndsAt, row.Timezone, row.Location, row.ActionUrl,
				row.CreatedAt, row.UpdatedAt,
			))
		}
		if len(rows) < int(interviewEventQueryPageSize) {
			break
		}
		last := rows[len(rows)-1]
		afterStartsAt = last.StartsAt
		afterID, err = database.ParseUUID(last.ID)
		if err != nil {
			return nil, err
		}
		hasCursor = true
	}
	return out, nil
}

func (r *Repository) ListStaleInterviewActions(ctx context.Context, cutoff time.Time) ([]InterviewEvent, error) {
	out := make([]InterviewEvent, 0, interviewEventQueryPageSize)
	var afterCreatedAt pgtype.Timestamptz
	var afterID pgtype.UUID
	hasCursor := false
	for {
		rows, err := r.db.Q.ListStaleJobtraceInterviewActions(ctx, postgres.ListStaleJobtraceInterviewActionsParams{
			Cutoff:         pgtype.Timestamptz{Time: cutoff.UTC(), Valid: true},
			ReminderKey:    interviewActionReminderKey,
			HasCursor:      hasCursor,
			AfterCreatedAt: afterCreatedAt,
			AfterID:        afterID,
			PageSize:       interviewEventQueryPageSize,
		})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			out = append(out, interviewEventFromFields(
				row.ID, row.ProfileID, row.SourceMessageID, row.ThreadID, row.ApplicationID, row.JobID,
				row.Status, row.Title, row.Counterpart, row.Summary, row.Confidence,
				row.StartsAt, row.EndsAt, row.Timezone, row.Location, row.ActionUrl,
				row.CreatedAt, row.UpdatedAt,
			))
		}
		if len(rows) < int(interviewEventQueryPageSize) {
			break
		}
		last := rows[len(rows)-1]
		afterCreatedAt = last.CreatedAt
		afterID, err = database.ParseUUID(last.ID)
		if err != nil {
			return nil, err
		}
		hasCursor = true
	}
	return out, nil
}

func (r *Repository) ClaimInterviewReminder(ctx context.Context, eventID, reminderKey string) (bool, error) {
	_, claimed, err := r.AcquireInterviewReminder(ctx, eventID, reminderKey)
	return claimed, err
}

func (r *Repository) AcquireInterviewReminder(ctx context.Context, eventID, reminderKey string) (string, bool, error) {
	uid, err := database.ParseUUID(eventID)
	if err != nil {
		return "", false, err
	}
	token, err := r.db.Q.ClaimJobtraceInterviewReminder(ctx, postgres.ClaimJobtraceInterviewReminderParams{
		EventID: uid, ReminderKey: clampLen(strings.TrimSpace(reminderKey), 80),
	})
	if database.IsNoRows(err) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return token, true, nil
}

func (r *Repository) CompleteInterviewReminder(ctx context.Context, eventID, reminderKey, leaseToken string, inAppDelivered, emailDelivered bool, lastError string) error {
	return r.CompleteInterviewReminderDelivery(ctx, eventID, reminderKey, leaseToken, inAppDelivered, emailDelivered, false, lastError)
}

func (r *Repository) CompleteInterviewReminderDelivery(ctx context.Context, eventID, reminderKey, leaseToken string, inAppDelivered, emailDelivered, emailQueued bool, lastError string) error {
	if !inAppDelivered && !emailDelivered && !emailQueued {
		return fmt.Errorf("at least one reminder channel must be delivered")
	}
	uid, err := database.ParseUUID(eventID)
	if err != nil {
		return err
	}
	token, err := database.ParseUUID(leaseToken)
	if err != nil {
		return err
	}
	n, err := r.db.Q.CompleteJobtraceInterviewReminder(ctx, postgres.CompleteJobtraceInterviewReminderParams{
		EventID:        uid,
		ReminderKey:    clampLen(strings.TrimSpace(reminderKey), 80),
		LeaseToken:     token,
		InAppDelivered: inAppDelivered,
		EmailDelivered: emailDelivered,
		EmailQueued:    emailQueued,
		LastError:      clampLen(strings.TrimSpace(lastError), 2000),
	})
	if err != nil {
		return err
	}
	if n == 0 {
		return fmt.Errorf("interview reminder lease lost")
	}
	return nil
}

func (r *Repository) ReleaseInterviewReminder(ctx context.Context, eventID, reminderKey, leaseToken, lastError string) error {
	uid, err := database.ParseUUID(eventID)
	if err != nil {
		return err
	}
	token, err := database.ParseUUID(leaseToken)
	if err != nil {
		return err
	}
	_, err = r.db.Q.ReleaseJobtraceInterviewReminder(ctx, postgres.ReleaseJobtraceInterviewReminderParams{
		EventID:     uid,
		ReminderKey: clampLen(strings.TrimSpace(reminderKey), 80),
		LeaseToken:  token,
		LastError:   clampLen(strings.TrimSpace(lastError), 2000),
	})
	return err
}
