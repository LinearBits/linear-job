package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// scheduled with this candidate: those are managed by the employer, not here.
func (r *Repository) isFirstPartyInterview(ctx context.Context, id, profileID string) (bool, error) {
	var firstParty bool
	err := r.db.Pool().QueryRow(ctx, `
		select exists(
		  select 1
		  from jobs.employer_interviews interview
		  join jobs.employer_application_submissions submission
		    on submission.id=interview.submission_id
		    and submission.organization_id=interview.organization_id
		  join jobs.employer_job_postings posting
		    on posting.id=submission.posting_id
		    and posting.organization_id=submission.organization_id
		  join jobs.employer_organizations organization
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

var ErrInterviewChanged = errors.New("this interview has changed. Check the latest details and try again.")

type InterviewSchedule struct {
	StartsAt          time.Time `json:"startsAt"`
	Timezone          string    `json:"timezone"`
	ExpectedUpdatedAt time.Time `json:"expectedUpdatedAt"`
}

func (r *Repository) ScheduleInterviewEvent(ctx context.Context, id, profileID string, slot InterviewSchedule) (*InterviewEvent, error) {
	return r.updateInterviewEvent(ctx, id, profileID, "scheduled", &slot)
}

func (r *Repository) SetInterviewEventStatus(ctx context.Context, id, profileID, status string) (*InterviewEvent, error) {
	status = strings.TrimSpace(status)
	if !interviewEventStatuses[status] {
		return nil, fmt.Errorf("invalid interview event status")
	}
	return r.updateInterviewEvent(ctx, id, profileID, status, nil)
}

func (r *Repository) ReopenInterviewEvent(ctx context.Context, id, profileID string) (*InterviewEvent, error) {
	return r.updateInterviewEvent(ctx, id, profileID, "reopen", nil)
}

func (r *Repository) updateInterviewEvent(ctx context.Context, id, profileID, status string, slot *InterviewSchedule) (*InterviewEvent, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := r.db.Q.WithTx(tx)
	row, err := q.GetJobtraceInterviewEvent(ctx, postgres.GetJobtraceInterviewEventParams{ID: uid, ProfileID: pid})
	if database.IsNoRows(err) {
		_ = tx.Rollback(ctx)
		firstParty, err := r.isFirstPartyInterview(ctx, id, profileID)
		if firstParty {
			return nil, ErrFirstPartyInterviewReadOnly
		}
		return nil, err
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
	if event.ApplicationID != "" && (status == "reopen" || status == "scheduled") {
		var stage string
		err := tx.QueryRow(ctx, `select status from jobs.jobtrace_applications
where id = $1::uuid and profile_id = $2 for update`, event.ApplicationID, pid).Scan(&stage)
		if err != nil {
			return nil, fmt.Errorf("check interview application: %w", err)
		}
		if terminalApplicationStatus(stage) {
			return nil, ErrInterviewChanged
		}
	}
	closed := event.Status == "completed" || event.Status == "dismissed"
	if status == "reopen" {
		if !closed {
			return &event, nil
		}
		status = "action_required"
		if event.StartsAt != nil {
			status = "scheduled"
		}
	}
	if slot != nil {
		if closed || !event.UpdatedAt.Equal(slot.ExpectedUpdatedAt) {
			return nil, ErrInterviewChanged
		}
		if event.StartsAt != nil && event.StartsAt.Equal(slot.StartsAt) && event.Timezone == slot.Timezone {
			return &event, nil
		}
	} else if event.Status == status {
		return &event, nil
	}
	note := interviewHistoryNote(&event, status, slot)
	event.Status = status
	updated, err := q.UpdateJobtraceInterviewEvent(ctx, postgres.UpdateJobtraceInterviewEventParams{
		ID: uid, ProfileID: pid, Status: status, StartsAt: optionalInterviewTime(event.StartsAt),
		EndsAt: optionalInterviewTime(event.EndsAt), Timezone: event.Timezone,
	})
	if err != nil {
		return nil, err
	}
	event.UpdatedAt = database.PgTimestamptzTime(updated)
	if event.ApplicationID != "" {
		appID, err := database.ParseUUID(event.ApplicationID)
		if err != nil {
			return nil, err
		}
		touched, err := tx.Exec(ctx, `update jobs.jobtrace_applications set updated_at=clock_timestamp()
			where id=$1 and profile_id=$2`, appID, pid)
		if err != nil {
			return nil, err
		}
		if touched.RowsAffected() == 1 {
			if _, err := q.InsertApplicationEvent(ctx, postgres.InsertApplicationEventParams{
				ApplicationID: appID, ProfileID: pid, Kind: "milestone", Note: note,
			}); err != nil {
				return nil, err
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &event, nil
}

func interviewHistoryNote(event *InterviewEvent, status string, slot *InterviewSchedule) string {
	if slot == nil {
		switch status {
		case "completed":
			if event.StartsAt == nil {
				return "Interview request handled"
			}
			return "Interview completed · " + interviewStartText(*event.StartsAt, event.Timezone)
		case "dismissed":
			return "Interview request dismissed"
		default:
			return "Interview reopened"
		}
	}
	duration := 30 * time.Minute
	label := "Interview scheduled"
	if event.StartsAt != nil {
		label = "Interview rescheduled from " + interviewStartText(*event.StartsAt, event.Timezone) + " to"
		if event.EndsAt != nil {
			duration = event.EndsAt.Sub(*event.StartsAt)
		}
	}
	start := slot.StartsAt.UTC()
	end := start.Add(duration)
	event.StartsAt, event.EndsAt, event.Timezone = &start, &end, slot.Timezone
	return label + " " + interviewStartText(start, slot.Timezone)
}
