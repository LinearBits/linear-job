package resume

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-bits/shared/pgtext"
)

const (
	// maxSavedVariantsPerResume caps the versions a person saves by hand
	// (Tailor, Translate). AI Apply's per-job tailoring is not capped: a run
	// must not fail because the library is full.
	maxSavedVariantsPerResume = 50
	maxVariantLabelRunes      = 120
	maxVariantTextRunes       = 200
)

// ErrVariantLimit refuses a saved variant past maxSavedVariantsPerResume.
var ErrVariantLimit = errors.New("variant limit reached")

func (r *Repository) CreateResumeVariantForJob(
	ctx context.Context,
	resumeID, ownerID, label, focus, targetRole, mode string,
	mapping json.RawMessage,
	jobID, jobTitle, jobCompany string,
) (string, error) {
	v, err := r.createResumeVariant(ctx, resumeID, ownerID, label, focus, targetRole, mode, mapping, VariantJob{
		ID:      jobID,
		Title:   jobTitle,
		Company: jobCompany,
	}, 0)
	if err != nil || v == nil {
		return "", err
	}
	return v.ID, nil
}

// CreateResumeVariant saves a version the person made by hand; a résumé
// keeps at most maxSavedVariantsPerResume (ErrVariantLimit past that).
func (r *Repository) CreateResumeVariant(
	ctx context.Context,
	resumeID, ownerID, label, focus, targetRole, mode string,
	mapping json.RawMessage,
	job VariantJob,
) (*ResumeVariant, error) {
	return r.createResumeVariant(ctx, resumeID, ownerID, label, focus, targetRole, mode, mapping, job, maxSavedVariantsPerResume)
}

// createResumeVariant inserts a variant; limit > 0 counts the résumé's
// variants and inserts under one lock, so two saves cannot both take the
// last place.
func (r *Repository) createResumeVariant(
	ctx context.Context,
	resumeID, ownerID, label, focus, targetRole, mode string,
	mapping json.RawMessage,
	job VariantJob,
	limit int,
) (*ResumeVariant, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return nil, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	// Labels and job fields arrive as caller JSON, which can carry a NUL that
	// a text column refuses, and failed the save with a 500.
	params := postgres.CreateResumeVariantParams{
		ResumeID:       rid,
		OwnerProfileID: uid,
		Label:          clampRunes(pgtext.Text(label), maxVariantLabelRunes),
		Focus:          clampRunes(pgtext.Text(focus), maxVariantTextRunes),
		TargetRole:     clampRunes(pgtext.Text(targetRole), maxVariantTextRunes),
		Mode:           mode,
		Mapping:        []byte(mapping),
		JobTitle:       clampRunes(pgtext.Text(job.Title), maxVariantTextRunes),
		JobCompany:     clampRunes(pgtext.Text(job.Company), maxVariantTextRunes),
	}
	if job.ID != "" {
		// Optional job link — demo/guest local-* ids are omitted, not 500s.
		if jid, ok := database.ResourceUUID(job.ID); ok {
			params.JobID = jid
		}
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if limit > 0 {
		if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('linear_job.resume_variants:' || $1::text, 0))`, rid); err != nil {
			return nil, err
		}
		var n int
		if err := tx.QueryRow(ctx, `
select count(*)::int from linear_job.resume_variants
 where resume_id = $1 and owner_profile_id = $2`, rid, uid).Scan(&n); err != nil {
			return nil, err
		}
		if n >= limit {
			return nil, ErrVariantLimit
		}
	}
	// The insert runs in a savepoint so a job removed while the AI drafted
	// (a foreign-key failure) can be retried without the link.
	insert, err := tx.Begin(ctx)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.WithTx(insert).CreateResumeVariant(ctx, params)
	if params.JobID.Valid && database.IsForeignKeyViolation(err) {
		// Keep the paid-for variant with its title and company, just without
		// the link.
		if err := insert.Rollback(ctx); err != nil {
			return nil, err
		}
		params.JobID = pgtype.UUID{}
		row, err = r.db.Q.WithTx(tx).CreateResumeVariant(ctx, params)
	} else if err == nil {
		err = insert.Commit(ctx)
	}
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	v := variantFromCreate(row)
	return &v, nil
}

func (r *Repository) ListResumeVariants(ctx context.Context, resumeID, ownerID string) ([]ResumeVariant, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return []ResumeVariant{}, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListResumeVariants(ctx, postgres.ListResumeVariantsParams{
		ResumeID:       rid,
		OwnerProfileID: uid,
	})
	if err != nil {
		return nil, err
	}
	out := make([]ResumeVariant, len(rows))
	for i, row := range rows {
		out[i] = ResumeVariant{
			ID:             row.ID,
			ResumeID:       row.ResumeID,
			OwnerProfileID: row.OwnerProfileID,
			Label:          row.Label,
			Focus:          row.Focus,
			TargetRole:     row.TargetRole,
			Mode:           row.Mode,
			Mapping:        json.RawMessage(row.Mapping),
			JobID:          strPtrOrNil(database.PgUUIDString(row.JobID)),
			JobTitle:       row.JobTitle,
			JobCompany:     row.JobCompany,
			CreatedAt:      database.PgTimestamptzTime(row.CreatedAt),
		}
	}
	return out, nil
}

// ListResumeVariantsForResumes loads tailored variants for multiple owned,
// non-deleted résumés in a single query, preserving ListResumeVariants'
// newest-first ordering and 100-variant-per-résumé ceiling.
func (r *Repository) ListResumeVariantsForResumes(
	ctx context.Context,
	ownerID string,
	resumeIDs []string,
) (map[string][]ResumeVariant, error) {
	out := make(map[string][]ResumeVariant, len(resumeIDs))
	if len(resumeIDs) == 0 {
		return out, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	rids := make([]pgtype.UUID, 0, len(resumeIDs))
	seen := make(map[pgtype.UUID]struct{}, len(resumeIDs))
	for _, raw := range resumeIDs {
		rid, ok := database.ResourceUUID(raw)
		if !ok {
			continue
		}
		if _, dup := seen[rid]; dup {
			continue
		}
		seen[rid] = struct{}{}
		rids = append(rids, rid)
	}
	if len(rids) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  v.id::text,
  v.resume_id::text,
  v.owner_profile_id::text,
  v.label,
  v.focus,
  v.target_role,
  v.mode,
  v.mapping,
  v.job_id,
  v.job_title,
  v.job_company,
  v.created_at
from linear_job.resume_variants v
where v.owner_profile_id = $1
  and v.resume_id = any($2::uuid[])
  and exists (
    select 1 from linear_job.resumes r
    where r.id = v.resume_id and r.deleted_at is null
  )
order by v.created_at desc`, uid, rids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			v         ResumeVariant
			mapping   []byte
			jobID     pgtype.UUID
			createdAt pgtype.Timestamptz
		)
		if err := rows.Scan(
			&v.ID,
			&v.ResumeID,
			&v.OwnerProfileID,
			&v.Label,
			&v.Focus,
			&v.TargetRole,
			&v.Mode,
			&mapping,
			&jobID,
			&v.JobTitle,
			&v.JobCompany,
			&createdAt,
		); err != nil {
			return nil, err
		}
		if len(out[v.ResumeID]) >= 100 {
			continue
		}
		v.Mapping = json.RawMessage(mapping)
		v.JobID = strPtrOrNil(database.PgUUIDString(jobID))
		v.CreatedAt = database.PgTimestamptzTime(createdAt)
		out[v.ResumeID] = append(out[v.ResumeID], v)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// ResumeFileForOwner satisfies jobs.ResumeSource: returns the original
// uploaded résumé file for an owned résumé so the assisted-apply flow can
// attach it to the employer email. ok=false when the résumé is not owned by
// ownerID or has no uploaded source.
func (r *Repository) ResumeFileForOwner(ctx context.Context, resumeID, ownerID string) (filename, contentType string, data []byte, ok bool, err error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return "", "", nil, false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return "", "", nil, false, err
	}
	file, stored, storageErr := r.storedResumeSource(ctx, resumeID, ownerID)
	if storageErr == nil && len(stored) > 0 {
		return file.FileName, file.ContentType, stored, true, nil
	}
	row, err := r.db.Q.GetResumeFileForOwner(ctx, postgres.GetResumeFileForOwnerParams{ID: rid, OwnerProfileID: uid})
	if database.IsNoRows(err) {
		return "", "", nil, false, nil
	}
	if err != nil {
		return "", "", nil, false, err
	}
	if len(row.FileBytes) == 0 {
		if storageErr != nil {
			return "", "", nil, false, storageErr
		}
		if row.FileSizeBytes > 0 {
			return "", "", nil, false, ErrOriginalUnavailable
		}
		return "", "", nil, false, nil
	}
	return row.OriginalFilename, row.ContentType, row.FileBytes, true, nil
}

// ResumeFileForVariant satisfies jobs.ResumeSource: returns the underlying
// uploaded résumé file for a tailored variant (owner-scoped). A variant stores
// only a customized mapping, so the attachment is the variant's source résumé.
func (r *Repository) ResumeFileForVariant(ctx context.Context, variantID, ownerID string) (filename, contentType string, data []byte, ok bool, err error) {
	vid, ok := database.ResourceUUID(variantID)
	if !ok {
		return "", "", nil, false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return "", "", nil, false, err
	}
	row, err := r.db.Q.GetResumeFileForVariant(ctx, postgres.GetResumeFileForVariantParams{ID: vid, OwnerProfileID: uid})
	if database.IsNoRows(err) {
		return "", "", nil, false, nil
	}
	if err != nil {
		return "", "", nil, false, err
	}
	return r.ResumeFileForOwner(ctx, row, ownerID)
}

// GetResumeVariantExport returns a tailored variant with its own mapping and the
// parent resume's title, owner-scoped. nil means no such variant for ownerID.
func (r *Repository) GetResumeVariantExport(ctx context.Context, variantID, ownerID string) (*ResumeVariantExport, error) {
	vid, ok := database.ResourceUUID(variantID)
	if !ok {
		return nil, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.GetResumeVariantForExport(ctx, postgres.GetResumeVariantForExportParams{
		ID:             vid,
		OwnerProfileID: uid,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &ResumeVariantExport{
		ID:          row.ID,
		ResumeID:    row.ResumeID,
		Label:       row.Label,
		TargetRole:  row.TargetRole,
		Mode:        row.Mode,
		Mapping:     json.RawMessage(row.Mapping),
		ResumeTitle: row.ResumeTitle,
	}, nil
}

// ResumeMappingForVariant returns the owner-scoped tailored mapping for AI Apply drafts.
func (r *Repository) ResumeMappingForVariant(ctx context.Context, variantID, ownerID string) (json.RawMessage, bool, error) {
	v, err := r.GetResumeVariantExport(ctx, variantID, ownerID)
	if err != nil || v == nil {
		return nil, false, err
	}
	return v.Mapping, true, nil
}

func resumeDocumentContentType(format string) (string, bool) {
	switch format {
	case "pdf":
		return "application/pdf", true
	case "docx":
		return "application/vnd.openxmlformats-officedocument.wordprocessingml.document", true
	default:
		return "", false
	}
}

// ResumeDocumentMetaForOwner checks that an owned, non-deleted résumé exists
// and returns its export filename and content type without loading file bytes
// or rendering the document.
func (r *Repository) ResumeDocumentMetaForOwner(ctx context.Context, resumeID, ownerID, format string) (filename, contentType string, ok bool, err error) {
	contentType, validFormat := resumeDocumentContentType(format)
	if !validFormat {
		return "", "", false, nil
	}
	rid, okID := database.ResourceUUID(resumeID)
	if !okID {
		return "", "", false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return "", "", false, err
	}
	var title string
	err = r.db.Pool().QueryRow(ctx, `
select title
from linear_job.resumes
where id = $1::uuid and owner_profile_id = $2::uuid and deleted_at is null`, rid, uid).Scan(&title)
	if database.IsNoRows(err) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, err
	}
	return sanitizeExportFilename(title) + "." + format, contentType, true, nil
}

// ResumeDocumentMetaForVariant checks that an owned tailored variant exists
// and returns its export filename and content type without loading mapping JSON
// or rendering the document.
func (r *Repository) ResumeDocumentMetaForVariant(ctx context.Context, variantID, ownerID, format string) (filename, contentType string, ok bool, err error) {
	contentType, validFormat := resumeDocumentContentType(format)
	if !validFormat {
		return "", "", false, nil
	}
	vid, okID := database.ResourceUUID(variantID)
	if !okID {
		return "", "", false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return "", "", false, err
	}
	var v ResumeVariantExport
	err = r.db.Pool().QueryRow(ctx, `
select v.label, v.target_role, r.title
from linear_job.resume_variants v
join linear_job.resumes r on r.id = v.resume_id and r.deleted_at is null
where v.id = $1::uuid and v.owner_profile_id = $2::uuid`, vid, uid).Scan(&v.Label, &v.TargetRole, &v.ResumeTitle)
	if database.IsNoRows(err) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, err
	}
	return variantExportFilename(&v, format), contentType, true, nil
}

// ResumeDocumentForOwner renders the current saved mapping for application attachments.
func (r *Repository) ResumeDocumentForOwner(ctx context.Context, resumeID, ownerID, format string) (filename, contentType string, data []byte, ok bool, err error) {
	resume, err := r.GetResumeForOwner(ctx, resumeID, ownerID)
	if err != nil || resume == nil {
		return "", "", nil, false, err
	}
	data, contentType, err = renderResumeDocument(resume.Mapping, format)
	if err != nil {
		return "", "", nil, false, err
	}
	return sanitizeExportFilename(resume.Title) + "." + format, contentType, data, true, nil
}

// ResumeDocumentForVariant renders a tailored variant to a real document
// (format "docx" or "pdf") for attaching to an application email. Unlike
// ResumeFileForVariant, which returns the parent's original upload, this ships
// the variant's tailored content. Owner-scoped; ok=false means no such owned
// variant.
func (r *Repository) ResumeDocumentForVariant(ctx context.Context, variantID, ownerID, format string) (filename, contentType string, data []byte, ok bool, err error) {
	v, err := r.GetResumeVariantExport(ctx, variantID, ownerID)
	if err != nil || v == nil {
		return "", "", nil, false, err
	}
	data, contentType, err = renderVariantDocument(v, format)
	if err != nil {
		return "", "", nil, false, err
	}
	return variantExportFilename(v, format), contentType, data, true, nil
}

// ResumeVariantOwnedBy satisfies jobs.ResumeSource: reports whether the
// variant exists and belongs to ownerID, without leaking its contents.
func (r *Repository) ResumeVariantOwnedBy(ctx context.Context, variantID, ownerID string) (bool, error) {
	vid, ok := database.ResourceUUID(variantID)
	if !ok {
		return false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	return r.db.Q.ResumeVariantExistsForOwner(ctx, postgres.ResumeVariantExistsForOwnerParams{
		ID:             vid,
		OwnerProfileID: uid,
	})
}

func (r *Repository) DeleteResumeVariant(ctx context.Context, resumeID, variantID, ownerID string) (bool, error) {
	vid, ok := database.ResourceUUID(variantID)
	if !ok {
		return false, nil
	}
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
		delete from linear_job.resume_variants
		where id = $1::uuid and resume_id = $2::uuid and owner_profile_id = $3::uuid`,
		vid, rid, uid)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}
