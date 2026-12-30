package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"sort"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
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

// resumeMappingsForOwnerSource is an optional fast path implemented by
// *resume.Repository to load all owned résumé titles + mappings in one query
// without loading variant rows or issuing N+1 per-résumé reads.
type resumeMappingsForOwnerSource interface {
	ListResumeMappingsForOwner(ctx context.Context, ownerID string) (ids, titles, filenames []string, mappings []json.RawMessage, err error)
}

type loadedResumeForRecommend struct {
	id               string
	title            string
	originalFilename string
	mapping          json.RawMessage
}

type resumeRecommendSnapshot struct {
	entries            []loadedResumeForRecommend
	activeID           string
	roles              []SearchRole
	fallbackActiveOnly bool
}

func (h *Handler) preferredActiveResumeIDFromOwned(ctx context.Context, profileID string, entries []loadedResumeForRecommend, owned map[string]struct{}) string {
	if h.repo != nil {
		if p, perr := h.repo.GetApplicantProfile(ctx, profileID); perr == nil && p != nil && len(p.Extra) > 0 {
			var extra map[string]any
			if json.Unmarshal(p.Extra, &extra) == nil {
				prefResume, _ := extra["activeResumeId"].(string)
				prefResume = strings.TrimSpace(prefResume)
				if prefResume != "" {
					if _, uerr := database.ParseUUID(prefResume); uerr == nil {
						if _, ok := owned[prefResume]; ok {
							return prefResume
						}
						if len(entries) >= 200 && h.resumes != nil {
							if _, ok, rerr := h.resumes.ResumeMappingForOwner(ctx, prefResume, profileID); rerr == nil && ok {
								return prefResume
							}
						}
					}
				}
			}
		}
	}
	if len(entries) > 0 {
		return entries[0].id
	}
	return ""
}

func (h *Handler) loadResumeRecommendSnapshot(ctx context.Context, profileID string) resumeRecommendSnapshot {
	if h.resumes == nil {
		return resumeRecommendSnapshot{}
	}
	if batchSrc, ok := h.resumes.(resumeMappingsForOwnerSource); ok {
		ids, titles, filenames, mappings, err := batchSrc.ListResumeMappingsForOwner(ctx, profileID)
		if err != nil || len(ids) == 0 {
			return resumeRecommendSnapshot{}
		}
		entries := make([]loadedResumeForRecommend, 0, len(ids))
		owned := make(map[string]struct{}, len(ids))
		for i, rawID := range ids {
			id := strings.TrimSpace(rawID)
			if id == "" {
				continue
			}
			var title, origFilename string
			var mapping json.RawMessage
			if i < len(titles) {
				title = titles[i]
			}
			if i < len(filenames) {
				origFilename = filenames[i]
			}
			if i < len(mappings) {
				mapping = mappings[i]
			}
			entries = append(entries, loadedResumeForRecommend{
				id:               id,
				title:            title,
				originalFilename: origFilename,
				mapping:          mapping,
			})
			owned[id] = struct{}{}
		}
		if len(entries) == 0 {
			return resumeRecommendSnapshot{}
		}
		var roles []SearchRole
		if rStore, rok := h.roles(); rok {
			roles = searchRolesOrNone(ctx, rStore, profileID)
		}
		return resumeRecommendSnapshot{
			entries:  entries,
			activeID: h.preferredActiveResumeIDFromOwned(ctx, profileID, entries, owned),
			roles:    roles,
		}
	}
	catSrc, ok := h.resumes.(extensionResumeCatalogSource)
	if !ok {
		// Fall back to active/latest résumé when the store is a unit-test mock
		// implementing only the base ResumeSource interface.
		if activeID, _, found, err := h.preferredExtensionResumeSelection(ctx, profileID); err == nil && found && activeID != "" {
			if mapping, ok2, merr := h.resumes.ResumeMappingForOwner(ctx, activeID, profileID); merr == nil && ok2 && len(mapping) > 0 {
				return resumeRecommendSnapshot{
					entries: []loadedResumeForRecommend{{
						id:      activeID,
						title:   "Active résumé",
						mapping: mapping,
					}},
					activeID:           activeID,
					fallbackActiveOnly: true,
				}
			}
		}
		return resumeRecommendSnapshot{}
	}
	raw, err := catSrc.ExtensionResumeCatalog(ctx, profileID)
	if err != nil || len(raw) == 0 {
		return resumeRecommendSnapshot{}
	}
	var catEntries []catalogResumeEntry
	if err := json.Unmarshal(raw, &catEntries); err != nil || len(catEntries) == 0 {
		return resumeRecommendSnapshot{}
	}
	entries := make([]loadedResumeForRecommend, 0, len(catEntries))
	owned := make(map[string]struct{}, len(catEntries))
	for _, entry := range catEntries {
		id := strings.TrimSpace(entry.ID)
		if id == "" {
			continue
		}
		mapping, found, merr := h.resumes.ResumeMappingForOwner(ctx, id, profileID)
		if merr != nil || !found {
			continue
		}
		entries = append(entries, loadedResumeForRecommend{
			id:               id,
			title:            entry.Title,
			originalFilename: entry.OriginalFilename,
			mapping:          mapping,
		})
		owned[id] = struct{}{}
	}
	if len(entries) == 0 {
		return resumeRecommendSnapshot{}
	}
	var roles []SearchRole
	if rStore, rok := h.roles(); rok {
		roles = searchRolesOrNone(ctx, rStore, profileID)
	}
	return resumeRecommendSnapshot{
		entries:  entries,
		activeID: h.preferredActiveResumeIDFromOwned(ctx, profileID, entries, owned),
		roles:    roles,
	}
}

// searchRolesOrNone lets a recommendation go ahead on the résumés alone when the
// role searches cannot be read.
func searchRolesOrNone(ctx context.Context, store roleStore, profileID string) []SearchRole {
	roles, err := store.ListSearchRoles(ctx, profileID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: role searches not read for the résumé recommendation", "profile", profileID, "error", err)
		return nil
	}
	return roles
}

func (s resumeRecommendSnapshot) recommend(job JobMatchData) ResumeRecommendResult {
	out := ResumeRecommendResult{Recommendations: []ResumeRecommendation{}}
	if len(s.entries) == 0 {
		return out
	}
	if s.fallbackActiveOnly {
		entry := s.entries[0]
		res := evaluateJobMatch(entry.mapping, job)
		out.RecommendedResumeID = entry.id
		out.Recommendations = append(out.Recommendations, ResumeRecommendation{
			ResumeID:      entry.id,
			Title:         entry.title,
			Score:         res.Score,
			Verdict:       res.Verdict,
			MatchedSkills: nonNilSlice(res.MatchedSkills),
			MissingSkills: nonNilSlice(res.MissingSkills),
			IsActive:      true,
		})
		return out
	}

	// Map resumeId -> search role metadata (first non-paused role bound to that resume).
	roleByResume := make(map[string]SearchRole, len(s.roles))
	for _, role := range s.roles {
		if role.Paused || strings.TrimSpace(role.ResumeID) == "" {
			continue
		}
		if existing, exists := roleByResume[role.ResumeID]; !exists || (!roleTitleAffinity(job.Title, existing.Targeting.Titles) && roleTitleAffinity(job.Title, role.Targeting.Titles)) {
			roleByResume[role.ResumeID] = role
		}
	}

	recs := make([]ResumeRecommendation, 0, len(s.entries))
	for _, entry := range s.entries {
		title := firstNonBlank(strings.TrimSpace(entry.title), strings.TrimSpace(entry.originalFilename), "Untitled résumé")
		score := 0
		verdict := ""
		var matched, missing []string
		if len(entry.mapping) > 0 && (strings.TrimSpace(job.Description) != "" || strings.TrimSpace(job.Title) != "") {
			res := evaluateJobMatch(entry.mapping, job)
			score = res.Score
			verdict = res.Verdict
			matched = res.MatchedSkills
			missing = res.MissingSkills
		}
		roleMatched := false
		roleID := ""
		roleName := ""
		if role, hasRole := roleByResume[entry.id]; hasRole {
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
			ResumeID:      entry.id,
			Title:         title,
			RoleID:        roleID,
			RoleName:      roleName,
			Score:         score,
			Verdict:       verdict,
			MatchedSkills: nonNilSlice(matched),
			MissingSkills: nonNilSlice(missing),
			IsActive:      entry.id == s.activeID,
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

func (h *Handler) recommendResumesForJob(ctx context.Context, profileID string, job JobMatchData) ResumeRecommendResult {
	return h.loadResumeRecommendSnapshot(ctx, profileID).recommend(job)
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	result := h.recommendResumesForJob(r.Context(), profileID, job)
	httputil.WriteJSON(w, http.StatusOK, result)
}
