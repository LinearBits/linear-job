package resume

import (
	"encoding/json"
	"fmt"
	"strings"
)

// ChunkPatchContextItem represents a single indexed experience or project entry
// passed to the LLM for token-saving patch generation.
type ChunkPatchContextItem struct {
	Index   int      `json:"index"`
	Role    string   `json:"role,omitempty"`
	Company string   `json:"company,omitempty"`
	Name    string   `json:"name,omitempty"`
	Bullets []string `json:"bullets"`
}

// ChunkPatchContextPayload is the compact, PII-free JSON sent to PatchResumeChunks.
type ChunkPatchContextPayload struct {
	Summary          string                  `json:"summary,omitempty"`
	Skills           []string                `json:"skills,omitempty"`
	ExperienceChunks []ChunkPatchContextItem `json:"experienceChunks,omitempty"`
	ProjectChunks    []ChunkPatchContextItem `json:"projectChunks,omitempty"`
	CurrentTemplate  string                  `json:"currentTemplate,omitempty"`
}

// BuildChunkPatchContext builds the compact JSON context from the selected chunks.
// CurrentTemplate is intentionally omitted so switching templates never busts
// exact resume_ai_cache hits or provider prompt prefix caching; use
// BuildChunkPatchContextWithTemplate for redesign calls only.
func BuildChunkPatchContext(m Mapping, selected []ResumeChunk) json.RawMessage {
	return buildChunkPatchContext(m, selected, false)
}

// BuildChunkPatchContextWithTemplate includes the active templateId for redesign
// recommendations that need to know what the résumé currently looks like.
func BuildChunkPatchContextWithTemplate(m Mapping, selected []ResumeChunk) json.RawMessage {
	return buildChunkPatchContext(m, selected, true)
}

func buildChunkPatchContext(m Mapping, selected []ResumeChunk, includeTemplate bool) json.RawMessage {
	selectedPaths := make(map[string]bool, len(selected))
	selectedSections := make(map[string]bool, len(selected))
	for _, ch := range selected {
		base, _, _ := strings.Cut(ch.SourcePath, "#")
		selectedPaths[ch.SourcePath] = true
		selectedPaths[base] = true
		selectedSections[ch.Section] = true
	}

	payload := ChunkPatchContextPayload{}
	if includeTemplate {
		payload.CurrentTemplate = m.TemplateID
	}
	if selectedPaths["summary"] || selectedSections["summary"] {
		payload.Summary = m.Summary
	}
	if selectedPaths["skills"] || selectedSections["skills"] {
		for _, sk := range m.Skills {
			if name := strings.TrimSpace(sk.Name); name != "" {
				payload.Skills = append(payload.Skills, name)
			}
		}
	}
	for i, exp := range m.Experience {
		path := fmt.Sprintf("experience[%d]", i)
		if !selectedPaths[path] {
			continue
		}
		var bullets []string
		for _, b := range exp.Bullets {
			if txt := strings.TrimSpace(b.Text); txt != "" {
				bullets = append(bullets, txt)
			}
		}
		payload.ExperienceChunks = append(payload.ExperienceChunks, ChunkPatchContextItem{
			Index:   i,
			Role:    exp.Role,
			Company: exp.Company,
			Bullets: bullets,
		})
	}
	for i, proj := range m.Projects {
		path := fmt.Sprintf("projects[%d]", i)
		if !selectedPaths[path] {
			continue
		}
		var bullets []string
		for _, b := range proj.Bullets {
			if txt := strings.TrimSpace(b.Text); txt != "" {
				bullets = append(bullets, txt)
			}
		}
		payload.ProjectChunks = append(payload.ProjectChunks, ChunkPatchContextItem{
			Index:   i,
			Name:    proj.Name,
			Bullets: bullets,
		})
	}
	// Ensure at least one experience or summary is present if selected had non-standard paths
	if payload.Summary == "" && len(payload.Skills) == 0 && len(payload.ExperienceChunks) == 0 && len(payload.ProjectChunks) == 0 {
		payload.Summary = m.Summary
		for i, exp := range m.Experience {
			if i >= 2 {
				break
			}
			var bullets []string
			for _, b := range exp.Bullets {
				bullets = append(bullets, b.Text)
			}
			payload.ExperienceChunks = append(payload.ExperienceChunks, ChunkPatchContextItem{
				Index:   i,
				Role:    exp.Role,
				Company: exp.Company,
				Bullets: bullets,
			})
		}
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return raw
}

// ApplyResumePatchOrFullMapping applies either a compact ResumeChunkPatch or a
// full Mapping JSON onto a deep copy of original, preserving untouched sections,
// contact PII, and bullet metadata.
func ApplyResumePatchOrFullMapping(
	original Mapping,
	rawResponse json.RawMessage,
	applyDesign bool,
) (Mapping, *ResumeDesignRecommendation, error) {
	// Deep clone original via JSON round-trip so slices/maps never alias.
	origBytes, err := json.Marshal(original)
	if err != nil {
		return original, nil, err
	}
	var updated Mapping
	if err := json.Unmarshal(origBytes, &updated); err != nil {
		return original, nil, err
	}

	var probe map[string]json.RawMessage
	if err := json.Unmarshal(rawResponse, &probe); err != nil {
		return original, nil, err
	}

	_, hasExpPatches := probe["experiencePatches"]
	_, hasProjPatches := probe["projectPatches"]
	_, hasDesign := probe["design"]
	_, hasSummary := probe["summary"]
	_, hasSkills := probe["skills"]
	_, hasFullExp := probe["experience"]
	_, hasFullProj := probe["projects"]
	_, hasFullEdu := probe["education"]
	_, hasFullCerts := probe["certifications"]
	_, hasFullContact := probe["contact"]
	looksLikeFullMapping := hasFullExp || hasFullProj || hasFullEdu || hasFullCerts || hasFullContact

	// Treat summary/skills-only replies from non-strict LLMs as patches so we
	// never accidentally wipe untouched experience/projects/education sections.
	if hasExpPatches || hasProjPatches || hasDesign || ((hasSummary || hasSkills) && !looksLikeFullMapping) {
		var patch ResumeChunkPatch
		if err := json.Unmarshal(rawResponse, &patch); err != nil {
			return original, nil, err
		}
		if strings.TrimSpace(patch.Summary) != "" {
			updated.Summary = strings.TrimSpace(patch.Summary)
		}
		if len(patch.Skills) > 0 {
			existingByLower := make(map[string]Skill, len(updated.Skills))
			for _, sk := range updated.Skills {
				existingByLower[strings.ToLower(strings.TrimSpace(sk.Name))] = sk
			}
			newSkills := make([]Skill, 0, len(patch.Skills))
			seen := make(map[string]bool, len(patch.Skills))
			for _, name := range patch.Skills {
				name = strings.TrimSpace(name)
				if name == "" {
					continue
				}
				key := strings.ToLower(name)
				if seen[key] {
					continue
				}
				seen[key] = true
				if prev, ok := existingByLower[key]; ok {
					prev.Name = name
					newSkills = append(newSkills, prev)
				} else {
					newSkills = append(newSkills, Skill{
						Name:   name,
						Tags:   []string{key},
						Weight: 1,
					})
				}
			}
			if len(newSkills) > 0 {
				updated.Skills = newSkills
			}
		}
		for _, ep := range patch.ExperiencePatches {
			if ep.Index < 0 || ep.Index >= len(updated.Experience) || len(ep.Bullets) == 0 {
				continue
			}
			origBullets := updated.Experience[ep.Index].Bullets
			nextBullets := make([]Bullet, 0, len(ep.Bullets))
			for bi, txt := range ep.Bullets {
				txt = strings.TrimSpace(txt)
				if txt == "" {
					continue
				}
				var tags []string
				if bi < len(origBullets) {
					tags = origBullets[bi].Tags
				}
				nextBullets = append(nextBullets, Bullet{Text: txt, Tags: tags})
			}
			if len(nextBullets) > 0 {
				updated.Experience[ep.Index].Bullets = nextBullets
			}
		}
		for _, pp := range patch.ProjectPatches {
			if pp.Index < 0 || pp.Index >= len(updated.Projects) || len(pp.Bullets) == 0 {
				continue
			}
			origBullets := updated.Projects[pp.Index].Bullets
			nextBullets := make([]Bullet, 0, len(pp.Bullets))
			for bi, txt := range pp.Bullets {
				txt = strings.TrimSpace(txt)
				if txt == "" {
					continue
				}
				var tags []string
				if bi < len(origBullets) {
					tags = origBullets[bi].Tags
				}
				nextBullets = append(nextBullets, Bullet{Text: txt, Tags: tags})
			}
			if len(nextBullets) > 0 {
				updated.Projects[pp.Index].Bullets = nextBullets
			}
		}
		var designRec *ResumeDesignRecommendation
		if applyDesign {
			rec := sanitizeDesignRecommendation(patch.Design, updated)
			applyDesignToMapping(&updated, rec)
			designRec = &rec
		}
		return updated, designRec, nil
	}

	// Fallback: full Mapping JSON response (e.g. scope="full" or legacy test mocks).
	var full Mapping
	if err := json.Unmarshal(rawResponse, &full); err != nil {
		return original, nil, err
	}
	if strings.TrimSpace(full.Contact.Name) == "" {
		full.Contact.Name = updated.Contact.Name
	}
	if strings.TrimSpace(full.Contact.Headline) == "" {
		full.Contact.Headline = updated.Contact.Headline
	}
	if strings.TrimSpace(full.Contact.Tagline) == "" {
		full.Contact.Tagline = updated.Contact.Tagline
	}
	if strings.TrimSpace(full.Contact.Email) == "" {
		full.Contact.Email = updated.Contact.Email
	}
	if strings.TrimSpace(full.Contact.Phone) == "" {
		full.Contact.Phone = updated.Contact.Phone
	}
	if strings.TrimSpace(full.Contact.Location) == "" {
		full.Contact.Location = updated.Contact.Location
	}
	if len(full.Contact.Links) == 0 && len(updated.Contact.Links) > 0 {
		full.Contact.Links = updated.Contact.Links
	}
	if len(full.Education) == 0 && len(updated.Education) > 0 {
		full.Education = updated.Education
	}
	if len(full.Certifications) == 0 && len(updated.Certifications) > 0 {
		full.Certifications = updated.Certifications
	}
	if len(full.Awards) == 0 && len(updated.Awards) > 0 {
		full.Awards = updated.Awards
	}
	if len(full.Publications) == 0 && len(updated.Publications) > 0 {
		full.Publications = updated.Publications
	}
	if len(full.Languages) == 0 && len(updated.Languages) > 0 {
		full.Languages = updated.Languages
	}
	if full.Glossary == nil {
		full.Glossary = updated.Glossary
	}
	if !applyDesign {
		full.TemplateID = updated.TemplateID
		full.Presentation = updated.Presentation
		return full, nil, nil
	}
	rec := HeuristicRedesignRecommendation(full, "", "", "")
	applyDesignToMapping(&full, rec)
	return full, &rec, nil
}

// HeuristicRedesignRecommendation selects an optimal template and presentation
// upgrade based on the candidate's content, target role, and style goal.
func HeuristicRedesignRecommendation(m Mapping, targetRole, focus, styleGoal string) ResumeDesignRecommendation {
	combined := strings.ToLower(strings.Join([]string{styleGoal, targetRole, focus, m.Summary}, " "))
	totalBullets := 0
	for _, e := range m.Experience {
		totalBullets += len(e.Bullets)
	}

	rec := ResumeDesignRecommendation{
		TemplateID:     "modern",
		AccentColor:    "#3730A3",
		FontFamily:     "sans",
		LineHeight:     "comfortable",
		PageMargin:     "standard",
		SectionSpacing: "standard",
		HeadingStyle:   "accent",
		SkillLayout:    "chips",
		SectionOrder:   []string{"summary", "skills", "experience", "projects", "education", "certifications", "awards", "publications", "languages"},
		Rationale:      "Upgraded to Modern Editorial with structured skill chips and high-contrast typographic hierarchy for fast recruiter scanning.",
	}

	// Goals the redesign menu names outright; words in the résumé never pick these.
	goal := strings.ToLower(styleGoal)
	switch {
	case strings.Contains(goal, "graduate"):
		rec.TemplateID = "graduate"
		rec.AccentColor = "#0E7490"
		rec.SkillLayout = "inline"
		rec.SectionOrder = []string{"summary", "education", "projects", "experience", "skills", "certifications", "awards", "publications", "languages"}
		rec.Rationale = "Chose the New Graduate layout: education and projects come first and the page stays full with little work history."
	case strings.Contains(goal, "federal"):
		rec.TemplateID = "federal"
		rec.AccentColor = "#111111"
		rec.HeadingStyle = "rule"
		rec.SkillLayout = "inline"
		rec.SectionOrder = []string{"summary", "experience", "education", "certifications", "skills", "awards", "projects", "publications", "languages"}
		rec.Rationale = "Chose the Government layout: plain type at reading size, with your name and a page number on every page."
	case strings.Contains(goal, "pivot"):
		rec.TemplateID = "pivot"
		rec.AccentColor = "#6D28D9"
		rec.SkillLayout = "grouped"
		rec.Rationale = "Chose the Career Change layout: grouped skills lead and dates stay quiet in the line."
	case strings.Contains(combined, "academic") || strings.Contains(combined, "research") || strings.Contains(combined, "phd") || len(m.Publications) > 0:
		rec.TemplateID = "academic"
		rec.AccentColor = "#1F2937"
		rec.FontFamily = "serif"
		rec.LineHeight = "relaxed"
		rec.HeadingStyle = "rule"
		rec.SkillLayout = "inline"
		rec.SectionOrder = []string{"summary", "education", "publications", "experience", "projects", "skills", "awards", "certifications", "languages"}
		rec.Rationale = "Selected the Academic & Research layout with serif typography and elevated Education & Publications sections."
	case strings.Contains(combined, "executive") || strings.Contains(combined, "director") || strings.Contains(combined, "vp") || strings.Contains(combined, "chief") || strings.Contains(combined, "head of"):
		rec.TemplateID = "executive"
		rec.AccentColor = "#1E293B"
		rec.FontFamily = "serif"
		rec.LineHeight = "comfortable"
		rec.HeadingStyle = "accent"
		rec.SkillLayout = "inline"
		rec.SectionOrder = []string{"summary", "experience", "skills", "education", "awards", "certifications", "projects", "publications", "languages"}
		rec.Rationale = "Applied the Executive Boardroom layout with authoritative serif typography, centered header, and Experience prioritized immediately below Summary."
	case strings.Contains(combined, "product") || strings.Contains(combined, "design") || strings.Contains(combined, "ux") || strings.Contains(combined, "frontend"):
		rec.TemplateID = "product"
		rec.AccentColor = "#0F766E"
		rec.FontFamily = "sans"
		rec.LineHeight = "comfortable"
		rec.HeadingStyle = "accent"
		rec.SkillLayout = "chips"
		rec.SectionOrder = []string{"summary", "experience", "projects", "skills", "education", "certifications", "awards", "publications", "languages"}
		rec.Rationale = "Selected the Product & Design Studio template with teal editorial accents, scannable skill chips, and portfolio projects highlighted."
	case strings.Contains(combined, "faang") || strings.Contains(combined, "staff") || strings.Contains(combined, "principal") || strings.Contains(combined, "backend") || strings.Contains(combined, "systems") || strings.Contains(combined, "software") || totalBullets >= 10:
		rec.TemplateID = "faang"
		rec.AccentColor = "#0F172A"
		rec.FontFamily = "sans"
		rec.LineHeight = "compact"
		rec.PageMargin = "narrow"
		rec.SectionSpacing = "tight"
		rec.HeadingStyle = "rule"
		rec.SkillLayout = "chips"
		rec.SectionOrder = []string{"summary", "skills", "experience", "projects", "education", "certifications", "awards", "publications", "languages"}
		rec.Rationale = "Applied the Big Tech / Systems (FAANG) high-density layout with compact spacing, narrow margins, and front-loaded technical skills."
	}
	return rec
}

func sanitizeDesignRecommendation(rec ResumeDesignRecommendation, m Mapping) ResumeDesignRecommendation {
	fallback := HeuristicRedesignRecommendation(m, "", "", rec.TemplateID)
	tpl := strings.ToLower(strings.TrimSpace(rec.TemplateID))
	if _, known := templateCatalog[tpl]; !known {
		rec.TemplateID = fallback.TemplateID
	} else {
		rec.TemplateID = tpl
	}
	if _, ok := normalizedResumeColor(rec.AccentColor); !ok {
		rec.AccentColor = fallback.AccentColor
	}
	if !validResumeEnum(rec.FontFamily, "serif", "sans", "mono") || strings.TrimSpace(rec.FontFamily) == "" {
		rec.FontFamily = fallback.FontFamily
	}
	if !validResumeEnum(rec.LineHeight, "compact", "comfortable", "relaxed") || strings.TrimSpace(rec.LineHeight) == "" {
		rec.LineHeight = fallback.LineHeight
	}
	if !validResumeEnum(rec.PageMargin, "narrow", "standard", "wide") || strings.TrimSpace(rec.PageMargin) == "" {
		rec.PageMargin = fallback.PageMargin
	}
	if !validResumeEnum(rec.SectionSpacing, "tight", "standard", "airy") || strings.TrimSpace(rec.SectionSpacing) == "" {
		rec.SectionSpacing = fallback.SectionSpacing
	}
	if !validResumeEnum(rec.HeadingStyle, "rule", "plain", "accent") || strings.TrimSpace(rec.HeadingStyle) == "" {
		rec.HeadingStyle = fallback.HeadingStyle
	}
	if !validResumeEnum(rec.SkillLayout, "inline", "chips", "grouped") || strings.TrimSpace(rec.SkillLayout) == "" {
		rec.SkillLayout = fallback.SkillLayout
	}
	if len(rec.SectionOrder) == 0 {
		rec.SectionOrder = fallback.SectionOrder
	} else {
		rec.SectionOrder = resolvedResumeSectionOrder(&ResumePresentation{SectionOrder: rec.SectionOrder})
	}
	if strings.TrimSpace(rec.Rationale) == "" {
		rec.Rationale = fallback.Rationale
	}
	return rec
}

func applyDesignToMapping(m *Mapping, rec ResumeDesignRecommendation) {
	if m == nil {
		return
	}
	m.TemplateID = rec.TemplateID
	if m.Presentation == nil {
		m.Presentation = &ResumePresentation{}
	}
	m.Presentation.AccentColor = rec.AccentColor
	m.Presentation.FontFamily = rec.FontFamily
	m.Presentation.LineHeight = rec.LineHeight
	m.Presentation.PageMargin = rec.PageMargin
	m.Presentation.SectionSpacing = rec.SectionSpacing
	m.Presentation.HeadingStyle = rec.HeadingStyle
	m.Presentation.SkillLayout = rec.SkillLayout
	if len(rec.SectionOrder) > 0 {
		m.Presentation.SectionOrder = rec.SectionOrder
	}
}

// BuildResumeVectorStatus summarizes the indexed vector chunks for a résumé.
func BuildResumeVectorStatus(resumeID string, mapping json.RawMessage, rawText string, chunks []ResumeChunk) ResumeVectorStatus {
	if len(chunks) == 0 {
		chunks = BuildResumeChunks(mapping, rawText)
	}
	chunks = EnsureLocalChunkEmbeddings(chunks)
	_, savings := SelectRelevantChunks(mapping, chunks, "core impact experience skills", "auto", "", 4, true)

	infos := make([]ResumeChunkVectorInfo, 0, len(chunks))
	totalTokens := 0
	embeddedCount := 0
	model := LocalSemanticEmbeddingModel
	dims := LocalSemanticEmbeddingDims
	for _, ch := range chunks {
		totalTokens += ch.TokenCount
		hasVec := len(ch.Embedding) > 0
		if hasVec {
			embeddedCount++
			if ch.EmbeddingModel != "" {
				model = ch.EmbeddingModel
			}
			if ch.EmbeddingDimensions() > 0 {
				dims = ch.EmbeddingDimensions()
			} else {
				dims = len(ch.Embedding)
			}
		}
		preview := strings.TrimSpace(strings.ReplaceAll(ch.Content, "\n", " · "))
		if len([]rune(preview)) > 110 {
			preview = string([]rune(preview)[:110]) + "…"
		}
		infos = append(infos, ResumeChunkVectorInfo{
			Ordinal:             ch.Ordinal,
			Section:             ch.Section,
			SourcePath:          ch.SourcePath,
			TokenCount:          ch.TokenCount,
			ContentHash:         ch.ContentHash,
			EmbeddingModel:      ch.EmbeddingModel,
			EmbeddingDimensions: ch.EmbeddingDimensions(),
			HasVector:           hasVec,
			Preview:             preview,
		})
	}

	return ResumeVectorStatus{
		ResumeID:                resumeID,
		ChunkCount:              len(chunks),
		EmbeddedCount:           embeddedCount,
		SemanticReady:           len(chunks) > 0 && embeddedCount == len(chunks),
		EmbeddingModel:          model,
		EmbeddingDimensions:     dims,
		TotalTokens:             totalTokens,
		EstimatedFullCallTokens: savings.TotalResumeTokens,
		EstimatedRagCallTokens:  savings.SentChunkTokens,
		EstimatedSavingsPercent: savings.SavedPercent,
		Chunks:                  infos,
	}
}
