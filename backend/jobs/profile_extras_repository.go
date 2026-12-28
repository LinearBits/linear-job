package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// The migration 405 columns on the applicant profile and apply preferences are
// read and written in plain SQL beside the generated queries, in the same
// transaction as the generated upsert.

type rowQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

const profileExtrasSelect = `
select employment_status, start_mode, coalesce(to_char(start_date, 'YYYY-MM-DD'), ''),
       coalesce(to_char(date_of_birth, 'YYYY-MM-DD'), ''), address_line2, city, region,
       postal_code, country, nationality, race_ethnicity, sexual_orientation, transgender,
       authorized_countries, security_clearance, drivers_license, comp_currency,
       current_salary, expected_bonus, wants_equity, gpa::float8, gpa_scale::float8,
       exists (select 1 from jobs.jobtrace_applicant_photos ph where ph.profile_id = a.profile_id)
  from jobs.jobtrace_applicant_profile a
 where a.profile_id = $1`

func loadProfileExtras(ctx context.Context, q rowQuerier, pid pgtype.UUID, p *ApplicantProfile) error {
	err := q.QueryRow(ctx, profileExtrasSelect, pid).Scan(
		&p.EmploymentStatus, &p.StartMode, &p.StartDate, &p.DateOfBirth, &p.AddressLine2, &p.City,
		&p.Region, &p.PostalCode, &p.Country, &p.Nationality, &p.RaceEthnicity, &p.SexualOrientation,
		&p.Transgender, &p.AuthorizedCountries, &p.SecurityClearance, &p.DriversLicense, &p.CompCurrency,
		&p.CurrentSalary, &p.ExpectedBonus, &p.WantsEquity, &p.GPA, &p.GPAScale, &p.HasPhoto,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	if p.AuthorizedCountries == nil {
		p.AuthorizedCountries = []string{}
	}
	return err
}

func saveProfileExtras(ctx context.Context, q rowQuerier, pid pgtype.UUID, p ApplicantProfile) error {
	_, err := q.Exec(ctx, `
update jobs.jobtrace_applicant_profile
   set employment_status = $2, start_mode = $3, start_date = nullif($4, '')::date,
       date_of_birth = nullif($5, '')::date, address_line2 = $6, city = $7, region = $8,
       postal_code = $9, country = $10, nationality = $11, race_ethnicity = $12,
       sexual_orientation = $13, transgender = $14, authorized_countries = $15,
       security_clearance = $16, drivers_license = $17, comp_currency = $18,
       current_salary = $19, expected_bonus = $20, wants_equity = $21, gpa = $22, gpa_scale = $23
 where profile_id = $1`,
		pid, p.EmploymentStatus, p.StartMode, p.StartDate, p.DateOfBirth, p.AddressLine2, p.City,
		p.Region, p.PostalCode, p.Country, p.Nationality, p.RaceEthnicity, p.SexualOrientation,
		p.Transgender, nonNilSlice(p.AuthorizedCountries), p.SecurityClearance, p.DriversLicense,
		p.CompCurrency, p.CurrentSalary, p.ExpectedBonus, p.WantsEquity, p.GPA, p.GPAScale,
	)
	return err
}

func loadPreferenceExtras(ctx context.Context, q rowQuerier, pid pgtype.UUID, p *ApplyPreferences) error {
	var locations []byte
	err := q.QueryRow(ctx, `
select experience_levels, job_types, contract_types, industries, location_prefs, radius_km, min_salary, min_hourly_rate, salary_currency, weekly_goal
  from jobs.jobtrace_apply_preferences
 where profile_id = $1`, pid).Scan(
		&p.ExperienceLevels, &p.JobTypes, &p.ContractTypes, &p.Industries, &locations, &p.RadiusKm, &p.MinSalary, &p.MinHourlyRate, &p.SalaryCurrency, &p.WeeklyGoal,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	if err == nil && len(locations) > 0 {
		if jerr := json.Unmarshal(locations, &p.LocationPrefs); jerr != nil {
			p.LocationPrefs = nil
		}
	}
	fillPreferenceDefaults(p)
	return err
}

func savePreferenceExtras(ctx context.Context, q rowQuerier, pid pgtype.UUID, p ApplyPreferences) error {
	locations, err := json.Marshal(storedLocationPrefs(p))
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `
update jobs.jobtrace_apply_preferences
   set experience_levels = $2, job_types = $3, contract_types = $4, industries = $5, location_prefs = $6::jsonb,
       radius_km = $7, min_salary = $8, min_hourly_rate = $9, salary_currency = $10, weekly_goal = $11
 where profile_id = $1`,
		pid, nonNilSlice(p.ExperienceLevels), nonNilSlice(p.JobTypes), nonNilSlice(p.ContractTypes), nonNilSlice(p.Industries),
		string(locations), p.RadiusKm, p.MinSalary, p.MinHourlyRate, p.SalaryCurrency, max(1, min(200, p.WeeklyGoal)),
	)
	return err
}

// storedLocationPrefs is what location_prefs keeps: at most maxLocationPrefs places.
func storedLocationPrefs(p ApplyPreferences) []LocationPref {
	prefs := nonNilLocationPrefs(p.LocationPrefs)
	if len(prefs) > maxLocationPrefs {
		prefs = prefs[:maxLocationPrefs]
	}
	return prefs
}

func nonNilLocationPrefs(list []LocationPref) []LocationPref {
	if list == nil {
		return []LocationPref{}
	}
	for i := range list {
		if list[i].Modes == nil {
			list[i].Modes = []string{}
		}
	}
	return list
}

func fillPreferenceDefaults(p *ApplyPreferences) {
	p.ExperienceLevels = nonNilSlice(p.ExperienceLevels)
	p.JobTypes = nonNilSlice(p.JobTypes)
	p.ContractTypes = nonNilSlice(p.ContractTypes)
	p.Industries = nonNilSlice(p.Industries)
	p.LocationPrefs = nonNilLocationPrefs(p.LocationPrefs)
	if p.SalaryCurrency == "" {
		p.SalaryCurrency = "USD"
	}
	if p.WeeklyGoal <= 0 {
		p.WeeklyGoal = 10
	}
}

// --- Applicant photo ---

// applicantPhotoStore is optional so handler fakes need not implement it.
type applicantPhotoStore interface {
	GetApplicantPhoto(ctx context.Context, profileID string) (contentType string, data []byte, found bool, err error)
	PutApplicantPhoto(ctx context.Context, profileID, contentType string, data []byte) error
	DeleteApplicantPhoto(ctx context.Context, profileID string) error
}

func (r *Repository) GetApplicantPhoto(ctx context.Context, profileID string) (string, []byte, bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return "", nil, false, err
	}
	var (
		contentType string
		storageKey  string
		digest      string
		byteSize    int
		data        []byte
	)
	err = r.db.Pool().QueryRow(ctx, `
select content_type, coalesce(storage_key, ''), coalesce(sha256, ''), coalesce(byte_size, 0), bytes
from jobs.jobtrace_applicant_photos
where profile_id = $1`, pid).Scan(&contentType, &storageKey, &digest, &byteSize, &data)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil, false, nil
	}
	if err != nil {
		return "", nil, false, err
	}
	if storageKey != "" {
		loaded, loadErr := downloadVerifiedApplicantPhoto(ctx, r.files, storageKey, digest, byteSize)
		if loadErr == nil {
			return contentType, loaded, true, nil
		}
		if len(data) > 0 {
			slog.WarnContext(ctx, "jobs: applicant photo bucket read failed; falling back to legacy DB bytes",
				"profile", profileID, "error", loadErr)
			return contentType, data, true, nil
		}
		if errors.Is(loadErr, jobcontract.ErrFileNotFound) {
			return "", nil, false, nil
		}
		return "", nil, false, loadErr
	}
	if len(data) == 0 {
		return "", nil, false, nil
	}
	return contentType, data, true, nil
}

func (r *Repository) PutApplicantPhoto(ctx context.Context, profileID, contentType string, data []byte) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	var (
		storageKey *string
		digest     *string
		dbBytes    = data
	)
	if key, sha, uploaded, upErr := uploadApplicantPhotoObject(ctx, r.files, profileID, contentType, data); upErr != nil {
		return upErr
	} else if uploaded {
		storageKey = &key
		digest = &sha
		dbBytes = nil
	}

	var prevKey string
	err = r.db.Pool().QueryRow(ctx, `
with prev as (
  select storage_key
  from jobs.jobtrace_applicant_photos
  where profile_id = $1
), upserted as (
  insert into jobs.jobtrace_applicant_photos (profile_id, content_type, bytes, storage_key, byte_size, sha256)
  values ($1, $2, $3, $4, $5, $6)
  on conflict (profile_id) do update
     set content_type = excluded.content_type,
         bytes = excluded.bytes,
         storage_key = excluded.storage_key,
         byte_size = excluded.byte_size,
         sha256 = excluded.sha256,
         updated_at = now()
  returning profile_id
)
select coalesce((select storage_key from prev limit 1), '') from upserted`,
		pid, contentType, dbBytes, storageKey, len(data), digest).Scan(&prevKey)
	if err != nil {
		if storageKey != nil && *storageKey != prevKey {
			deleteApplicantPhotoObject(ctx, r.files, *storageKey)
		}
		return err
	}
	if prevKey != "" && (storageKey == nil || prevKey != *storageKey) {
		deleteApplicantPhotoObject(ctx, r.files, prevKey)
	}
	return nil
}

func (r *Repository) DeleteApplicantPhoto(ctx context.Context, profileID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	var storageKey string
	err = r.db.Pool().QueryRow(ctx, `
delete from jobs.jobtrace_applicant_photos
where profile_id = $1
returning coalesce(storage_key, '')`, pid).Scan(&storageKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if storageKey != "" {
		deleteApplicantPhotoObject(ctx, r.files, storageKey)
	}
	return nil
}

// PurgeApplicantPhotoObject deletes any bucket-backed applicant photo for
// profileID ahead of GDPR account erasure.
func (r *Repository) PurgeApplicantPhotoObject(ctx context.Context, profileID string) {
	if r == nil || r.files == nil {
		return
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return
	}
	var storageKey string
	err = r.db.Pool().QueryRow(ctx, `
select coalesce(storage_key, '')
from jobs.jobtrace_applicant_photos
where profile_id = $1`, pid).Scan(&storageKey)
	if err == nil && storageKey != "" {
		deleteApplicantPhotoObject(ctx, r.files, storageKey)
	}
}
