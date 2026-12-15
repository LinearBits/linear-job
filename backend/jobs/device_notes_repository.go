package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const (
	deviceNoteKindRole         = "role_note"
	deviceNoteKindInterviewPad = "interview_pad"
)

type roleNoteBody struct {
	Text string `json:"text"`
}

type interviewPadBody struct {
	Mode             string `json:"mode"`
	PitchNotes       string `json:"pitchNotes"`
	QuestionsToAsk   string `json:"questionsToAsk"`
	Confidence       int    `json:"confidence"`
	DebriefTakeaways string `json:"debriefTakeaways"`
}

func (r *Repository) readDeviceNote(ctx context.Context, profileID, kind, subject string, dst any) (time.Time, bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return time.Time{}, false, err
	}
	var raw []byte
	var updated time.Time
	err = r.db.Pool().QueryRow(ctx, `
select body, updated_at from linear_job.jobtrace_device_notes
 where profile_id = $1 and kind = $2 and subject = $3`, pid, kind, subject).Scan(&raw, &updated)
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, false, nil
	}
	if err != nil {
		return time.Time{}, false, err
	}
	if err := json.Unmarshal(raw, dst); err != nil {
		return time.Time{}, false, err
	}
	return updated.UTC(), true, nil
}

func (r *Repository) GetRoleNote(ctx context.Context, profileID, jobID string) (*RoleNote, error) {
	var body roleNoteBody
	updated, found, err := r.readDeviceNote(ctx, profileID, deviceNoteKindRole, jobID, &body)
	if err != nil || !found {
		return nil, err
	}
	return &RoleNote{JobID: jobID, Text: body.Text, UpdatedAt: updated}, nil
}

// PutRoleNote replaces an existing note, or adds one while the account has
// fewer than maxNotes.
func (r *Repository) PutRoleNote(ctx context.Context, profileID, jobID, text string, maxNotes int) (*RoleNote, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	payload, err := json.Marshal(roleNoteBody{Text: text})
	if err != nil {
		return nil, err
	}
	var updated time.Time
	err = r.db.Pool().QueryRow(ctx, `
insert into linear_job.jobtrace_device_notes as n (profile_id, kind, subject, body)
select $1, 'role_note', $2, $3::jsonb
 where exists (
         select 1 from linear_job.jobtrace_device_notes
          where profile_id = $1 and kind = 'role_note' and subject = $2)
    or (select count(*) from linear_job.jobtrace_device_notes
         where profile_id = $1 and kind = 'role_note') < $4
on conflict (profile_id, kind, subject) do update set body = excluded.body, updated_at = now()
returning n.updated_at`, pid, jobID, payload, maxNotes).Scan(&updated)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errRoleNotesFull
	}
	if err != nil {
		return nil, err
	}
	return &RoleNote{JobID: jobID, Text: text, UpdatedAt: updated.UTC()}, nil
}

func (r *Repository) DeleteRoleNote(ctx context.Context, profileID, jobID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
delete from linear_job.jobtrace_device_notes
 where profile_id = $1 and kind = 'role_note' and subject = $2`, pid, jobID)
	return err
}

func (r *Repository) GetInterviewPad(ctx context.Context, profileID string) (*InterviewPad, error) {
	var body interviewPadBody
	updated, found, err := r.readDeviceNote(ctx, profileID, deviceNoteKindInterviewPad, "", &body)
	if err != nil || !found {
		return nil, err
	}
	return &InterviewPad{
		Mode: body.Mode, PitchNotes: body.PitchNotes, QuestionsToAsk: body.QuestionsToAsk,
		Confidence: body.Confidence, DebriefTakeaways: body.DebriefTakeaways, UpdatedAt: updated,
	}, nil
}

func (r *Repository) PutInterviewPad(ctx context.Context, profileID string, pad InterviewPad) (*InterviewPad, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	payload, err := json.Marshal(interviewPadBody{
		Mode: pad.Mode, PitchNotes: pad.PitchNotes, QuestionsToAsk: pad.QuestionsToAsk,
		Confidence: pad.Confidence, DebriefTakeaways: pad.DebriefTakeaways,
	})
	if err != nil {
		return nil, err
	}
	var updated time.Time
	err = r.db.Pool().QueryRow(ctx, `
insert into linear_job.jobtrace_device_notes as n (profile_id, kind, subject, body)
values ($1, 'interview_pad', '', $2::jsonb)
on conflict (profile_id, kind, subject) do update set body = excluded.body, updated_at = now()
returning n.updated_at`, pid, payload).Scan(&updated)
	if err != nil {
		return nil, err
	}
	saved := pad
	saved.UpdatedAt = updated.UTC()
	return &saved, nil
}
