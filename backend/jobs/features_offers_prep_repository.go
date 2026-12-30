package jobs

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// --- Repository implementations ---

func (r *Repository) ListJobOffers(ctx context.Context, profileID string) ([]JobOfferDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobOffers(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make([]JobOfferDTO, len(rows))
	for i, row := range rows {
		out[i] = JobOfferDTO{
			ID:              row.ID,
			ApplicationID:   row.ApplicationID,
			CompanyName:     row.CompanyName,
			RoleTitle:       row.RoleTitle,
			Currency:        row.Currency,
			BaseSalary:      int(row.BaseSalary),
			AnnualBonusPct:  row.AnnualBonusPct,
			SignOnBonus:     int(row.SignOnBonus),
			EquityTotal:     int(row.EquityTotal),
			EquityVestYears: int(row.EquityVestYears),
			BenefitsAnnual:  int(row.BenefitsAnnual),
			PTODays:         int(row.PtoDays),
			Remote:          row.Remote,
			Location:        row.Location,
			Status:          row.Status,
			Notes:           row.Notes,
			ExpiresAt:       pgTimestamptzPtr(row.ExpiresAt),
			CreatedAt:       database.PgTimestamptzTime(row.CreatedAt),
			UpdatedAt:       database.PgTimestamptzTime(row.UpdatedAt),
		}
	}
	return out, nil
}

func (r *Repository) CreateJobOffer(ctx context.Context, profileID string, in JobOfferInput) (JobOfferDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return JobOfferDTO{}, err
	}
	aid, _ := optUUIDParam(in.ApplicationID)
	var exp pgtype.Timestamptz
	if in.ExpiresAt != nil {
		exp = pgtype.Timestamptz{Time: *in.ExpiresAt, Valid: true}
	}
	row, err := r.db.Q.CreateJobOffer(ctx, postgres.CreateJobOfferParams{
		ProfileID:       pid,
		ApplicationID:   aid,
		CompanyName:     *in.CompanyName,
		RoleTitle:       *in.RoleTitle,
		Currency:        *in.Currency,
		BaseSalary:      database.Int32Clamp(*in.BaseSalary),
		AnnualBonusPct:  floatToNumeric(*in.AnnualBonusPct),
		SignOnBonus:     database.Int32Clamp(*in.SignOnBonus),
		EquityTotal:     database.Int32Clamp(*in.EquityTotal),
		EquityVestYears: database.Int16Clamp(*in.EquityVestYears),
		BenefitsAnnual:  database.Int32Clamp(*in.BenefitsAnnual),
		PtoDays:         database.Int16Clamp(*in.PTODays),
		Remote:          *in.Remote,
		Location:        *in.Location,
		Status:          *in.Status,
		Notes:           *in.Notes,
		ExpiresAt:       exp,
	})
	if err != nil {
		return JobOfferDTO{}, err
	}
	return JobOfferDTO{
		ID:              row.ID,
		ApplicationID:   row.ApplicationID,
		CompanyName:     row.CompanyName,
		RoleTitle:       row.RoleTitle,
		Currency:        row.Currency,
		BaseSalary:      int(row.BaseSalary),
		AnnualBonusPct:  row.AnnualBonusPct,
		SignOnBonus:     int(row.SignOnBonus),
		EquityTotal:     int(row.EquityTotal),
		EquityVestYears: int(row.EquityVestYears),
		BenefitsAnnual:  int(row.BenefitsAnnual),
		PTODays:         int(row.PtoDays),
		Remote:          row.Remote,
		Location:        row.Location,
		Status:          row.Status,
		Notes:           row.Notes,
		ExpiresAt:       pgTimestamptzPtr(row.ExpiresAt),
		CreatedAt:       database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:       database.PgTimestamptzTime(row.UpdatedAt),
	}, nil
}

func (r *Repository) UpdateJobOffer(ctx context.Context, id, profileID string, in JobOfferInput) (*JobOfferDTO, error) {
	oid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var bonus pgtype.Numeric
	if in.AnnualBonusPct != nil {
		bonus = floatToNumeric(*in.AnnualBonusPct)
	}
	row, err := r.db.Q.UpdateJobOffer(ctx, postgres.UpdateJobOfferParams{
		CompanyName:     optText(in.CompanyName),
		RoleTitle:       optText(in.RoleTitle),
		Currency:        optText(in.Currency),
		BaseSalary:      optInt4Ptr(in.BaseSalary),
		AnnualBonusPct:  bonus,
		SignOnBonus:     optInt4Ptr(in.SignOnBonus),
		EquityTotal:     optInt4Ptr(in.EquityTotal),
		EquityVestYears: optInt2Ptr(in.EquityVestYears),
		BenefitsAnnual:  optInt4Ptr(in.BenefitsAnnual),
		PtoDays:         optInt2Ptr(in.PTODays),
		Remote:          optBoolPtr(in.Remote),
		Location:        optText(in.Location),
		Status:          optText(in.Status),
		Notes:           optText(in.Notes),
		SetExpiresAt:    in.SetExpiresAt,
		ExpiresAt:       optTimestamptz(in.ExpiresAt),
		ID:              oid,
		ProfileID:       pid,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	dto := JobOfferDTO{
		ID:              row.ID,
		ApplicationID:   row.ApplicationID,
		CompanyName:     row.CompanyName,
		RoleTitle:       row.RoleTitle,
		Currency:        row.Currency,
		BaseSalary:      int(row.BaseSalary),
		AnnualBonusPct:  row.AnnualBonusPct,
		SignOnBonus:     int(row.SignOnBonus),
		EquityTotal:     int(row.EquityTotal),
		EquityVestYears: int(row.EquityVestYears),
		BenefitsAnnual:  int(row.BenefitsAnnual),
		PTODays:         int(row.PtoDays),
		Remote:          row.Remote,
		Location:        row.Location,
		Status:          row.Status,
		Notes:           row.Notes,
		ExpiresAt:       pgTimestamptzPtr(row.ExpiresAt),
		CreatedAt:       database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:       database.PgTimestamptzTime(row.UpdatedAt),
	}
	return &dto, nil
}

func (r *Repository) DeleteJobOffer(ctx context.Context, id, profileID string) (bool, error) {
	oid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteJobOffer(ctx, postgres.DeleteJobOfferParams{ID: oid, ProfileID: pid})
	return n > 0, err
}

func (r *Repository) ListInterviewPrepNotes(ctx context.Context, profileID, applicationID string) ([]InterviewPrepNoteDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	aid, _ := optUUIDParam(applicationID)
	rows, err := r.db.Q.ListInterviewPrepNotes(ctx, postgres.ListInterviewPrepNotesParams{
		ProfileID:     pid,
		ApplicationID: aid,
	})
	if err != nil {
		return nil, err
	}
	out := make([]InterviewPrepNoteDTO, len(rows))
	for i, row := range rows {
		var rating *int
		if row.Rating.Valid {
			v := int(row.Rating.Int16)
			rating = &v
		}
		out[i] = InterviewPrepNoteDTO{
			ID:             row.ID,
			ApplicationID:  row.ApplicationID,
			RoundName:      row.RoundName,
			RoundType:      row.RoundType,
			ScheduledAt:    pgTimestamptzPtr(row.ScheduledAt),
			Interviewers:   row.Interviewers,
			QuestionsAsked: row.QuestionsAsked,
			Notes:          row.Notes,
			Rating:         rating,
			Outcome:        row.Outcome,
			CreatedAt:      database.PgTimestamptzTime(row.CreatedAt),
			UpdatedAt:      database.PgTimestamptzTime(row.UpdatedAt),
		}
	}
	return out, nil
}

func (r *Repository) CreateInterviewPrepNote(ctx context.Context, profileID, applicationID, roundName, roundType, interviewers, questionsAsked, notes, outcome string, scheduledAt *time.Time, rating *int) (InterviewPrepNoteDTO, error) {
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
	row, err := r.db.Q.CreateInterviewPrepNote(ctx, postgres.CreateInterviewPrepNoteParams{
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
	return InterviewPrepNoteDTO{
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
	}, nil
}

func (r *Repository) UpdateInterviewPrepNote(ctx context.Context, id, profileID string, roundName, roundType, interviewers, questionsAsked, notes, outcome *string, setScheduledAt bool, scheduledAt *time.Time, rating *int) (*InterviewPrepNoteDTO, error) {
	nid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var pgSched pgtype.Timestamptz
	if scheduledAt != nil {
		pgSched = pgtype.Timestamptz{Time: *scheduledAt, Valid: true}
	}
	row, err := r.db.Q.UpdateInterviewPrepNote(ctx, postgres.UpdateInterviewPrepNoteParams{
		RoundName:      optText(roundName),
		RoundType:      optText(roundType),
		SetScheduledAt: setScheduledAt,
		ScheduledAt:    pgSched,
		Interviewers:   optText(interviewers),
		QuestionsAsked: optText(questionsAsked),
		Notes:          optText(notes),
		Rating:         optInt2Ptr(rating),
		Outcome:        optText(outcome),
		ID:             nid,
		ProfileID:      pid,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var ratPtr *int
	if row.Rating.Valid {
		v := int(row.Rating.Int16)
		ratPtr = &v
	}
	dto := InterviewPrepNoteDTO{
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
	return &dto, nil
}

func (r *Repository) DeleteInterviewPrepNote(ctx context.Context, id, profileID string) (bool, error) {
	nid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteInterviewPrepNote(ctx, postgres.DeleteInterviewPrepNoteParams{ID: nid, ProfileID: pid})
	return n > 0, err
}
