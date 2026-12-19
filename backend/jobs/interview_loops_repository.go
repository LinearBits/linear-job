package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (r *Repository) FetchInterviewPrepExtras(ctx context.Context, profileID string, noteIDs []string) (map[string]interviewPrepExtrasRow, error) {
	out := map[string]interviewPrepExtrasRow{}
	if len(noteIDs) == 0 {
		return out, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	uuids := make([]pgtype.UUID, 0, len(noteIDs))
	for _, id := range noteIDs {
		if u, uerr := database.ParseUUID(id); uerr == nil {
			uuids = append(uuids, u)
		}
	}
	if len(uuids) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, prep_checklist, thank_you_sent_at, recommended_problem_ids
from linear_job.jobtrace_interview_prep_notes
where profile_id = $1 and id = any($2::uuid[])`, pid, uuids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var rawChecklist []byte
		var thankAt pgtype.Timestamptz
		var recIDs []string
		if err := rows.Scan(&id, &rawChecklist, &thankAt, &recIDs); err != nil {
			return nil, err
		}
		var checklist []PrepChecklistItem
		if len(rawChecklist) > 0 {
			if err := json.Unmarshal(rawChecklist, &checklist); err != nil {
				return nil, fmt.Errorf("decode prep checklist for note %s: %w", id, err)
			}
		}
		out[id] = interviewPrepExtrasRow{
			Checklist:             checklist,
			ThankYouSentAt:        pgTimestamptzPtr(thankAt),
			RecommendedProblemIDs: recIDs,
		}
	}
	return out, rows.Err()
}

type interviewPrepExtrasExec interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func updateInterviewPrepExtrasWith(
	ctx context.Context,
	exec interviewPrepExtrasExec,
	noteID, profileID string,
	setChecklist bool,
	checklist []PrepChecklistItem,
	thankYouSentAt *time.Time,
	clearThankYou bool,
	setRecommended bool,
	recommended []string,
) (interviewPrepExtrasRow, error) {
	nid, err := database.ParseUUID(noteID)
	if err != nil {
		return interviewPrepExtrasRow{}, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return interviewPrepExtrasRow{}, err
	}
	var checklistJSON []byte
	if setChecklist {
		checklistJSON, err = json.Marshal(sanitizeChecklist(checklist))
		if err != nil {
			return interviewPrepExtrasRow{}, fmt.Errorf("encode prep checklist: %w", err)
		}
	}
	var pgThank pgtype.Timestamptz
	if thankYouSentAt != nil {
		pgThank = pgtype.Timestamptz{Time: *thankYouSentAt, Valid: true}
	}
	var recParam []string
	if setRecommended {
		recParam = sanitizeProblemIDs(recommended)
		if recParam == nil {
			recParam = []string{}
		}
	}
	var rawOut []byte
	var outThank pgtype.Timestamptz
	var outRec []string
	err = exec.QueryRow(ctx, `
update linear_job.jobtrace_interview_prep_notes
set
  prep_checklist = case when $3 then $4::jsonb else prep_checklist end,
  thank_you_sent_at = case when $5 then null when $6 then $7::timestamptz else thank_you_sent_at end,
  recommended_problem_ids = case when $8 then $9::text[] else recommended_problem_ids end,
  updated_at = now()
where id = $1 and profile_id = $2
returning prep_checklist, thank_you_sent_at, recommended_problem_ids`,
		nid, pid,
		setChecklist, checklistJSON,
		clearThankYou, thankYouSentAt != nil, pgThank,
		setRecommended, recParam,
	).Scan(&rawOut, &outThank, &outRec)
	if err != nil {
		return interviewPrepExtrasRow{}, err
	}
	var parsedChecklist []PrepChecklistItem
	if len(rawOut) > 0 {
		if err := json.Unmarshal(rawOut, &parsedChecklist); err != nil {
			return interviewPrepExtrasRow{}, fmt.Errorf("decode updated prep checklist: %w", err)
		}
	}
	return interviewPrepExtrasRow{
		Checklist:             parsedChecklist,
		ThankYouSentAt:        pgTimestamptzPtr(outThank),
		RecommendedProblemIDs: outRec,
	}, nil
}

func (r *Repository) UpdateInterviewPrepExtras(
	ctx context.Context,
	noteID, profileID string,
	setChecklist bool,
	checklist []PrepChecklistItem,
	thankYouSentAt *time.Time,
	clearThankYou bool,
	setRecommended bool,
	recommended []string,
) (interviewPrepExtrasRow, error) {
	return updateInterviewPrepExtrasWith(
		ctx, r.db.Pool(), noteID, profileID,
		setChecklist, checklist, thankYouSentAt, clearThankYou, setRecommended, recommended,
	)
}

func (r *Repository) CreateInterviewPrepNoteWithExtras(
	ctx context.Context,
	profileID, applicationID, roundName, roundType, interviewers, questionsAsked, notes, outcome string,
	scheduledAt *time.Time,
	rating *int,
	checklist []PrepChecklistItem,
	recommended []string,
) (InterviewPrepNoteDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return InterviewPrepNoteDTO{}, err
	}
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return InterviewPrepNoteDTO{}, err
	}
	var pgSched pgtype.Timestamptz
	if scheduledAt != nil {
		pgSched = pgtype.Timestamptz{Time: *scheduledAt, Valid: true}
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return InterviewPrepNoteDTO{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	row, err := r.db.Q.WithTx(tx).CreateInterviewPrepNote(ctx, postgres.CreateInterviewPrepNoteParams{
		ProfileID:      pid,
		ApplicationID:  aid,
		RoundName:      roundName,
		RoundType:      roundType,
		ScheduledAt:    pgSched,
		Interviewers:   interviewers,
		QuestionsAsked: questionsAsked,
		Notes:          notes,
		Rating:         optInt2Ptr(rating),
		Outcome:        outcome,
	})
	if err != nil {
		return InterviewPrepNoteDTO{}, err
	}
	var ratPtr *int
	if row.Rating.Valid {
		v := int(row.Rating.Int16)
		ratPtr = &v
	}
	note := InterviewPrepNoteDTO{
		ID:             row.ID,
		ApplicationID:  row.ApplicationID,
		RoundName:      row.RoundName,
		RoundType:      row.RoundType,
		ScheduledAt:    pgTimestamptzPtr(row.ScheduledAt),
		Interviewers:   row.Interviewers,
		QuestionsAsked: row.QuestionsAsked,
		Notes:          row.Notes,
		Rating:         ratPtr,
		Outcome:        row.Outcome,
		CreatedAt:      database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:      database.PgTimestamptzTime(row.UpdatedAt),
	}
	setChecklist := len(checklist) > 0
	setRecommended := len(recommended) > 0
	if setChecklist || setRecommended {
		ex, err := updateInterviewPrepExtrasWith(
			ctx, tx, note.ID, profileID,
			setChecklist, checklist, nil, false, setRecommended, recommended,
		)
		if err != nil {
			return InterviewPrepNoteDTO{}, err
		}
		note.PrepChecklist = ex.Checklist
		note.ThankYouSentAt = ex.ThankYouSentAt
		note.RecommendedProblemIDs = ex.RecommendedProblemIDs
	}
	if err := tx.Commit(ctx); err != nil {
		return InterviewPrepNoteDTO{}, err
	}
	return note, nil
}
