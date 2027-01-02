package resume

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	techskills "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// SkillPrepProvider builds Encyclopedia-grounded skill interview prep from a
// resume mapping.
type SkillPrepProvider = techskills.SkillPrepProvider

type fallbackSkillPrepProvider struct{}

func (fallbackSkillPrepProvider) BuildSkillPrep(_ context.Context, req techskills.SkillPrepRequest) (*techskills.SkillPrepPlan, error) {
	plan := &techskills.SkillPrepPlan{
		TargetRole:       req.TargetRole,
		TargetCompany:    req.TargetCompany,
		UnmatchedSkills:  []string{},
		MissingJobSkills: []string{},
		Items:            []techskills.ResumeSkillPrepItem{},
		Source:           "fallback",
	}
	var parsed struct {
		Skills []struct {
			Name     string `json:"name"`
			Category string `json:"category"`
		} `json:"skills"`
		Experience []struct {
			Company string `json:"company"`
			Role    string `json:"role"`
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"experience"`
	}
	if len(req.Resume) > 0 {
		_ = json.Unmarshal(req.Resume, &parsed)
	}
	names := make([]string, 0, len(parsed.Skills)+len(req.Skills))
	cats := map[string]string{}
	seen := map[string]bool{}
	for _, s := range parsed.Skills {
		n := strings.TrimSpace(s.Name)
		key := strings.ToLower(n)
		if n != "" && !seen[key] {
			seen[key] = true
			names = append(names, n)
			cats[key] = s.Category
		}
	}
	for _, s := range req.Skills {
		n := strings.TrimSpace(s)
		key := strings.ToLower(n)
		if n != "" && !seen[key] {
			seen[key] = true
			names = append(names, n)
		}
	}
	if len(names) > 60 {
		return nil, techskills.ErrTooManyPrepSkills
	}
	plan.TotalResumeSkills = len(names)
	for _, name := range names {
		id := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(name), " ", "-"))
		var evidence []techskills.ResumeSkillEvidence
		for _, exp := range parsed.Experience {
			for _, b := range exp.Bullets {
				if strings.Contains(strings.ToLower(b.Text), strings.ToLower(name)) {
					evidence = append(evidence, techskills.ResumeSkillEvidence{
						Source:  "experience",
						Role:    exp.Role,
						Company: exp.Company,
						Snippet: b.Text,
					})
				}
			}
		}
		questions := []techskills.SkillInterviewQuestion{
			{ID: id + "-concept", SkillID: id, SkillName: name, Kind: "concept", Difficulty: "core", Question: "Explain the core architecture and mental model of " + name + "."},
			{ID: id + "-pitfall", SkillID: id, SkillName: name, Kind: "pitfall", Difficulty: "production", Question: "What production failure modes or pitfalls have you hit with " + name + "?"},
			{ID: id + "-tradeoff", SkillID: id, SkillName: name, Kind: "tradeoff", Difficulty: "staff", Question: "When would you choose an alternative over " + name + "?"},
			{ID: id + "-experience", SkillID: id, SkillName: name, Kind: "resume_experience", Difficulty: "production", Question: "Walk through a concrete system where you applied " + name + "."},
		}
		plan.Items = append(plan.Items, techskills.ResumeSkillPrepItem{
			Skill:            techskills.Skill{ID: id, Name: name},
			MatchedFrom:      []string{"skills"},
			DeclaredInSkills: true,
			ResumeCategory:   cats[strings.ToLower(name)],
			Evidence:         evidence,
			Questions:        questions,
		})
	}
	plan.MatchedCount = len(plan.Items)
	return plan, nil
}

func defaultSkillPrepProvider() SkillPrepProvider {
	return fallbackSkillPrepProvider{}
}

// SetSkillPrepProvider wires the live Tech Encyclopedia handler onto the resume
// handler; when unset (e.g. in standalone unit tests), the embedded catalog is used.
func (h *Handler) SetSkillPrepProvider(p SkillPrepProvider) {
	if h != nil {
		h.skillPrep = p
	}
}

func (h *Handler) activeSkillPrepProvider() SkillPrepProvider {
	if h != nil && h.skillPrep != nil {
		return h.skillPrep
	}
	return defaultSkillPrepProvider()
}

// handleResumeSkillPrep serves POST /api/resumes/{id}/skill-prep.
// It resolves the resume's skills and experience bullets against the Tech
// Encyclopedia, returning per-skill knowledge briefs, resume evidence, and
// 4-angle interview prep questions (optionally enriched by the owner's AI route).
func (h *Handler) handleResumeSkillPrep(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := strings.TrimSpace(r.PathValue("id"))
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := requireSignedIn(p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}

	var body struct {
		Mapping        json.RawMessage `json:"mapping"`
		Skills         []string        `json:"skills"`
		TargetRole     string          `json:"targetRole"`
		TargetCompany  string          `json:"targetCompany"`
		JobDescription string          `json:"jobDescription"`
		UseAI          bool            `json:"useAi"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGoExtractorFileBytes)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		writeJSONBodyErr(w, r, err, "invalid json")
		return
	}

	res, err := h.repo.GetResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if res == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	owns := res.OwnerProfileID == p.ID
	if !owns && !res.IsPublic {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if body.UseAI && !owns {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "ai skill prep requires resume ownership")
		return
	}

	mapping := res.Mapping
	if !owns {
		// The plan quotes résumé lines as evidence, so a visitor reads only
		// what the public view shows: no sections the owner hid.
		mapping = redactContactForPublic(res.Mapping)
	}
	if owns && len(body.Mapping) > 0 {
		if !validResumeMapping(body.Mapping) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid mapping")
			return
		}
		mapping = body.Mapping
	}

	plan, err := h.activeSkillPrepProvider().BuildSkillPrep(ctx, techskills.SkillPrepRequest{
		Resume:         mapping,
		Skills:         body.Skills,
		TargetRole:     clampRunes(strings.TrimSpace(body.TargetRole), maxBulletContextChars),
		TargetCompany:  clampRunes(strings.TrimSpace(body.TargetCompany), maxBulletContextChars),
		JobDescription: clampRunes(strings.TrimSpace(body.JobDescription), maxCustomizeJobDescriptionRunes),
	})
	if err != nil {
		if errors.Is(err, techskills.ErrTooManyPrepSkills) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "at most 60 skills are allowed")
			return
		}
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "skill prep failed")
		return
	}

	if body.UseAI && owns && len(plan.Items) > 0 && h.aiResumeEnabled(ctx, p) {
		if aiClient, err := h.resolveAIClient(ctx, p.ID); err == nil && aiClient != nil && aiClient.Enabled() {
			start := time.Now()
			enriched, invoked, enrichErr := enrichSkillPrepWithAI(ctx, aiClient, plan)
			if invoked {
				h.recordResumeAIUsage(ctx, p.ID, aiClient, start, enrichErr)
			}
			if enriched {
				plan.Source = "encyclopedia+ai"
			}
		}
	}

	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, plan)
}

func enrichSkillPrepWithAI(ctx context.Context, aiClient interface {
	Complete(ctx context.Context, systemPrompt, userPrompt string) (string, error)
}, plan *techskills.SkillPrepPlan) (bool, bool, error) {
	if plan == nil || len(plan.Items) == 0 {
		return false, false, nil
	}
	limit := min(6, len(plan.Items))
	type aiPromptItem struct {
		SkillID   string   `json:"skillId"`
		SkillName string   `json:"skillName"`
		Summary   string   `json:"summary"`
		Evidence  string   `json:"evidence"`
		Pitfalls  []string `json:"pitfalls"`
		KeyPoints []string `json:"keyPoints"`
	}
	inputs := make([]aiPromptItem, 0, limit)
	for i := 0; i < limit; i++ {
		it := plan.Items[i]
		evText := ""
		if len(it.Evidence) > 0 {
			evText = it.Evidence[0].Snippet
		}
		var pitfalls []string
		for _, pf := range it.Skill.Pitfalls {
			pitfalls = append(pitfalls, pf.Title)
		}
		var rps []string
		for _, rp := range it.Skill.ReviewPoints {
			rps = append(rps, rp.Point)
		}
		inputs = append(inputs, aiPromptItem{
			SkillID:   it.Skill.ID,
			SkillName: it.Skill.Name,
			Summary:   it.Skill.Summary,
			Evidence:  evText,
			Pitfalls:  pitfalls,
			KeyPoints: rps,
		})
	}
	inputBytes, err := json.Marshal(inputs)
	if err != nil {
		return false, false, err
	}
	prompt := fmt.Sprintf(`Generate 1 sharp, realistic technical interview question per skill below, grounded in the candidate's resume evidence and the Encyclopedia pitfalls/review points.
Target Role: %s
Target Company: %s
Skills JSON: %s

Return ONLY a JSON array of objects:
[{"skillId":"...","question":"...","modelAnswer":"..."}]`, plan.TargetRole, plan.TargetCompany, string(inputBytes))

	resp, err := aiClient.Complete(ctx, "You are a principal technical interviewer. Output valid JSON only.", prompt)
	if err != nil {
		return false, true, err
	}
	clean := strings.TrimSpace(resp)
	clean = strings.TrimPrefix(clean, "```json")
	clean = strings.TrimPrefix(clean, "```")
	clean = strings.TrimSuffix(clean, "```")
	clean = strings.TrimSpace(clean)

	var enriched []struct {
		SkillID     string `json:"skillId"`
		Question    string `json:"question"`
		ModelAnswer string `json:"modelAnswer"`
	}
	if err := json.Unmarshal([]byte(clean), &enriched); err != nil || len(enriched) == 0 {
		return false, true, err
	}
	byID := make(map[string]struct{ q, a string }, len(enriched))
	for _, row := range enriched {
		if strings.TrimSpace(row.SkillID) != "" && strings.TrimSpace(row.Question) != "" {
			byID[strings.TrimSpace(row.SkillID)] = struct{ q, a string }{
				q: strings.TrimSpace(row.Question),
				a: strings.TrimSpace(row.ModelAnswer),
			}
		}
	}
	applied := false
	for i := range plan.Items {
		hit, ok := byID[plan.Items[i].Skill.ID]
		if !ok {
			continue
		}
		for j := range plan.Items[i].Questions {
			if plan.Items[i].Questions[j].Kind == "resume_experience" {
				plan.Items[i].Questions[j].Question = hit.q
				if hit.a != "" {
					plan.Items[i].Questions[j].ModelAnswer = hit.a
				}
				applied = true
				break
			}
		}
	}
	return applied, true, nil
}
