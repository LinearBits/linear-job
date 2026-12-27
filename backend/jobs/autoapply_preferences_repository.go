package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// --- Apply preferences ---

func (r *Repository) GetApplyPreferences(ctx context.Context, profileID string) (ApplyPreferences, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ApplyPreferences{}, err
	}
	row, err := r.db.Q.GetJobtraceApplyPreferences(ctx, pid)
	if database.IsNoRows(err) {
		return defaultApplyPreferences(), nil
	}
	if err != nil {
		return ApplyPreferences{}, err
	}
	out := applyPreferencesFromRow(row)
	if err := loadPreferenceExtras(ctx, r.db.Pool(), pid, &out); err != nil {
		return ApplyPreferences{}, err
	}
	return out, nil
}

func defaultApplyPreferences() ApplyPreferences {
	return ApplyPreferences{
		Titles:            []string{},
		Locations:         []string{},
		RemotePref:        "any",
		MatchFloor:        60,
		DailyCap:          5,
		Sources:           []string{},
		ExcludedCompanies: []string{},
		AutopilotEnabled:  false,
		ExperienceLevels:  []string{},
		JobTypes:          []string{},
		ContractTypes:     []string{},
		Industries:        []string{},
		LocationPrefs:     []LocationPref{},
		SalaryCurrency:    "USD",
		WeeklyGoal:        10,
	}
}

func (r *Repository) UpsertApplyPreferences(ctx context.Context, profileID string, in ApplyPreferences) (ApplyPreferences, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ApplyPreferences{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ApplyPreferences{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	out, err := r.writeApplyPreferences(ctx, tx, pid, in)
	if err != nil {
		return ApplyPreferences{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return ApplyPreferences{}, err
	}
	return out, nil
}

// writeApplyPreferences writes every column of in inside tx.
func (r *Repository) writeApplyPreferences(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, in ApplyPreferences) (ApplyPreferences, error) {
	row, err := r.db.Q.WithTx(tx).UpsertJobtraceApplyPreferences(ctx, postgres.UpsertJobtraceApplyPreferencesParams{
		ProfileID:         pid,
		Titles:            nonNilSlice(in.Titles),
		Locations:         nonNilSlice(in.Locations),
		RemotePref:        in.RemotePref,
		MatchFloor:        database.Int32Clamp(in.MatchFloor),
		DailyCap:          database.Int32Clamp(in.DailyCap),
		Sources:           nonNilSlice(in.Sources),
		ExcludedCompanies: nonNilSlice(in.ExcludedCompanies),
		AutopilotEnabled:  in.AutopilotEnabled,
	})
	if err != nil {
		return ApplyPreferences{}, err
	}
	if err := savePreferenceExtras(ctx, tx, pid, in); err != nil {
		return ApplyPreferences{}, err
	}
	out := applyPreferencesFromRow(postgres.GetJobtraceApplyPreferencesRow(row))
	if err := loadPreferenceExtras(ctx, tx, pid, &out); err != nil {
		return ApplyPreferences{}, err
	}
	return out, nil
}

func (r *Repository) ListAutopilotPreferences(ctx context.Context, cursor string, limit int) ([]string, error) {
	after, err := keysetCursorUUID(cursor)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobtraceAutopilotProfiles(ctx, postgres.ListJobtraceAutopilotProfilesParams{
		Cursor: after,
		Lim:    database.Int32Clamp(limit),
	})
	if err != nil {
		return nil, err
	}
	out := make([]string, len(rows))
	for i, row := range rows {
		out[i] = database.PgUUIDString(row.ProfileID)
	}
	return out, nil
}

func nonNilSlice(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

func applyPreferencesFromRow(row postgres.GetJobtraceApplyPreferencesRow) ApplyPreferences {
	return ApplyPreferences{
		Titles:            row.Titles,
		Locations:         row.Locations,
		RemotePref:        row.RemotePref,
		MatchFloor:        int(row.MatchFloor),
		DailyCap:          int(row.DailyCap),
		Sources:           row.Sources,
		ExcludedCompanies: row.ExcludedCompanies,
		AutopilotEnabled:  row.AutopilotEnabled,
		UpdatedAt:         database.PgTimestamptzTime(row.UpdatedAt),
	}
}

// --- Review deck decisions ---

func (r *Repository) ListReviewedJobIDs(ctx context.Context, profileID string) (map[string]bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	ids, err := r.db.Q.ListJobtraceReviewedJobIDs(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make(map[string]bool, len(ids))
	for _, id := range ids {
		out[id] = true
	}
	return out, nil
}

// reviewSkipSnooze is how long a 'skip' hides a job from the review deck and
// autopilot. Only 'skip' gets an expiry: apply/decline leave snooze_until null,
// which the reviewed-ids query treats as permanent.
const reviewSkipSnooze = 14 * 24 * time.Hour

func (r *Repository) RecordReviewDecision(ctx context.Context, profileID, jobID, decision, reason string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return err
	}
	var snooze pgtype.Timestamptz
	if decision == "skip" {
		snooze = pgtype.Timestamptz{Time: time.Now().Add(reviewSkipSnooze), Valid: true}
	}
	_, err = r.db.Q.UpsertJobtraceReviewDecision(ctx, postgres.UpsertJobtraceReviewDecisionParams{
		ProfileID:   pid,
		JobID:       jid,
		Decision:    decision,
		Reason:      reason,
		SnoozeUntil: snooze,
	})
	return err
}

// DeclinedJob is one entry in the decline list: the decision plus enough of the
// job to name it in the UI and undo it.
type DeclinedJob struct {
	ID             int64     `json:"id"`
	JobID          string    `json:"jobId"`
	Decision       string    `json:"decision"`
	Reason         string    `json:"reason,omitempty"`
	CreatedAt      time.Time `json:"createdAt"`
	Title          string    `json:"title"`
	Location       string    `json:"location"`
	Remote         bool      `json:"remote"`
	Department     string    `json:"department"`
	ApplyURL       string    `json:"applyUrl"`
	JobStatus      string    `json:"jobStatus"`
	CompanyName    string    `json:"companyName"`
	CompanySlug    string    `json:"companySlug"`
	CompanyLogoURL string    `json:"companyLogoUrl"`
}

// ListDeclinedJobs returns one page of declines plus the unpaged total, so the
// client can page the rest — a decline past the page is otherwise unreachable.
func (r *Repository) ListDeclinedJobs(ctx context.Context, profileID string, limit, offset int) ([]DeclinedJob, int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, 0, err
	}
	rows, err := r.db.Q.ListJobtraceDeclinedJobs(ctx, postgres.ListJobtraceDeclinedJobsParams{
		ProfileID: pid,
		Off:       database.Int32Clamp(offset),
		Lim:       database.Int32Clamp(limit),
	})
	if err != nil {
		return nil, 0, err
	}
	total, err := r.db.Q.CountJobtraceDeclinedJobs(ctx, pid)
	if err != nil {
		return nil, 0, err
	}
	out := make([]DeclinedJob, len(rows))
	for i, row := range rows {
		out[i] = DeclinedJob{
			ID:             row.ID,
			JobID:          row.JobID,
			Decision:       row.Decision,
			Reason:         row.Reason,
			CreatedAt:      database.PgTimestamptzTime(row.CreatedAt),
			Title:          row.Title,
			Location:       row.Location,
			Remote:         row.Remote,
			Department:     row.Department,
			ApplyURL:       row.ApplyUrl,
			JobStatus:      row.JobStatus,
			CompanyName:    row.CompanyName,
			CompanySlug:    row.CompanySlug,
			CompanyLogoURL: row.CompanyLogoUrl,
		}
	}
	return out, int(total), nil
}

// ClearReviewDecision undoes a decision, returning the job to the review deck
// and to autopilot. ok=false means the profile had no decision on that job.
func (r *Repository) ClearReviewDecision(ctx context.Context, profileID, jobID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteJobtraceReviewDecision(ctx, postgres.DeleteJobtraceReviewDecisionParams{
		ProfileID: pid,
		JobID:     jid,
	})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}
