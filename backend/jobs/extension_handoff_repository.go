package jobs

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// RecordExtensionApplicationWrite marks the extension connection that last
// wrote the application. It leaves updated_at alone: the row's version is
// what the client last saw.
func (r *Repository) RecordExtensionApplicationWrite(ctx context.Context, profileID, applicationID, tokenID string) error {
	_, err := r.db.Pool().Exec(ctx, `
		update linear_job.jobtrace_applications a
		set last_extension_token_id = t.id
		from linear_job.jobtrace_extension_tokens t
		where a.id = $1::uuid and a.profile_id = $2::uuid and t.id = $3::uuid and t.profile_id = a.profile_id
		  and a.last_extension_token_id is distinct from t.id
	`, applicationID, profileID, tokenID)
	return err
}

func (r *Repository) InsertExtensionApplicationEvent(ctx context.Context, applicationID, profileID, tokenID, kind, fromStatus, toStatus, note string) error {
	_, err := r.db.Pool().Exec(ctx, `
		insert into linear_job.jobtrace_application_events
			(application_id, profile_id, kind, from_status, to_status, note, extension_token_id)
		select a.id, a.profile_id, $4, $5, $6, $7, t.id
		from linear_job.jobtrace_applications a
		left join linear_job.jobtrace_extension_tokens t on t.id = $3::uuid and t.profile_id = a.profile_id
		where a.id = $1::uuid and a.profile_id = $2::uuid
	`, applicationID, profileID, tokenID, kind, fromStatus, toStatus, note)
	return err
}

// attachExtensionCapture writes a capture onto input.ApplicationID, the
// application an "Apply with Companion" tab was opened for, under the usual
// stage rules. A clientEventId already applied anywhere stays a duplicate.
// attached is false when the application is gone, or when the write collides
// with another row's unique URL or job identity, so normal matching runs.
func (r *Repository) attachExtensionCapture(ctx context.Context, pid pgtype.UUID, input ExtensionCaptureInput) (ExtensionCaptureRecord, bool, error) {
	if input.ApplicationID == "" {
		return ExtensionCaptureRecord{}, false, nil
	}
	if input.ClientEventID != "" {
		dup, err := r.FindExtensionCapture(ctx, database.PgUUIDString(pid), ExtensionCaptureLookup{ClientEventID: input.ClientEventID})
		if err != nil {
			return ExtensionCaptureRecord{}, false, err
		}
		if dup != nil && dup.MatchedBy == "clientEventId" {
			return *dup, true, nil
		}
	}
	existing := ExtensionCaptureRecord{MatchedBy: "applicationId"}
	var applyURL string
	err := r.db.Pool().QueryRow(ctx, `
		select a.id::text, a.source_url, a.canonical_url, a.ats_provider, a.ats_tenant, a.external_job_id,
			a.detection_payload, coalesce(j.apply_url, '')
		from linear_job.jobtrace_applications a
		left join linear_job.jobtrace_jobs j on j.id = a.job_id
		where a.id = $1::uuid and a.profile_id = $2
	`, input.ApplicationID, pid).Scan(&existing.ApplicationID, &existing.SourceURL, &existing.CanonicalURL,
		&existing.ATSProvider, &existing.ATSTenant, &existing.ExternalJobID, &existing.Detection, &applyURL)
	if errors.Is(err, pgx.ErrNoRows) {
		return ExtensionCaptureRecord{}, false, nil
	}
	if err != nil {
		return ExtensionCaptureRecord{}, false, err
	}
	existing.SourceURL = firstNonBlank(existing.SourceURL, applyURL)
	var updated ExtensionCaptureRecord
	if firstNonBlank(existing.CanonicalURL, extensionApplyURL(existing.SourceURL)) == input.CanonicalURL {
		updated, err = resolveExistingExtensionCapture(ctx, r.db.Pool(), pid, &existing, input)
	} else {
		updated, err = r.attachSameJobCapture(ctx, pid, &existing, input)
	}
	if database.IsUniqueViolation(err) {
		return ExtensionCaptureRecord{}, false, nil
	}
	if err != nil {
		return ExtensionCaptureRecord{}, true, err
	}
	r.promoteOrLinkExtensionJob(ctx, pid, updated.ApplicationID, input)
	return updated, true, nil
}
