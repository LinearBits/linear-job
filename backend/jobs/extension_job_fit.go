package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

type extensionWarmContact struct {
	ID           string `json:"id"`
	FullName     string `json:"fullName"`
	Role         string `json:"role,omitempty"`
	Relationship string `json:"relationship"`
}

type extensionCompanyContactsStore interface {
	ListWarmContactsAtCompany(ctx context.Context, profileID, companyName string, limit int) ([]extensionWarmContact, int, error)
}

// handleExtensionJobFit serves POST /api/extension/v1/job-fit (#9 part 2).
// Computes instant fit score, missing skills, sponsorship/ghost flags,
// warm referrals at the employer, and re-apply cooldown conflicts for the overlay.
func (h *Handler) handleExtensionJobFit(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	var body struct {
		URL           string `json:"url"`
		ApplyURL      string `json:"applyUrl"`
		ATS           string `json:"ats"`
		ExternalJobID string `json:"externalJobId"`
		Title         string `json:"title"`
		Company       string `json:"company"`
		Location      string `json:"location"`
		Description   string `json:"description"`
		ResumeID      string `json:"resumeId"`
		VariantID     string `json:"variantId"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	title := clampLen(strings.TrimSpace(body.Title), maxTitleLen)
	company := clampLen(strings.TrimSpace(body.Company), maxTitleLen)
	pageURL := strings.TrimSpace(body.URL)
	applyURL := extensionApplyURL(body.ApplyURL)
	jd := strings.TrimSpace(body.Description)

	if pageURL == "" && (title == "" || company == "") && jd == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "url, description, or title and company required")
		return
	}

	resp := map[string]any{
		"catalogMatched":    false,
		"catalogConfidence": "",
		"title":             title,
		"company":           company,
		"matched":           false,
		"matchedSkills":     []string{},
		"missingSkills":     []string{},
		"warmContactsCount": 0,
		"warmContacts":      []extensionWarmContact{},
	}

	if h.resumes != nil && (jd != "" || title != "") {
		resolvedID, mapping, found, _ := h.resolveExtensionResumeMapping(r.Context(), profileID, strings.TrimSpace(body.ResumeID), strings.TrimSpace(body.VariantID))
		if found && resumeHasEvidence(mapping) {
			eval := h.scoreFitOne(r.Context(), resolvedID, mapping, JobMatchData{
				Title:       title,
				CompanyName: company,
				Description: jd,
			})
			resp["matched"] = true
			resp["resumeId"] = resolvedID
			resp["score"] = eval.Score
			resp["scorerVersion"] = eval.ScorerVersion
			resp["lexiconScore"] = eval.LexiconScore
			resp["vectorScore"] = eval.VectorScore
			resp["skillScore"] = eval.SkillScore
			resp["roleScore"] = eval.RoleScore
			resp["verdict"] = eval.Verdict
			resp["confidence"] = eval.Confidence
			if eval.MatchedSkills != nil {
				resp["matchedSkills"] = eval.MatchedSkills
			}
			if eval.MissingSkills != nil {
				resp["missingSkills"] = eval.MissingSkills
			}
			if rec := h.recommendResumesForJob(r.Context(), profileID, JobMatchData{
				Title:       title,
				CompanyName: company,
				Description: jd,
			}); rec.RecommendedResumeID != "" {
				resp["recommendedResumeId"] = rec.RecommendedResumeID
				for _, candidate := range rec.Recommendations {
					if candidate.ResumeID == resolvedID {
						resp["resumeTitle"] = candidate.Title
						break
					}
				}
				if len(rec.Recommendations) > 0 {
					resp["recommendedResumeTitle"] = rec.Recommendations[0].Title
					resp["recommendedResumeScore"] = rec.Recommendations[0].Score
				}
			}
		}
	}

	if company != "" {
		if cStore := h.storesView().extensionCompanyContactsStore; cStore != nil {
			if contacts, total, cerr := cStore.ListWarmContactsAtCompany(r.Context(), profileID, company, 3); cerr == nil {
				resp["warmContactsCount"] = total
				if contacts != nil {
					resp["warmContacts"] = contacts
				}
			}
		}
	}

	cooldownDays := defaultReapplyCooldownDays
	if aiStore := h.storesView().aiApplyStore; aiStore != nil {
		if settings, err := aiStore.GetAIApplySettings(r.Context(), profileID); err == nil {
			cooldownDays = settings.ReapplyCooldownDays
		}
	}
	if cooldownDays > 0 {
		if histStore := h.storesView().reapplyHistoryStore; histStore != nil {
			now := time.Now().UTC()
			if priors, perr := histStore.ListRecentSubmittedApplications(r.Context(), profileID, now.Add(-time.Duration(cooldownDays)*24*time.Hour)); perr == nil {
				canon := firstNonBlank(applyURL, pageURL)
				if conflict := detectReapplyConflict(reapplyTarget{
					TargetID:     "extension-page",
					CanonicalURL: canon,
					Company:      company,
					Title:        title,
				}, priors, cooldownDays, now); conflict != nil {
					resp["reapplyConflict"] = conflict
				}
			}
		}
	}

	httputil.WriteJSON(w, http.StatusOK, resp)
}
