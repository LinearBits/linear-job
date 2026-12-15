package employer

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func scanEmployerInterview(row rowScanner) (EmployerInterview, error) {
	var interview EmployerInterview
	err := row.Scan(
		&interview.ID, &interview.OrganizationID, &interview.SubmissionID,
		&interview.CreatedByProfileID, &interview.StartsAt, &interview.EndsAt,
		&interview.Timezone, &interview.Location, &interview.MeetingURL,
		&interview.Notes, &interview.Status, &interview.CreatedAt, &interview.UpdatedAt,
	)
	return interview, err
}

const employerInterviewColumns = `
	id::text, organization_id::text, submission_id::text,
	created_by_profile_id::text, starts_at, ends_at, timezone, location,
	meeting_url, notes, status, created_at, updated_at`

// interviewCancelScope says which still-scheduled interviews a move to stage
// cancels. Rejected and withdrawn end the process, so every scheduled interview
// is cancelled and drops off the candidate's calendar. Hired cancels only the
// ones that have not started: an interview already held is not "cancelled",
// and the server cannot know it happened, so staff close it out (completed or
// cancelled) with a status-only update, which terminal stages still allow.
func interviewCancelScope(stage string) (cancel, includeStarted bool) {
	switch stage {
	case "rejected", "withdrawn":
		return true, true
	case "hired":
		return true, false
	}
	return false, false
}

func (r *Repository) ListInterviews(ctx context.Context, organizationID, submissionID string) ([]EmployerInterview, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select `+employerInterviewColumns+`
		from linear_job.employer_interviews
		where organization_id=$1::uuid and submission_id=$2::uuid
		order by starts_at desc`, organizationID, submissionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]EmployerInterview, 0)
	for rows.Next() {
		interview, err := scanEmployerInterview(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, interview)
	}
	return out, rows.Err()
}

func (r *Repository) CreateInterview(ctx context.Context, organizationID, submissionID, actorID string, interview EmployerInterview) (EmployerInterview, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return EmployerInterview{}, err
	}
	defer tx.Rollback(ctx)
	var candidateID, privateID, catalogJobID, postingID, jobTitle, currentStage string
	err = tx.QueryRow(ctx, `
		select s.candidate_profile_id::text, coalesce(s.private_application_id::text, ''),
		  coalesce(s.catalog_job_id::text, ''), p.id::text, p.title, s.stage
		from linear_job.employer_application_submissions s
		join linear_job.employer_job_postings p
		  on p.id=s.posting_id and p.organization_id=s.organization_id
		where s.id=$1::uuid and s.organization_id=$2::uuid
		for update`, submissionID, organizationID,
	).Scan(&candidateID, &privateID, &catalogJobID, &postingID, &jobTitle, &currentStage)
	if errors.Is(err, pgx.ErrNoRows) {
		return EmployerInterview{}, ErrNotFound
	}
	if err != nil {
		return EmployerInterview{}, err
	}
	if currentStage == "hired" || currentStage == "rejected" || currentStage == "withdrawn" {
		return EmployerInterview{}, ErrInvalidTransition
	}
	// Scheduling moves an early candidate into Interview; a candidate already at
	// Interview or Offer stays where they are.
	nextStage := currentStage
	if currentStage == "new" || currentStage == "screening" {
		nextStage = "interview"
	}
	created, err := scanEmployerInterview(tx.QueryRow(ctx, `
		insert into linear_job.employer_interviews(
		  organization_id, submission_id, created_by_profile_id, starts_at, ends_at,
		  timezone, location, meeting_url, notes
		) values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)
		returning `+employerInterviewColumns,
		organizationID, submissionID, actorID, interview.StartsAt, interview.EndsAt,
		interview.Timezone, interview.Location, interview.MeetingURL, interview.Notes,
	))
	if err != nil {
		return EmployerInterview{}, err
	}
	if _, err := tx.Exec(ctx, `
		update linear_job.employer_application_submissions
		set stage=$2, updated_at=now()
		where id=$1::uuid`, submissionID, nextStage); err != nil {
		return EmployerInterview{}, err
	}
	if privateID != "" && nextStage != currentStage {
		if _, err := tx.Exec(ctx, `
			update linear_job.jobtrace_applications
			set status='interviewing', updated_at=now()
			where id=$1::uuid`, privateID); err != nil {
			return EmployerInterview{}, err
		}
	}
	fromStage, toStage := currentStage, nextStage
	if nextStage == currentStage {
		// No stage change: the event is not a step in the stage history.
		fromStage, toStage = "", ""
	}
	var interviewEventID int64
	if err := tx.QueryRow(ctx, `
		insert into linear_job.employer_applicant_events(
		  organization_id, submission_id, actor_profile_id, kind, from_stage, to_stage, payload
		) values (
		  $1::uuid, $2::uuid, $3::uuid, 'interview_scheduled', nullif($4, ''), nullif($8, ''),
		  jsonb_build_object('interviewId', $5::text, 'startsAt', $6::timestamptz, 'timezone', $7::text)
		) returning id`, organizationID, submissionID, actorID, fromStage, created.ID,
		created.StartsAt, created.Timezone, toStage).Scan(&interviewEventID); err != nil {
		return EmployerInterview{}, err
	}
	var jobArg any
	if catalogJobID != "" {
		jobArg = catalogJobID
	}
	notificationTitle := "Interview scheduled: " + jobTitle
	notificationBody := "Your interview is on " + formatInterviewWhen(created.StartsAt, created.Timezone) + "."
	if _, err := tx.Exec(ctx, `
		insert into linear_job.jobtrace_notifications(
		  profile_id, kind, title, body, job_id, application_id
		) values (
		  $1::uuid, 'interview_scheduled', $2, $3, $4::uuid, nullif($5, '')::uuid
		)`, candidateID, notificationTitle, notificationBody,
		jobArg, privateID); err != nil {
		return EmployerInterview{}, err
	}
	if _, err := r.enqueueCandidateNotificationEmail(
		ctx, tx, candidateID, "interview",
		fmt.Sprintf("interview-event:%d:candidate", interviewEventID),
		notificationTitle, notificationBody, nil,
	); err != nil {
		return EmployerInterview{}, err
	}
	if err := r.notifyOrganizationMembers(
		ctx, tx, organizationID, actorID, "interview", "interview_scheduled",
		fmt.Sprintf("interview-event:%d:employer", interviewEventID),
		notificationTitle, notificationBody, submissionID, postingID,
	); err != nil {
		return EmployerInterview{}, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "interview.scheduled", "interview", created.ID, `{}`); err != nil {
		return EmployerInterview{}, err
	}
	return created, tx.Commit(ctx)
}

func (r *Repository) UpdateInterview(
	ctx context.Context,
	organizationID, submissionID, interviewID, actorID string,
	patch interviewBody,
	now time.Time,
) (EmployerInterview, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return EmployerInterview{}, err
	}
	defer tx.Rollback(ctx)
	var submissionStage string
	err = tx.QueryRow(ctx, `
		select stage
		from linear_job.employer_application_submissions
		where id=$1::uuid and organization_id=$2::uuid
		for update`,
		submissionID, organizationID,
	).Scan(&submissionStage)
	if errors.Is(err, pgx.ErrNoRows) {
		return EmployerInterview{}, ErrNotFound
	}
	if err != nil {
		return EmployerInterview{}, err
	}
	if terminalStage(submissionStage) && !terminalInterviewPatch(patch) {
		return EmployerInterview{}, ErrInvalidTransition
	}
	current, err := scanEmployerInterview(tx.QueryRow(ctx, `
		select `+employerInterviewColumns+`
		from linear_job.employer_interviews
		where id=$1::uuid and organization_id=$2::uuid and submission_id=$3::uuid
		for update`,
		interviewID, organizationID, submissionID,
	))
	if errors.Is(err, pgx.ErrNoRows) {
		return EmployerInterview{}, ErrNotFound
	}
	if err != nil {
		return EmployerInterview{}, err
	}
	interview := current
	mergeInterviewBody(&interview, patch)
	if err := validateInterviewUpdate(current, interview, patch, now); err != nil {
		return EmployerInterview{}, err
	}
	updated, err := scanEmployerInterview(tx.QueryRow(ctx, `
		update linear_job.employer_interviews
		set starts_at=$4, ends_at=$5, timezone=$6, location=$7,
		  meeting_url=$8, notes=$9, status=$10, updated_at=now()
		where id=$1::uuid and organization_id=$2::uuid and submission_id=$3::uuid
		returning `+employerInterviewColumns,
		interviewID, organizationID, submissionID, interview.StartsAt,
		interview.EndsAt, interview.Timezone, interview.Location,
		interview.MeetingURL, interview.Notes, interview.Status,
	))
	if err != nil {
		return EmployerInterview{}, err
	}
	var interviewEventID int64
	if err := tx.QueryRow(ctx, `
		insert into linear_job.employer_applicant_events(
		  organization_id, submission_id, actor_profile_id, kind, payload
		) values (
		  $1::uuid, $2::uuid, $3::uuid, 'interview_updated',
		  jsonb_build_object('interviewId', $4::text, 'status', $5::text, 'startsAt', $6::timestamptz)
		) returning id`, organizationID, submissionID, actorID, interviewID,
		updated.Status, updated.StartsAt).Scan(&interviewEventID); err != nil {
		return EmployerInterview{}, err
	}
	notificationTitle, notificationBody := interviewUpdateMessage(current, updated)
	var candidateID, postingID string
	if interviewChangedForCandidate(current, updated) {
		if err := tx.QueryRow(ctx, `
			insert into linear_job.jobtrace_notifications(
			  profile_id, kind, title, body, job_id, application_id
			)
			select s.candidate_profile_id, 'interview_updated', $3,
			  $4, s.catalog_job_id, s.private_application_id
			from linear_job.employer_application_submissions s
			join linear_job.employer_job_postings p
			  on p.id=s.posting_id and p.organization_id=s.organization_id
			where s.id=$1::uuid and s.organization_id=$2::uuid
			returning profile_id::text, (
			  select posting_id::text
			  from linear_job.employer_application_submissions
			  where id=$1::uuid and organization_id=$2::uuid
			)`,
			submissionID, organizationID, notificationTitle, notificationBody).
			Scan(&candidateID, &postingID); err != nil {
			return EmployerInterview{}, err
		}
		if _, err := r.enqueueCandidateNotificationEmail(
			ctx, tx, candidateID, "interview",
			fmt.Sprintf("interview-event:%d:candidate", interviewEventID),
			notificationTitle, notificationBody, nil,
		); err != nil {
			return EmployerInterview{}, err
		}
	} else if err := tx.QueryRow(ctx, `
		select posting_id::text
		from linear_job.employer_application_submissions
		where id=$1::uuid and organization_id=$2::uuid`,
		submissionID, organizationID).Scan(&postingID); err != nil {
		return EmployerInterview{}, err
	}
	if err := r.notifyOrganizationMembers(
		ctx, tx, organizationID, actorID, "interview", "interview_updated",
		fmt.Sprintf("interview-event:%d:employer", interviewEventID),
		notificationTitle, notificationBody, submissionID, postingID,
	); err != nil {
		return EmployerInterview{}, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "interview.updated", "interview", interviewID, `{}`); err != nil {
		return EmployerInterview{}, err
	}
	return updated, tx.Commit(ctx)
}

// formatInterviewWhen is an interview time in the interview's own time zone,
// for example "Thu, Nov 19, 2026 at 3:00 PM CET".
func formatInterviewWhen(at time.Time, timezone string) string {
	location, err := time.LoadLocation(strings.TrimSpace(timezone))
	if err != nil || strings.TrimSpace(timezone) == "" {
		location = time.UTC
	}
	return at.In(location).Format("Mon, Jan 2, 2006 at 3:04 PM MST")
}

// interviewChangedForCandidate reports whether an edit touched anything the
// candidate sees. The notes are the hiring team's own ("Only your hiring team
// sees this"), so a note-only edit must not mail the candidate that their
// interview changed.
func interviewChangedForCandidate(before, after EmployerInterview) bool {
	return !before.StartsAt.Equal(after.StartsAt) || !before.EndsAt.Equal(after.EndsAt) ||
		before.Timezone != after.Timezone || before.Location != after.Location ||
		before.MeetingURL != after.MeetingURL || before.Status != after.Status
}

// interviewUpdateMessage is the notification title and body for an interview
// change: cancelled, completed, rescheduled or otherwise updated.
func interviewUpdateMessage(before, after EmployerInterview) (string, string) {
	when := formatInterviewWhen(after.StartsAt, after.Timezone)
	switch {
	case after.Status == "cancelled" && before.Status != "cancelled":
		return "Interview cancelled", "Your interview on " + when + " was cancelled."
	case after.Status == "completed" && before.Status != "completed":
		return "Interview completed", "Your interview on " + when + " is marked as completed."
	case !after.StartsAt.Equal(before.StartsAt) || !after.EndsAt.Equal(before.EndsAt) ||
		after.Timezone != before.Timezone:
		return "Interview rescheduled", "Your interview is now on " + when + "."
	}
	return "Interview updated", "The details of your interview on " + when + " changed."
}
