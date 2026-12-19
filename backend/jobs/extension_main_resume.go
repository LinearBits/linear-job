package jobs

import (
	"context"
	"encoding/json"
	"sort"
	"strings"
	"time"
)

const (
	maxMainResumeSkills      = 80
	maxMainResumeTargetRoles = 12
	maxMainResumeKeywords    = 24
)

// MainResumeSnapshot is the compact skill/role profile derived from the user's
// active ("main") résumé and returned in GET /api/extension/v1/bootstrap so Job
// Companion can evaluate skill fit instantaneously on every job page and feed
// card before refining with POST /api/extension/v1/job-fit.
type MainResumeSnapshot struct {
	ID              string   `json:"id"`
	VariantID       string   `json:"variantId,omitempty"`
	Title           string   `json:"title,omitempty"`
	Headline        string   `json:"headline,omitempty"`
	Seniority       string   `json:"seniority,omitempty"`
	YearsExperience int      `json:"yearsExperience,omitempty"`
	Skills          []string `json:"skills"`
	TargetRoles     []string `json:"targetRoles,omitempty"`
	Keywords        []string `json:"keywords,omitempty"`
	VersionHash     string   `json:"versionHash"`
	UpdatedAt       string   `json:"updatedAt,omitempty"`
}

func (h *Handler) buildMainResumeSnapshot(ctx context.Context, profileID, resumeID, variantID string) *MainResumeSnapshot {
	if h.resumes == nil || strings.TrimSpace(resumeID) == "" {
		return nil
	}
	_, mapping, found, err := h.resolveExtensionResumeMapping(ctx, profileID, resumeID, variantID)
	if err != nil || !found || len(mapping) == 0 {
		return nil
	}
	title := h.lookupExtensionResumeTitle(ctx, profileID, resumeID, variantID)
	snap := buildMainResumeSnapshotFromMapping(resumeID, variantID, title, mapping, time.Now().UTC())
	return snap
}

func (h *Handler) lookupExtensionResumeTitle(ctx context.Context, profileID, resumeID, variantID string) string {
	cat, ok := h.resumes.(extensionResumeCatalogSource)
	if !ok {
		return ""
	}
	raw, err := cat.ExtensionResumeCatalog(ctx, profileID)
	if err != nil || len(raw) == 0 {
		return ""
	}
	var entries []struct {
		ID               string `json:"id"`
		Name             string `json:"name"`
		Title            string `json:"title"`
		OriginalFilename string `json:"originalFilename"`
		Variants         []struct {
			ID          string `json:"id"`
			Label       string `json:"label"`
			Title       string `json:"title"`
			TargetRole  string `json:"targetRole"`
			JobCompany  string `json:"jobCompany"`
			TargetComp  string `json:"targetCompany"`
		} `json:"variants"`
	}
	if err := json.Unmarshal(raw, &entries); err != nil {
		return ""
	}
	for _, entry := range entries {
		if entry.ID != resumeID {
			continue
		}
		base := firstNonBlank(entry.Name, entry.Title, entry.OriginalFilename)
		if variantID != "" {
			for _, v := range entry.Variants {
				if v.ID == variantID {
					vLabel := firstNonBlank(v.Label, v.Title, v.TargetRole, v.JobCompany, v.TargetComp)
					if vLabel != "" {
						return clampLen(vLabel, 80)
					}
				}
			}
		}
		return clampLen(base, 80)
	}
	return ""
}

func buildMainResumeSnapshotFromMapping(resumeID, variantID, title string, mapping json.RawMessage, now time.Time) *MainResumeSnapshot {
	if len(mapping) == 0 {
		return nil
	}
	skillSet := resumeSkillSet(mapping)
	skills := make([]string, 0, len(skillSet))
	for s := range skillSet {
		clean := strings.TrimSpace(s)
		if clean != "" {
			skills = append(skills, clean)
		}
	}
	sort.Strings(skills)

	signals, hasSignals := ExtractResumeEnrichment(mapping, now)
	// Put high-signal TopSkills first so the cap preserves the candidate's core stack.
	if hasSignals && len(signals.TopSkills) > 0 {
		ordered := make([]string, 0, len(skills)+len(signals.TopSkills))
		seen := make(map[string]bool, len(skills)+len(signals.TopSkills))
		for _, s := range signals.TopSkills {
			norm := normalizeSkillToken(s)
			if norm == "" || seen[norm] {
				continue
			}
			seen[norm] = true
			ordered = append(ordered, norm)
		}
		for _, s := range skills {
			if seen[s] {
				continue
			}
			seen[s] = true
			ordered = append(ordered, s)
		}
		skills = ordered
	}
	if len(skills) > maxMainResumeSkills {
		skills = skills[:maxMainResumeSkills]
	}

	targetRoles := make([]string, 0, maxMainResumeTargetRoles)
	seenRole := map[string]bool{}
	addRole := func(r string) {
		r = clampLen(strings.TrimSpace(r), 80)
		key := strings.ToLower(r)
		if r == "" || seenRole[key] || len(targetRoles) >= maxMainResumeTargetRoles {
			return
		}
		seenRole[key] = true
		targetRoles = append(targetRoles, r)
	}
	if hasSignals {
		addRole(signals.CurrentTitle)
		for _, r := range signals.TargetTitles {
			addRole(r)
		}
	}

	roleTermSet := resumeRoleTerms(mapping)
	keywords := make([]string, 0, len(roleTermSet))
	for term := range roleTermSet {
		if len(term) >= 3 {
			keywords = append(keywords, term)
		}
	}
	sort.Strings(keywords)
	if len(keywords) > maxMainResumeKeywords {
		keywords = keywords[:maxMainResumeKeywords]
	}

	hash := resumeMappingDigest(mapping)
	if len(hash) > 16 {
		hash = hash[:16]
	}

	snap := &MainResumeSnapshot{
		ID:          resumeID,
		VariantID:   variantID,
		Title:       clampLen(strings.TrimSpace(title), 80),
		Skills:      skills,
		TargetRoles: targetRoles,
		Keywords:    keywords,
		VersionHash: hash,
		UpdatedAt:   now.UTC().Format(time.RFC3339),
	}
	if hasSignals {
		snap.Headline = clampLen(strings.TrimSpace(signals.Headline), 120)
		snap.Seniority = strings.TrimSpace(signals.SeniorityLevel)
		snap.YearsExperience = signals.YearsExperience
	}
	return snap
}
