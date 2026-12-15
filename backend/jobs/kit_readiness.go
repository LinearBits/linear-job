package jobs

import (
	"context"
	"strings"
)

// KitReadinessItem is one checklist row in the pre-flight readiness meter.
type KitReadinessItem struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Status string `json:"status"` // ready | missing | stale
}

// KitReadiness is the pre-flight breakdown a user sees before a credit is spent.
type KitReadiness struct {
	Items   []KitReadinessItem `json:"items"`
	Ready   int                `json:"ready"`
	Total   int                `json:"total"`
	Percent int                `json:"percent"`
}

func (r KitReadiness) Complete() bool {
	return r.Total > 0 && r.Ready == r.Total
}

func (r KitReadiness) MissingLabels() []string {
	missing := make([]string, 0, r.Total-r.Ready)
	for _, item := range r.Items {
		if item.Status != "ready" {
			missing = append(missing, item.Label)
		}
	}
	return missing
}

func (h *Handler) applicationKitReadiness(ctx context.Context, profileID string, app *Application) KitReadiness {
	vault, _ := h.repo.GetApplicantProfile(ctx, profileID)
	answers, _ := h.repo.ListAnswers(ctx, profileID)
	hasResume := app != nil &&
		((app.ResumeVariantID != nil && strings.TrimSpace(*app.ResumeVariantID) != "") ||
			(app.ResumeID != nil && strings.TrimSpace(*app.ResumeID) != ""))
	if !hasResume && h.resumes != nil {
		if _, ok, err := h.resumes.LatestResumeIDForOwner(ctx, profileID); err == nil {
			hasResume = ok
		}
	}
	return computeKitReadiness(app, vault, answers, hasResume)
}

// computeKitReadiness scores the pieces of an application kit: identity/contact
// from the vault, a résumé (or tailored variant), a cover letter, saved
// screening answers, and a work-authorization answer.
func computeKitReadiness(app *Application, vault *ApplicantProfile, answers []Answer, hasResume bool) KitReadiness {
	var items []KitReadinessItem
	add := func(key, label string, ready bool) {
		status := "missing"
		if ready {
			status = "ready"
		}
		items = append(items, KitReadinessItem{Key: key, Label: label, Status: status})
	}

	idReady := vault != nil &&
		strings.TrimSpace(vault.FullName) != "" &&
		strings.TrimSpace(vault.Email) != "" &&
		strings.TrimSpace(vault.Phone) != ""
	add("identity", "Contact & identity", idReady)

	resumeReady := hasResume ||
		(app != nil && app.ResumeVariantID != nil && *app.ResumeVariantID != "") ||
		(app != nil && app.ResumeID != nil && *app.ResumeID != "")
	add("resume", "Résumé", resumeReady)

	coverReady := app != nil && app.CoverLetterID != nil && *app.CoverLetterID != ""
	add("coverLetter", "Cover letter", coverReady)

	hasDefaultAnswer := false
	for _, a := range answers {
		if a.IsDefault {
			hasDefaultAnswer = true
			break
		}
	}
	add("answers", "Screening answers", hasDefaultAnswer)

	waReady := vault != nil && vault.WorkAuthorized != nil
	add("workAuth", "Work authorization", waReady)

	ready := 0
	for _, it := range items {
		if it.Status == "ready" {
			ready++
		}
	}
	percent := 0
	if len(items) > 0 {
		percent = ready * 100 / len(items)
	}
	return KitReadiness{Items: items, Ready: ready, Total: len(items), Percent: percent}
}
