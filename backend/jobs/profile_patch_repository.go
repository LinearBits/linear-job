package jobs

import (
	"context"
	"encoding/json"
	"slices"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// PatchApplicantProfile writes the fields of in named in fields (JSON names)
// and keeps every other column as stored. The stored row is read under its
// lock in the write's transaction, so saves of different fields never undo
// each other. Extension-managed extra keys keep their stored values.
func (r *Repository) PatchApplicantProfile(ctx context.Context, profileID string, in ApplicantProfile, fields []string) (ApplicantProfile, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ApplicantProfile{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ApplicantProfile{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockOwnRow(ctx, tx, "linear_job.jobtrace_applicant_profile", pid); err != nil {
		return ApplicantProfile{}, err
	}
	row, err := r.db.Q.WithTx(tx).GetJobtraceApplicantProfile(ctx, pid)
	if err != nil {
		return ApplicantProfile{}, err
	}
	current := applicantProfileFromRow(row)
	if err := loadProfileExtras(ctx, tx, pid, &current); err != nil {
		return ApplicantProfile{}, err
	}
	if slices.Contains(fields, "extra") {
		keepExtensionExtra(&in, &current)
		keepVaultExtra(&in, &current)
	}
	copyJSONFields(&current, in, fields)
	storeVaultFields(&current, fields)
	out, err := r.writeApplicantProfile(ctx, tx, pid, current)
	if err != nil {
		return ApplicantProfile{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return ApplicantProfile{}, err
	}
	return out, nil
}

// FillApplicantProfile writes each field group of in whose first field is
// blank on the row as read under its lock, so a value the member saved while
// the caller worked is never replaced.
func (r *Repository) FillApplicantProfile(ctx context.Context, profileID string, in ApplicantProfile, groups [][]string) ([]string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockOwnRow(ctx, tx, "linear_job.jobtrace_applicant_profile", pid); err != nil {
		return nil, err
	}
	row, err := r.db.Q.WithTx(tx).GetJobtraceApplicantProfile(ctx, pid)
	if err != nil {
		return nil, err
	}
	current := applicantProfileFromRow(row)
	if err := loadProfileExtras(ctx, tx, pid, &current); err != nil {
		return nil, err
	}
	filled := fillBlankJSONFields(&current, in, groups)
	if len(filled) == 0 {
		return nil, nil
	}
	if _, err := r.writeApplicantProfile(ctx, tx, pid, current); err != nil {
		return nil, err
	}
	return filled, tx.Commit(ctx)
}

// FillApplyPreferences is FillApplicantProfile for the apply preferences row.
func (r *Repository) FillApplyPreferences(ctx context.Context, profileID string, in ApplyPreferences, groups [][]string) ([]string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockOwnRow(ctx, tx, "linear_job.jobtrace_apply_preferences", pid); err != nil {
		return nil, err
	}
	row, err := r.db.Q.WithTx(tx).GetJobtraceApplyPreferences(ctx, pid)
	if err != nil {
		return nil, err
	}
	current := applyPreferencesFromRow(row)
	if err := loadPreferenceExtras(ctx, tx, pid, &current); err != nil {
		return nil, err
	}
	filled := fillBlankJSONFields(&current, in, groups)
	if len(filled) == 0 {
		return nil, nil
	}
	if _, err := r.writeApplyPreferences(ctx, tx, pid, current); err != nil {
		return nil, err
	}
	return filled, tx.Commit(ctx)
}

// MergeApplicantProfileExtra sets top-level keys of the profile's extra to
// JSON values in one statement.
func (r *Repository) MergeApplicantProfileExtra(ctx context.Context, profileID string, values map[string]json.RawMessage) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	encoded, err := json.Marshal(values)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
		insert into linear_job.jobtrace_applicant_profile (profile_id, extra)
		values ($1, $2::jsonb)
		on conflict (profile_id) do update
		set extra = jobtrace_applicant_profile.extra || $2::jsonb,
		    updated_at = now()
	`, pid, string(encoded))
	return err
}

// PatchApplyPreferences is PatchApplicantProfile for the shared apply
// preferences row.
func (r *Repository) PatchApplyPreferences(ctx context.Context, profileID string, in ApplyPreferences, fields []string) (ApplyPreferences, error) {
	return r.EditApplyPreferences(ctx, profileID, func(current *ApplyPreferences) (bool, error) {
		copyJSONFields(current, in, fields)
		return true, nil
	})
}

// EditApplyPreferences applies edit to the stored preferences while their row
// is locked, so an edit that depends on the stored value loses no other save.
// Nothing is written when edit reports no change.
func (r *Repository) EditApplyPreferences(ctx context.Context, profileID string, edit func(*ApplyPreferences) (bool, error)) (ApplyPreferences, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ApplyPreferences{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ApplyPreferences{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockOwnRow(ctx, tx, "linear_job.jobtrace_apply_preferences", pid); err != nil {
		return ApplyPreferences{}, err
	}
	row, err := r.db.Q.WithTx(tx).GetJobtraceApplyPreferences(ctx, pid)
	if err != nil {
		return ApplyPreferences{}, err
	}
	current := applyPreferencesFromRow(row)
	if err := loadPreferenceExtras(ctx, tx, pid, &current); err != nil {
		return ApplyPreferences{}, err
	}
	if changed, err := edit(&current); err != nil || !changed {
		return current, err
	}
	out, err := r.writeApplyPreferences(ctx, tx, pid, current)
	if err != nil {
		return ApplyPreferences{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return ApplyPreferences{}, err
	}
	return out, nil
}

// lockOwnRow creates the profile's row with its column defaults when it is
// missing and locks it until tx ends. table is a fixed name, never input.
func lockOwnRow(ctx context.Context, tx pgx.Tx, table string, pid pgtype.UUID) error {
	if _, err := tx.Exec(ctx, `insert into `+table+` (profile_id) values ($1) on conflict (profile_id) do nothing`, pid); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `select 1 from `+table+` where profile_id = $1 for update`, pid)
	return err
}

// SetApplicantProfileExtra sets and removes top-level keys of the profile's
// extra object in one statement, leaving its other keys and columns alone.
func (r *Repository) SetApplicantProfileExtra(ctx context.Context, profileID string, set map[string]string, remove []string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	encoded, err := json.Marshal(set)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
		insert into linear_job.jobtrace_applicant_profile (profile_id, extra)
		values ($1, $2::jsonb)
		on conflict (profile_id) do update
		set extra = (jobtrace_applicant_profile.extra - $3::text[]) || $2::jsonb,
		    updated_at = now()
	`, pid, string(encoded), nonNilSlice(remove))
	return err
}
