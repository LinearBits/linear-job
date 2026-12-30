package jobs

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// --- Applicant profile vault ---

func (r *Repository) GetApplicantProfile(ctx context.Context, profileID string) (*ApplicantProfile, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.GetJobtraceApplicantProfile(ctx, pid)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	p := applicantProfileFromRow(row)
	if err := loadProfileExtras(ctx, r.db.Pool(), pid, &p); err != nil {
		return nil, err
	}
	return &p, nil
}

func (r *Repository) UpsertApplicantProfile(ctx context.Context, profileID string, in ApplicantProfile) (ApplicantProfile, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ApplicantProfile{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ApplicantProfile{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	out, err := r.writeApplicantProfile(ctx, tx, pid, in)
	if err != nil {
		return ApplicantProfile{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return ApplicantProfile{}, err
	}
	return out, nil
}

// writeApplicantProfile writes every column of in inside tx.
func (r *Repository) writeApplicantProfile(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, in ApplicantProfile) (ApplicantProfile, error) {
	extra := in.Extra
	if len(extra) == 0 {
		extra = json.RawMessage("{}")
	}
	row, err := r.db.Q.WithTx(tx).UpsertJobtraceApplicantProfile(ctx, postgres.UpsertJobtraceApplicantProfileParams{
		ProfileID:         pid,
		FullName:          in.FullName,
		Email:             in.Email,
		Phone:             in.Phone,
		Location:          in.Location,
		Address:           in.Address,
		WorkAuthorized:    optionalBool(in.WorkAuthorized),
		NeedsSponsorship:  optionalBool(in.NeedsSponsorship),
		WillingToRelocate: optionalBool(in.WillingToRelocate),
		SalaryExpectation: in.SalaryExpectation,
		LinkedinUrl:       in.LinkedInURL,
		GithubUrl:         in.GitHubURL,
		PortfolioUrl:      in.PortfolioURL,
		Gender:            in.Gender,
		VeteranStatus:     in.VeteranStatus,
		DisabilityStatus:  in.DisabilityStatus,
		Extra:             extra,
	})
	if err != nil {
		return ApplicantProfile{}, err
	}
	if err := saveProfileExtras(ctx, tx, pid, in); err != nil {
		return ApplicantProfile{}, err
	}
	out := applicantProfileFromUpsert(row)
	if err := loadProfileExtras(ctx, tx, pid, &out); err != nil {
		return ApplicantProfile{}, err
	}
	return out, nil
}

func applicantProfileFromRow(row postgres.GetJobtraceApplicantProfileRow) ApplicantProfile {
	return ApplicantProfile{
		ProfileID:           database.PgUUIDString(row.ProfileID),
		FullName:            row.FullName,
		Email:               row.Email,
		Phone:               row.Phone,
		Location:            row.Location,
		Address:             row.Address,
		WorkAuthorized:      boolPtr(row.WorkAuthorized),
		NeedsSponsorship:    boolPtr(row.NeedsSponsorship),
		WillingToRelocate:   boolPtr(row.WillingToRelocate),
		SalaryExpectation:   row.SalaryExpectation,
		LinkedInURL:         row.LinkedinUrl,
		GitHubURL:           row.GithubUrl,
		PortfolioURL:        row.PortfolioUrl,
		Gender:              row.Gender,
		VeteranStatus:       row.VeteranStatus,
		DisabilityStatus:    row.DisabilityStatus,
		Extra:               json.RawMessage(row.Extra),
		ApplyInboxLocalPart: row.ApplyInboxLocalPart,
		ApplyInboxAddress:   row.ApplyInboxAddress,
		ApplyInboxEnabled:   row.ApplyInboxEnabled,
		CreatedAt:           database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:           database.PgTimestamptzTime(row.UpdatedAt),
	}
}

func applicantProfileFromUpsert(row postgres.UpsertJobtraceApplicantProfileRow) ApplicantProfile {
	return applicantProfileFromRow(postgres.GetJobtraceApplicantProfileRow(row))
}

func applicantProfileFromSetInbox(row postgres.SetJobtraceApplyInboxRow) ApplicantProfile {
	return applicantProfileFromUpsert(postgres.UpsertJobtraceApplicantProfileRow(row))
}

func optionalBool(b *bool) pgtype.Bool {
	if b == nil {
		return pgtype.Bool{}
	}
	return pgtype.Bool{Bool: *b, Valid: true}
}

func boolPtr(b pgtype.Bool) *bool {
	if !b.Valid {
		return nil
	}
	v := b.Bool
	return &v
}

// --- Answer library ---

func (r *Repository) ListAnswers(ctx context.Context, profileID string) ([]Answer, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobtraceAnswers(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make([]Answer, len(rows))
	for i, row := range rows {
		out[i] = Answer{
			ID:        row.ID,
			Category:  row.Category,
			Question:  row.Question,
			Answer:    row.Answer,
			IsDefault: row.IsDefault,
			CreatedAt: database.PgTimestamptzTime(row.CreatedAt),
			UpdatedAt: database.PgTimestamptzTime(row.UpdatedAt),
		}
	}
	return out, nil
}

func (r *Repository) PageAnswers(ctx context.Context, profileID, category, search string, limit, offset int, favoriteIDs []string) (AnswersPage, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return AnswersPage{}, err
	}
	ids := make([]pgtype.UUID, 0, len(favoriteIDs))
	for _, raw := range favoriteIDs {
		if id, err := database.ParseUUID(raw); err == nil {
			ids = append(ids, id)
		}
	}
	rows, err := r.db.Q.PageJobtraceAnswers(ctx, postgres.PageJobtraceAnswersParams{
		ProfileID:      pid,
		CategoryFilter: category,
		SearchQuery:    search,
		PageLimit:      database.Int32Clamp(limit),
		PageOffset:     database.Int32Clamp(offset),
		FavoritesOnly:  favoriteIDs != nil,
		FavoriteIds:    ids,
	})
	if err != nil {
		return AnswersPage{}, err
	}
	page := AnswersPage{Answers: make([]Answer, len(rows)), Totals: make(map[string]int)}
	if offset == 0 && category == "" {
		stats, err := r.db.Q.GetJobtraceAnswerLibraryStats(ctx, pid)
		if err != nil {
			return AnswersPage{}, err
		}
		page.Stats = &AnswerLibraryStats{CoveredCategories: int(stats.CoveredCategories), DefaultCount: int(stats.DefaultCount)}
	}
	for i, row := range rows {
		page.Answers[i] = Answer{
			ID:        row.ID,
			Category:  row.Category,
			Question:  row.Question,
			Answer:    row.Answer,
			IsDefault: row.IsDefault,
			CreatedAt: database.PgTimestamptzTime(row.CreatedAt),
			UpdatedAt: database.PgTimestamptzTime(row.UpdatedAt),
		}
		page.Totals[row.Category] = int(row.CategoryTotal)
	}
	return page, nil
}

func (r *Repository) CreateAnswer(ctx context.Context, profileID, category, question, answer string, isDefault bool) (Answer, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return Answer{}, err
	}
	row, err := r.db.Q.InsertJobtraceAnswer(ctx, postgres.InsertJobtraceAnswerParams{
		ProfileID: pid,
		Category:  category,
		Question:  question,
		Answer:    answer,
		IsDefault: isDefault,
	})
	if err != nil {
		return Answer{}, err
	}
	return Answer{
		ID:        row.ID,
		Category:  row.Category,
		Question:  row.Question,
		Answer:    row.Answer,
		IsDefault: row.IsDefault,
		CreatedAt: database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt: database.PgTimestamptzTime(row.UpdatedAt),
	}, nil
}

func (r *Repository) UpdateAnswer(ctx context.Context, id, profileID string, category, question, answer *string, isDefault *bool) (*Answer, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var isDefaultArg pgtype.Bool
	if isDefault != nil {
		isDefaultArg = pgtype.Bool{Bool: *isDefault, Valid: true}
	}
	row, err := r.db.Q.UpdateJobtraceAnswer(ctx, postgres.UpdateJobtraceAnswerParams{
		Category:  database.OptionalText(category),
		Question:  database.OptionalText(question),
		Answer:    database.OptionalText(answer),
		IsDefault: isDefaultArg,
		ID:        uid,
		ProfileID: pid,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out := Answer{
		ID:        row.ID,
		Category:  row.Category,
		Question:  row.Question,
		Answer:    row.Answer,
		IsDefault: row.IsDefault,
		CreatedAt: database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt: database.PgTimestamptzTime(row.UpdatedAt),
	}
	return &out, nil
}

func (r *Repository) DeleteAnswer(ctx context.Context, id, profileID string) (bool, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteJobtraceAnswer(ctx, postgres.DeleteJobtraceAnswerParams{ID: uid, ProfileID: pid})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

// --- Cover letters ---

func (r *Repository) ListCoverLetters(ctx context.Context, profileID string) ([]CoverLetter, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobtraceCoverLetters(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make([]CoverLetter, len(rows))
	for i, row := range rows {
		out[i] = coverLetterFromListRow(row)
	}
	return out, nil
}

func (r *Repository) PageCoverLetters(ctx context.Context, profileID, search string, limit, offset int) ([]CoverLetter, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.PageJobtraceCoverLetters(ctx, postgres.PageJobtraceCoverLettersParams{
		ProfileID:   pid,
		SearchQuery: search,
		PageLimit:   database.Int32Clamp(limit),
		PageOffset:  database.Int32Clamp(offset),
	})
	if err != nil {
		return nil, err
	}
	out := make([]CoverLetter, len(rows))
	for i, row := range rows {
		out[i] = coverLetterFromListRow(postgres.ListJobtraceCoverLettersRow(row))
	}
	return out, nil
}

func (r *Repository) GetCoverLetter(ctx context.Context, id, profileID string) (*CoverLetter, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.GetJobtraceCoverLetter(ctx, postgres.GetJobtraceCoverLetterParams{ID: uid, ProfileID: pid})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	cl := coverLetterFromGetRow(row)
	return &cl, nil
}

func (r *Repository) CreateCoverLetter(ctx context.Context, profileID string, jobID *string, title, jobTitle, jobCompany, body, tone, source, model string) (CoverLetter, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return CoverLetter{}, err
	}
	var jid pgtype.UUID
	if jobID != nil {
		jid, err = database.ParseUUID(*jobID)
		if err != nil {
			return CoverLetter{}, err
		}
	}
	row, err := r.db.Q.InsertJobtraceCoverLetter(ctx, postgres.InsertJobtraceCoverLetterParams{
		ProfileID:  pid,
		JobID:      jid,
		Title:      title,
		JobTitle:   jobTitle,
		JobCompany: jobCompany,
		Body:       body,
		Tone:       tone,
		Source:     source,
		Model:      model,
	})
	if err != nil {
		return CoverLetter{}, err
	}
	return CoverLetter{
		ID:         row.ID,
		JobID:      nullableStringOrNil(row.JobID),
		Title:      row.Title,
		JobTitle:   row.JobTitle,
		JobCompany: row.JobCompany,
		Body:       row.Body,
		Tone:       row.Tone,
		Source:     row.Source,
		Model:      row.Model,
		CreatedAt:  database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:  database.PgTimestamptzTime(row.UpdatedAt),
	}, nil
}

func (r *Repository) UpdateCoverLetter(ctx context.Context, id, profileID string, title, body, tone *string) (*CoverLetter, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.UpdateJobtraceCoverLetter(ctx, postgres.UpdateJobtraceCoverLetterParams{
		Title:     database.OptionalText(title),
		Body:      database.OptionalText(body),
		Tone:      database.OptionalText(tone),
		ID:        uid,
		ProfileID: pid,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	cl := CoverLetter{
		ID:         row.ID,
		JobID:      nullableStringOrNil(row.JobID),
		Title:      row.Title,
		JobTitle:   row.JobTitle,
		JobCompany: row.JobCompany,
		Body:       row.Body,
		Tone:       row.Tone,
		Source:     row.Source,
		Model:      row.Model,
		CreatedAt:  database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:  database.PgTimestamptzTime(row.UpdatedAt),
	}
	return &cl, nil
}

func (r *Repository) DeleteCoverLetter(ctx context.Context, id, profileID string) (bool, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteJobtraceCoverLetter(ctx, postgres.DeleteJobtraceCoverLetterParams{ID: uid, ProfileID: pid})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func coverLetterFromListRow(row postgres.ListJobtraceCoverLettersRow) CoverLetter {
	return CoverLetter{
		ID:         row.ID,
		JobID:      nullableStringOrNil(row.JobID),
		Title:      row.Title,
		JobTitle:   row.JobTitle,
		JobCompany: row.JobCompany,
		Body:       row.Body,
		Tone:       row.Tone,
		Source:     row.Source,
		Model:      row.Model,
		CreatedAt:  database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:  database.PgTimestamptzTime(row.UpdatedAt),
	}
}

func coverLetterFromGetRow(row postgres.GetJobtraceCoverLetterRow) CoverLetter {
	return CoverLetter{
		ID:         row.ID,
		JobID:      nullableStringOrNil(row.JobID),
		Title:      row.Title,
		JobTitle:   row.JobTitle,
		JobCompany: row.JobCompany,
		Body:       row.Body,
		Tone:       row.Tone,
		Source:     row.Source,
		Model:      row.Model,
		CreatedAt:  database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:  database.PgTimestamptzTime(row.UpdatedAt),
	}
}

func nullableStringOrNil(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
