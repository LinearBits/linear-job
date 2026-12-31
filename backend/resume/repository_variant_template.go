package resume

import (
	"context"
	"encoding/json"

	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func buildVariantParams(
	rid, uid pgtype.UUID,
	label, focus, targetRole, mode string,
	mapping json.RawMessage,
	job VariantJob,
	baseMapping json.RawMessage,
	baseVersion *int,
	baseContentHash string,
	meta VariantMeta,
) postgres.CreateResumeVariantParams {
	if baseContentHash == "" && len(baseMapping) > 0 {
		_, _, baseContentHash, _ = extractResumeStructure(baseMapping)
	}
	patch := meta.Patch
	if !meta.KeepFullLegacy && len(patch) == 0 && len(baseMapping) > 0 {
		patch = computeVariantPatch(baseMapping, mapping)
	}
	var baseVerParam pgtype.Int4
	if baseVersion != nil {
		baseVerParam = pgtype.Int4{Int32: database.Int32Clamp(*baseVersion), Valid: true}
	}
	var presParam []byte
	if len(meta.Presentation) > 0 && string(meta.Presentation) != "null" {
		presParam = []byte(meta.Presentation)
	}
	var patchParam []byte
	if len(patch) > 0 && string(patch) != "null" {
		patchParam = []byte(patch)
	}
	params := postgres.CreateResumeVariantParams{
		ResumeID:             rid,
		OwnerProfileID:       uid,
		Label:                clampRunes(pgtext.Text(label), maxVariantLabelRunes),
		Focus:                clampRunes(pgtext.Text(focus), maxVariantTextRunes),
		TargetRole:           clampRunes(pgtext.Text(targetRole), maxVariantTextRunes),
		Mode:                 mode,
		Mapping:              []byte(mapping),
		JobTitle:             clampRunes(pgtext.Text(job.Title), maxVariantTextRunes),
		JobCompany:           clampRunes(pgtext.Text(job.Company), maxVariantTextRunes),
		BaseMappingVersion:   baseVerParam,
		BaseContentHash:      baseContentHash,
		Patch:                patchParam,
		TemplateID:           clampRunes(pgtext.Text(meta.TemplateID), 64),
		Presentation:         presParam,
		SourceCacheKey:       meta.SourceCacheKey,
		Provider:             clampRunes(pgtext.Text(meta.Provider), 64),
		Model:                clampRunes(pgtext.Text(meta.Model), 200),
		IsMaterializedLegacy: meta.KeepFullLegacy,
	}
	if job.ID != "" {
		if jid, ok := database.ResourceUUID(job.ID); ok {
			params.JobID = jid
		}
	}
	return params
}

// UpdateResumeVariantTemplate sets or clears a variant's template/presentation
// override at 0 tokens. Passing templateID="" and presentation=nil resets the
// variant to inherit the parent base résumé's look.
func (r *Repository) UpdateResumeVariantTemplate(
	ctx context.Context,
	resumeID, variantID, ownerID, templateID string,
	presentation json.RawMessage,
) (*ResumeVariant, bool, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return nil, false, nil
	}
	vid, ok := database.ResourceUUID(variantID)
	if !ok {
		return nil, false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, false, err
	}
	var presParam []byte
	if len(presentation) > 0 && string(presentation) != "null" {
		presParam = []byte(presentation)
	}
	row, err := r.db.Q.UpdateResumeVariantTemplate(ctx, postgres.UpdateResumeVariantTemplateParams{
		TemplateID:     clampRunes(pgtext.Text(templateID), 64),
		Presentation:   presParam,
		ID:             vid,
		ResumeID:       rid,
		OwnerProfileID: uid,
	})
	if database.IsNoRows(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	var baseMapping []byte
	var baseContentHash string
	if err := r.db.Pool().QueryRow(ctx, `
		select mapping, content_hash from jobs.resumes
		where id = $1::uuid and owner_profile_id = $2::uuid and deleted_at is null
	`, rid, uid).Scan(&baseMapping, &baseContentHash); err != nil {
		if database.IsNoRows(err) {
			return nil, false, nil
		}
		return nil, false, err
	}

	var baseVer *int
	if row.BaseMappingVersion.Valid {
		v := int(row.BaseMappingVersion.Int32)
		baseVer = &v
	}
	var patch json.RawMessage
	if len(row.Patch) > 0 && string(row.Patch) != "null" {
		patch = json.RawMessage(row.Patch)
	}
	var pres json.RawMessage
	if len(row.Presentation) > 0 && string(row.Presentation) != "null" {
		pres = json.RawMessage(row.Presentation)
	}
	resolved := resolveVariantMapping(
		json.RawMessage(baseMapping),
		json.RawMessage(row.Mapping),
		patch,
		row.TemplateID,
		pres,
		row.IsMaterializedLegacy,
	)
	out := ResumeVariant{
		ID:                   row.ID,
		ResumeID:             row.ResumeID,
		OwnerProfileID:       row.OwnerProfileID,
		Label:                row.Label,
		Focus:                row.Focus,
		TargetRole:           row.TargetRole,
		Mode:                 row.Mode,
		Mapping:              resolved,
		JobID:                strPtrOrNil(database.PgUUIDString(row.JobID)),
		JobTitle:             row.JobTitle,
		JobCompany:           row.JobCompany,
		BaseMappingVersion:   baseVer,
		BaseContentHash:      row.BaseContentHash,
		Patch:                patch,
		TemplateID:           row.TemplateID,
		Presentation:         pres,
		SourceCacheKey:       row.SourceCacheKey,
		Provider:             row.Provider,
		Model:                row.Model,
		IsMaterializedLegacy: row.IsMaterializedLegacy,
		InheritsTemplate:     row.TemplateID == "" && len(pres) == 0,
		BaseChanged:          row.BaseContentHash != "" && baseContentHash != "" && row.BaseContentHash != baseContentHash,
		CreatedAt:            database.PgTimestamptzTime(row.CreatedAt),
	}
	return &out, true, nil
}

// ListResumeVariantsForResumes loads tailored variants for multiple owned,
// non-deleted résumés in a single query, preserving ListResumeVariants'
// newest-first ordering, delta patch resolution, template inheritance, and
// 100-variant-per-résumé ceiling.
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
  v.base_mapping_version,
  v.base_content_hash,
  v.patch,
  v.template_id,
  v.presentation,
  v.source_cache_key,
  v.provider,
  v.model,
  v.is_materialized_legacy,
  r.mapping,
  r.content_hash,
  v.created_at
from jobs.resume_variants v
join jobs.resumes r on r.id = v.resume_id
where v.owner_profile_id = $1
  and v.resume_id = any($2::uuid[])
  and r.deleted_at is null
order by v.created_at desc`, uid, rids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			v                      ResumeVariant
			mapping                []byte
			patchBytes             []byte
			presBytes              []byte
			baseMapping            []byte
			currentBaseContentHash string
			baseVer                pgtype.Int4
			jobID                  pgtype.UUID
			createdAt              pgtype.Timestamptz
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
			&baseVer,
			&v.BaseContentHash,
			&patchBytes,
			&v.TemplateID,
			&presBytes,
			&v.SourceCacheKey,
			&v.Provider,
			&v.Model,
			&v.IsMaterializedLegacy,
			&baseMapping,
			&currentBaseContentHash,
			&createdAt,
		); err != nil {
			return nil, err
		}
		if len(out[v.ResumeID]) >= 100 {
			continue
		}
		var baseVerPtr *int
		if baseVer.Valid {
			bv := int(baseVer.Int32)
			baseVerPtr = &bv
		}
		var patch json.RawMessage
		if len(patchBytes) > 0 && string(patchBytes) != "null" {
			patch = json.RawMessage(patchBytes)
		}
		var pres json.RawMessage
		if len(presBytes) > 0 && string(presBytes) != "null" {
			pres = json.RawMessage(presBytes)
		}
		v.Mapping = resolveVariantMapping(
			json.RawMessage(baseMapping),
			json.RawMessage(mapping),
			patch,
			v.TemplateID,
			pres,
			v.IsMaterializedLegacy,
		)
		v.JobID = strPtrOrNil(database.PgUUIDString(jobID))
		v.BaseMappingVersion = baseVerPtr
		v.Patch = patch
		v.Presentation = pres
		v.InheritsTemplate = v.TemplateID == "" && len(pres) == 0
		v.BaseChanged = v.BaseContentHash != "" && currentBaseContentHash != "" && v.BaseContentHash != currentBaseContentHash
		v.CreatedAt = database.PgTimestamptzTime(createdAt)
		out[v.ResumeID] = append(out[v.ResumeID], v)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}
