package resume

import (
	"context"
	"encoding/json"
	"time"
)

type extensionResumeVariantItem struct {
	ID         string    `json:"id"`
	ResumeID   string    `json:"resumeId"`
	Label      string    `json:"label"`
	Focus      string    `json:"focus,omitempty"`
	TargetRole string    `json:"targetRole,omitempty"`
	JobID      *string   `json:"jobId,omitempty"`
	JobTitle   string    `json:"jobTitle,omitempty"`
	JobCompany string    `json:"jobCompany,omitempty"`
	CreatedAt  time.Time `json:"createdAt"`
}

type extensionResumeItem struct {
	ID               string                       `json:"id"`
	Title            string                       `json:"title"`
	OriginalFilename string                       `json:"originalFilename"`
	FileSizeBytes    int                          `json:"fileSizeBytes"`
	ParseStatus      string                       `json:"parseStatus"`
	UpdatedAt        time.Time                    `json:"updatedAt"`
	Variants         []extensionResumeVariantItem `json:"variants"`
}

// ExtensionResumeCatalog returns an owner-scoped JSON array of uploaded résumés
// and their tailored variants without exposing internal domain structs across
// package boundaries.
func (r *Repository) ExtensionResumeCatalog(ctx context.Context, ownerID string) (json.RawMessage, error) {
	summaries, err := r.ListResumes(ctx, ownerID)
	if err != nil {
		return nil, err
	}
	resumeIDs := make([]string, 0, len(summaries))
	for _, s := range summaries {
		resumeIDs = append(resumeIDs, s.ID)
	}
	variantsByResume, err := r.ListResumeVariantsForResumes(ctx, ownerID, resumeIDs)
	if err != nil {
		return nil, err
	}
	items := make([]extensionResumeItem, 0, len(summaries))
	for _, s := range summaries {
		variants := variantsByResume[s.ID]
		vItems := make([]extensionResumeVariantItem, 0, len(variants))
		for _, v := range variants {
			vItems = append(vItems, extensionResumeVariantItem{
				ID:         v.ID,
				ResumeID:   v.ResumeID,
				Label:      v.Label,
				Focus:      v.Focus,
				TargetRole: v.TargetRole,
				JobID:      v.JobID,
				JobTitle:   v.JobTitle,
				JobCompany: v.JobCompany,
				CreatedAt:  v.CreatedAt,
			})
		}
		items = append(items, extensionResumeItem{
			ID:               s.ID,
			Title:            s.Title,
			OriginalFilename: s.OriginalFilename,
			FileSizeBytes:    s.FileSizeBytes,
			ParseStatus:      s.ParseStatus,
			UpdatedAt:        s.UpdatedAt,
			Variants:         vItems,
		})
	}
	raw, err := json.Marshal(items)
	if err != nil {
		return nil, err
	}
	return raw, nil
}

// ResumeVariantMappingForOwner resolves a tailored variant's own structured
// mapping JSON for extension ATS scoring and cover-letter drafting.
func (r *Repository) ResumeVariantMappingForOwner(ctx context.Context, variantID, ownerID string) (json.RawMessage, bool, error) {
	exp, err := r.GetResumeVariantExport(ctx, variantID, ownerID)
	if err != nil {
		return nil, false, err
	}
	if exp == nil || len(exp.Mapping) == 0 {
		return nil, false, nil
	}
	return exp.Mapping, true, nil
}

// ResumeVariantParentID returns the parent resume_id of an owner-scoped
// tailored variant so extension callers can verify resume↔variant pairing.
func (r *Repository) ResumeVariantParentID(ctx context.Context, variantID, ownerID string) (string, bool, error) {
	exp, err := r.GetResumeVariantExport(ctx, variantID, ownerID)
	if err != nil {
		return "", false, err
	}
	if exp == nil {
		return "", false, nil
	}
	return exp.ResumeID, true, nil
}
