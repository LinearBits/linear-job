package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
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

func (r *Repository) ListWarmContactsAtCompany(ctx context.Context, profileID, companyName string, limit int) ([]extensionWarmContact, int, error) {
	empKey := normalizeEmployerKey(companyName)
	if empKey == "" {
		return nil, 0, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, 0, err
	}
	if limit <= 0 || limit > 10 {
		limit = 3
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, full_name, role, relationship, company_name
from linear_job.jobtrace_contacts
where profile_id = $1
order by updated_at desc
limit 250`, pid)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	matched := make([]extensionWarmContact, 0, limit)
	total := 0
	for rows.Next() {
		var c extensionWarmContact
		var cCompany string
		if err := rows.Scan(&c.ID, &c.FullName, &c.Role, &c.Relationship, &cCompany); err != nil {
			return nil, 0, err
		}
		if normalizeEmployerKey(cCompany) != empKey {
			continue
		}
		total++
		if len(matched) < limit {
			matched = append(matched, c)
		}
	}
	return matched, total, rows.Err()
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
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	title := clampLen(strings.TrimSpace(body.Title), maxTitleLen)
	company := clampLen(strings.TrimSpace(body.Company), maxTitleLen)
	location := clampLen(strings.TrimSpace(body.Location), maxShortFieldLen)
	pageURL := strings.TrimSpace(body.URL)
	applyURL := extensionApplyURL(body.ApplyURL)
	jd := strings.TrimSpace(body.Description)

	if pageURL == "" && (title == "" || company == "") && jd == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "url, description, or title and company required")
		return
	}

	var catalogMatch *CatalogMatchJob
	var jobDetail *JobDetail
	var catalogConfidence string

	if matchStore, ok := h.repo.(catalogMatchStore); ok && matchStore != nil && (pageURL != "" || (title != "" && company != "")) {
		in := CatalogMatchInput{
			Title:    title,
			Company:  company,
			Location: location,
		}
		var pageCanonical string
		if pageURL != "" {
			if canonical, err := canonicalizeExtensionURL(pageURL); err == nil {
				pageCanonical = canonical
				in.PageURLs = catalogApplyURLForms(pageURL, canonical)
			}
		}
		if applyURL != "" {
			in.ApplyURLs = catalogApplyURLForms(strings.TrimSpace(body.ApplyURL), applyURL)
		}
		if provider := normalizeExtensionATS(body.ATS); catalogATSProvider(provider) && strings.TrimSpace(body.ExternalJobID) != "" {
			in.ATSProvider = provider
			in.ExternalJobID = strings.TrimSpace(body.ExternalJobID)
			in.BoardToken = catalogBoardToken(pageCanonical, applyURL, provider)
		}
		mCtx, cancel := context.WithTimeout(r.Context(), catalogMatchTimeout)
		mRes, merr := matchStore.MatchCatalogJob(mCtx, profileID, in)
		cancel()
		if merr == nil && mRes.Matched && mRes.Job != nil {
			catalogMatch = mRes.Job
			catalogConfidence = mRes.Confidence
			if title == "" {
				title = mRes.Job.Title
			}
			if company == "" {
				company = mRes.Job.Company
			}
			if detail, derr := h.repo.GetJob(r.Context(), mRes.Job.ID); derr == nil && detail != nil {
				jobDetail = detail
				if jd == "" {
					jd = detail.Description
				}
			}
		} else if merr != nil {
			slog.Warn("jobs: extension job-fit catalog lookup failed", "error", merr)
		}
	}

	resp := map[string]any{
		"catalogMatched":    catalogMatch != nil,
		"catalogConfidence": catalogConfidence,
		"title":             title,
		"company":           company,
		"matched":           false,
		"matchedSkills":     []string{},
		"missingSkills":     []string{},
		"warmContactsCount": 0,
		"warmContacts":      []extensionWarmContact{},
	}
	if catalogMatch != nil {
		resp["catalogJob"] = catalogMatch
	}
	if jobDetail != nil {
		resp["ghostScore"] = jobDetail.GhostScore
		resp["sponsorship"] = jobDetail.Sponsorship
		resp["salaryMin"] = jobDetail.SalaryMin
		resp["salaryMax"] = jobDetail.SalaryMax
		resp["salaryCurrency"] = jobDetail.SalaryCurrency
		resp["remote"] = jobDetail.Remote
	}

	if h.resumes != nil && (jd != "" || title != "") {
		resolvedID, mapping, found, _ := h.resolveExtensionResumeMapping(r.Context(), profileID, strings.TrimSpace(body.ResumeID), strings.TrimSpace(body.VariantID))
		if found && len(mapping) > 0 {
			jobID := ""
			if catalogMatch != nil {
				jobID = catalogMatch.ID
			}
			eval := h.scoreFitOne(r.Context(), resolvedID, mapping, JobMatchData{
				ID:          jobID,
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
				ID:          jobID,
				Title:       title,
				CompanyName: company,
				Description: jd,
			}); rec.RecommendedResumeID != "" {
				resp["recommendedResumeId"] = rec.RecommendedResumeID
				if len(rec.Recommendations) > 0 {
					resp["recommendedResumeTitle"] = rec.Recommendations[0].Title
					resp["recommendedResumeScore"] = rec.Recommendations[0].Score
				}
			}
		}
	}

	if company != "" {
		if cStore, ok := h.repo.(extensionCompanyContactsStore); ok {
			if contacts, total, cerr := cStore.ListWarmContactsAtCompany(r.Context(), profileID, company, 3); cerr == nil {
				resp["warmContactsCount"] = total
				if contacts != nil {
					resp["warmContacts"] = contacts
				}
			}
		}
	}

	cooldownDays := defaultReapplyCooldownDays
	if aiStore, ok := h.repo.(aiApplyStore); ok {
		if settings, err := aiStore.GetAIApplySettings(r.Context(), profileID); err == nil {
			cooldownDays = settings.ReapplyCooldownDays
		}
	}
	if cooldownDays > 0 {
		if histStore, ok := h.repo.(reapplyHistoryStore); ok {
			now := time.Now().UTC()
			if priors, perr := histStore.ListRecentSubmittedApplications(r.Context(), profileID, now.Add(-time.Duration(cooldownDays)*24*time.Hour)); perr == nil {
				jobID := ""
				canon := firstNonBlank(applyURL, pageURL)
				if catalogMatch != nil {
					jobID = catalogMatch.ID
				}
				if conflict := detectReapplyConflict(reapplyTarget{
					TargetID:     firstNonBlank(jobID, "extension-page"),
					JobID:        jobID,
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
