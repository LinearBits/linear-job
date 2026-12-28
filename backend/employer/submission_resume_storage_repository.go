package employer

import (
	"context"
	"errors"
	"log/slog"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
)

func (r *Repository) ApplicantResume(ctx context.Context, organizationID, submissionID string) (string, string, []byte, error) {
	var (
		filename, contentType string
		storageKey, sha       string
		sizeBytes             int
		data                  []byte
	)
	err := r.db.Pool().QueryRow(ctx, `
		select resume_filename, resume_content_type,
		  coalesce(resume_storage_key, ''), resume_file_sha256,
		  coalesce(resume_file_size_bytes, 0), resume_file
		from jobs.employer_application_submissions
		where id=$1::uuid and organization_id=$2::uuid`,
		submissionID, organizationID).Scan(&filename, &contentType, &storageKey, &sha, &sizeBytes, &data)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", nil, ErrNotFound
	}
	if err != nil {
		return "", "", nil, err
	}
	if storageKey != "" {
		loaded, loadErr := downloadVerifiedSubmissionResume(ctx, r.files, storageKey, sha, sizeBytes)
		if loadErr == nil {
			return filename, contentType, loaded, nil
		}
		if len(data) > 0 {
			slog.WarnContext(ctx, "employer: submission resume bucket read failed; falling back to legacy DB bytes",
				"submission", submissionID, "error", loadErr)
			return filename, contentType, data, nil
		}
		if errors.Is(loadErr, jobcontract.ErrFileNotFound) {
			return "", "", nil, ErrNotFound
		}
		return "", "", nil, loadErr
	}
	if len(data) == 0 {
		return "", "", nil, ErrNotFound
	}
	return filename, contentType, data, nil
}

// PurgeSubmittedResumesForProfile deletes every bucket-backed résumé attached
// to submissions from profileID before GDPR erasure scrubs the rows.
func (r *Repository) PurgeSubmittedResumesForProfile(ctx context.Context, profileID string) {
	if r == nil || r.files == nil {
		return
	}
	rows, err := r.db.Pool().Query(ctx, `
select resume_storage_key
from jobs.employer_application_submissions
where candidate_profile_id = $1::uuid
  and resume_storage_key is not null
  and resume_storage_key <> ''`, profileID)
	if err != nil {
		slog.WarnContext(ctx, "employer: list submitted resumes for profile purge failed", "profile", profileID, "error", err)
		return
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var key string
		if scanErr := rows.Scan(&key); scanErr == nil && key != "" {
			keys = append(keys, key)
		}
	}
	if err := rows.Err(); err != nil {
		slog.WarnContext(ctx, "employer: iterate submitted resumes for profile purge failed", "profile", profileID, "error", err)
	}
	for _, key := range keys {
		deleteSubmissionResumeObject(ctx, r.files, key)
	}
}
