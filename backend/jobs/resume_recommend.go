package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// ResumeRecommendation ranks one of the candidate's résumé versions against a
// target job so both the web app and Chrome extension can auto-select the best
// version for each Senior SWE job track.
type ResumeRecommendation struct {
	ResumeID      string   `json:"resumeId"`
	Title         string   `json:"title"`
	RoleID        string   `json:"roleId,omitempty"`
	RoleName      string   `json:"roleName,omitempty"`
	Score         int      `json:"score"`
	Verdict       string   `json:"verdict"`
	MatchedSkills []string `json:"matchedSkills"`
	MissingSkills []string `json:"missingSkills"`
	IsActive      bool     `json:"isActive"`
	RoleMatched   bool     `json:"roleMatched"`
}

// ResumeRecommendResult is the ranked list plus top choice.
type ResumeRecommendResult struct {
	RecommendedResumeID string                 `json:"recommendedResumeId,omitempty"`
	RecommendedRoleName string                 `json:"recommendedRoleName,omitempty"`
	Recommendations     []ResumeRecommendation `json:"recommendations"`
}

type catalogResumeEntry struct {
	ID               string `json:"id"`
	Title            string `json:"title"`
	OriginalFilename string `json:"originalFilename"`
}

func roleTitleAffinity(jobTitle string, roleTitles []string) bool {
	jt := strings.ToLower(strings.TrimSpace(jobTitle))
	if jt == "" || len(roleTitles) == 0 {
		return false
	}
	for _, rt := range roleTitles {
		clean := strings.ToLower(strings.TrimSpace(rt))
		if len(clean) < 3 {
			continue
		}
		if strings.Contains(jt, clean) || strings.Contains(clean, jt) {
			return true
		}
		// Token overlap: if every significant token in the target role title appears in the job title.
		tokens := strings.FieldsFunc(clean, func(r rune) bool {
			return !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '+' || r == '#')
		})
		sig := 0
		hits := 0
		for _, tok := range tokens {
			if len(tok) < 3 || tok == "senior" || tok == "staff" || tok == "lead" || tok == "principal" || tok == "engineer" || tok == "developer" {
				continue
			}
			sig++
			if strings.Contains(jt, tok) {
				hits++
			}
		}
		if sig > 0 && hits == sig {
			return true
		}
	}
	return false
}

func (h *Handler) recommendResumesForJob(ctx context.Context, profileID string, job JobMatchData) ResumeRecommendResult {
	out := ResumeRecommendResult{Recommendations: []ResumeRecommendation{}}
	if h.resumes == nil {
		return out
	}
	catSrc, ok := h.resumes.(extensionResumeCatalogSource)
	if !ok {
		// Fall back to active/latest résumé when the store does not expose catalog listing.
		if activeID, _, found, err := h.preferredExtensionResumeSelection(ctx, profileID); err == nil && found && activeID != "" {
			if mapping, ok2, merr := h.resumes.ResumeMappingForOwner(ctx, activeID, profileID); merr == nil && ok2 && len(mapping) > 0 {
				res := evaluateJobMatch(mapping, job)
				out.RecommendedResumeID = activeID
				out.Recommendations = append(out.Recommendations, ResumeRecommendation{
					ResumeID:      activeID,
					Title:         "Active résumé",
					Score:         res.Score,
					Verdict:       res.Verdict,
					MatchedSkills: nonNilSlice(res.MatchedSkills),
					MissingSkills: nonNilSlice(res.MissingSkills),
					IsActive:      true,
				})
			}
		}
		return out
	}
	raw, err := catSrc.ExtensionResumeCatalog(ctx, profileID)
	if err != nil || len(raw) == 0 {
		return out
	}
	var entries []catalogResumeEntry
	if err := json.Unmarshal(raw, &entries); err != nil || len(entries) == 0 {
		return out
	}
	activeID, _, _, _ := h.preferredExtensionResumeSelection(ctx, profileID)

	// Map resumeId -> search role metadata (first non-paused role bound to that resume).
	roleByResume := map[string]SearchRole{}
	if rStore, rok := h.roles(); rok {
		if roles, rerr := rStore.ListSearchRoles(ctx, profileID); rerr == nil {
			for _, role := range roles {
				if role.Paused || strings.TrimSpace(role.ResumeID) == "" {
					continue
				}
				if existing, exists := roleByResume[role.ResumeID]; !exists || (!roleTitleAffinity(job.Title, existing.Targeting.Titles) && roleTitleAffinity(job.Title, role.Targeting.Titles)) {
					roleByResume[role.ResumeID] = role
				}
			}
		}
	}

	recs := make([]ResumeRecommendation, 0, len(entries))
	for _, entry := range entries {
		if strings.TrimSpace(entry.ID) == "" {
			continue
		}
		mapping, found, merr := h.resumes.ResumeMappingForOwner(ctx, entry.ID, profileID)
		if merr != nil || !found {
			continue
		}
		title := firstNonBlank(strings.TrimSpace(entry.Title), strings.TrimSpace(entry.OriginalFilename), "Untitled résumé")
		score := 0
		verdict := ""
		var matched, missing []string
		if len(mapping) > 0 && (strings.TrimSpace(job.Description) != "" || strings.TrimSpace(job.Title) != "") {
			res := evaluateJobMatch(mapping, job)
			score = res.Score
			verdict = res.Verdict
			matched = res.MatchedSkills
			missing = res.MissingSkills
		}
		roleMatched := false
		roleID := ""
		roleName := ""
		if role, hasRole := roleByResume[entry.ID]; hasRole {
			roleID = role.ID
			roleName = role.Name
			if roleTitleAffinity(job.Title, role.Targeting.Titles) || roleTitleAffinity(job.Title, []string{role.Name}) {
				roleMatched = true
				score = min(100, score+6)
			}
		}
		if verdict == "" {
			switch {
			case score >= 80:
				verdict = "Excellent fit"
			case score >= 65:
				verdict = "Strong fit"
			case score >= 45:
				verdict = "Moderate fit"
			default:
				verdict = "Stretch fit"
			}
		}
		recs = append(recs, ResumeRecommendation{
			ResumeID:      entry.ID,
			Title:         title,
			RoleID:        roleID,
			RoleName:      roleName,
			Score:         score,
			Verdict:       verdict,
			MatchedSkills: nonNilSlice(matched),
			MissingSkills: nonNilSlice(missing),
			IsActive:      entry.ID == activeID,
			RoleMatched:   roleMatched,
		})
	}
	sort.SliceStable(recs, func(i, j int) bool {
		if recs[i].Score != recs[j].Score {
			return recs[i].Score > recs[j].Score
		}
		if recs[i].RoleMatched != recs[j].RoleMatched {
			return recs[i].RoleMatched
		}
		if recs[i].IsActive != recs[j].IsActive {
			return recs[i].IsActive
		}
		return recs[i].Title < recs[j].Title
	})
	out.Recommendations = recs
	if len(recs) > 0 {
		out.RecommendedResumeID = recs[0].ResumeID
		out.RecommendedRoleName = recs[0].RoleName
	}
	return out
}

func (h *Handler) decodeRecommendJob(ctx context.Context, profileID string, r *http.Request) (JobMatchData, bool) {
	var body struct {
		JobID       string   `json:"jobId"`
		Title       string   `json:"title"`
		Company     string   `json:"company"`
		Description string   `json:"description"`
		Skills      []string `json:"skills"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 128<<10)).Decode(&body); err != nil {
		return JobMatchData{}, false
	}
	desc := clampLen(strings.TrimSpace(body.Description), aiApplyDescriptionLimit)
	if len(body.Skills) > 0 {
		skillLine := "Skills: " + strings.Join(body.Skills, ", ")
		if desc == "" {
			desc = skillLine
		} else if len(desc)+len(skillLine)+2 <= aiApplyDescriptionLimit {
			desc = desc + "\n" + skillLine
		}
	}
	job := JobMatchData{
		ID:          strings.TrimSpace(body.JobID),
		Title:       clampLen(strings.TrimSpace(body.Title), maxTitleLen),
		CompanyName: clampLen(strings.TrimSpace(body.Company), maxTitleLen),
		Description: desc,
	}
	if job.ID != "" {
		// Another member's private extension clip reads as no job at all:
		// ListJobsForMatch does not filter by owner.
		if visible, err := h.jobVisibleTo(ctx, job.ID, profileID); err != nil || !visible {
			job.ID = ""
		}
	}
	if job.ID != "" {
		if _, err := database.ParseUUID(job.ID); err == nil {
			if rows, err := h.listJobsForMatch(ctx, []string{job.ID}, profileID); err == nil && len(rows) > 0 {
				loaded := rows[0]
				if job.Title == "" {
					job.Title = loaded.Title
				}
				if job.CompanyName == "" {
					job.CompanyName = loaded.CompanyName
				}
				if job.Description == "" {
					job.Description = loaded.Description
				}
			} else if full, err := h.repo.GetJob(ctx, job.ID); err == nil && full != nil && (full.OwnerProfileID == "" || full.OwnerProfileID == profileID) {
				if job.Title == "" {
					job.Title = full.Title
				}
				if job.CompanyName == "" {
					job.CompanyName = full.CompanyName
				}
				if job.Description == "" {
					job.Description = full.Description
				}
			}
		}
	}
	return job, true
}

func (h *Handler) handleRecommendResumes(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	job, ok := h.decodeRecommendJob(r.Context(), p.ID, r)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	result := h.recommendResumesForJob(r.Context(), p.ID, job)
	httputil.WriteJSON(w, http.StatusOK, result)
}

func (h *Handler) handleExtensionRecommendResumes(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	job, ok := h.decodeRecommendJob(r.Context(), profileID, r)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	result := h.recommendResumesForJob(r.Context(), profileID, job)
	httputil.WriteJSON(w, http.StatusOK, result)
}
