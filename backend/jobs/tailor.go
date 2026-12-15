package jobs

import (
	"context"
	"encoding/json"
	"strings"
)

// tailorVariantMode is the resume_variants.mode a reorder tailoring is saved as.
const tailorVariantMode = "rules"

// resumeVariantStore is the subset of the résumé repository AI Apply's
// auto-tailoring needs. It is type-asserted on h.resumes (satisfied by *resume.Repository) so
// the ResumeSource interface — which has test fakes — is left untouched.
type resumeVariantStore interface {
	CreateResumeVariantForJob(ctx context.Context, resumeID, ownerID, label, focus, targetRole, mode string, mapping json.RawMessage, jobID, jobTitle, jobCompany string) (string, error)
}

// resolveJobDescriptor reads the job title/company/department/description from the
// job row, falling back to the extension-captured fields on the application.
func (h *Handler) resolveJobDescriptor(ctx context.Context, jobID, applicationID, profileID string) (title, company, department, description string) {
	if job, err := h.repo.GetJob(ctx, jobID); err == nil && job != nil && (job.OwnerProfileID == "" || job.OwnerProfileID == profileID) {
		title, company, department, description = job.Title, job.CompanyName, job.Department, job.Description
	}
	if strings.TrimSpace(description) == "" && strings.TrimSpace(applicationID) != "" {
		if app, err := h.repo.GetApplication(ctx, applicationID, profileID); err == nil && app != nil {
			if description == "" {
				description = app.CapturedDescription
			}
			if title == "" {
				title = app.JobTitle
			}
			if company == "" {
				company = app.JobCompany
			}
		}
	}
	return title, company, department, description
}

func buildTailorFocus(title string, matched, missing []string) string {
	parts := make([]string, 0, len(matched)+len(missing)+1)
	if strings.TrimSpace(title) != "" {
		parts = append(parts, title)
	}
	// Missing skills first so the reorder surfaces the evidence the JD wants most.
	parts = append(parts, missing...)
	parts = append(parts, matched...)
	return strings.Join(parts, ", ")
}
