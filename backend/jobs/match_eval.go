package jobs

import (
	"encoding/json"
	"math"
	"sort"
	"strings"
)

func evaluateJobMatch(mapping json.RawMessage, job JobMatchData) MatchResult {
	return newResumeMatcher(mapping).evaluate(job)
}

// resumeMatcher is the résumé side of evaluateJobMatch, derived once. Board
// rescoring, saved-search scoring and autopilot score hundreds to thousands of
// jobs against one résumé; re-parsing the mapping and re-tokenizing every
// bullet for each job made those passes cost jobs × résumé size.
type resumeMatcher struct {
	skills   map[string]bool
	declared map[string]bool
	corpus   string
	roles    map[string]bool
}

func newResumeMatcher(mapping json.RawMessage) *resumeMatcher {
	return &resumeMatcher{
		skills:   resumeSkillSet(mapping),
		declared: resumeDeclaredSkills(mapping),
		corpus:   resumeCorpus(mapping),
		roles:    resumeRoleTerms(mapping),
	}
}

func (m *resumeMatcher) score(job JobMatchData) MatchResult {
	return withRoleAlignment(scoreJobMatch(m.skills, job), m.roles, job)
}

func (m *resumeMatcher) evaluate(job JobMatchData) MatchResult {
	match := m.score(job)
	match.ResumeOnlySkills = resumeOnlySkills(m.skills, m.declared, jobSkillSet(match))
	// The per-requirement breakdown is additive: it explains the posting's stated
	// asks without altering the lexicon score, so board-wide scores and stored
	// jobtrace_match_scores rows stay exactly as they were. The score answers
	// "how well does this fit"; the breakdown answers "which asks are evidenced".
	match.Requirements = buildRequirementVerdicts(m.corpus, extractJobRequirementsCached(job.Description))
	return match
}

// requirementEvidence reports the literal surface form that evidences a
// requirement. Mirrors requirementCovered's search exactly — it returns the
// needle that matched so the UI can show why a row is ticked.
func requirementEvidence(corpus string, req jobRequirement) (string, bool) {
	if corpus == "" {
		return "", false
	}
	needles := req.Aliases
	if req.Kind == "skill" {
		needles = append(append([]string{}, needles...), req.Label)
	}
	for _, n := range needles {
		phrase := strings.Join(tokenizeSkillText(n), " ")
		if phrase == "" {
			continue
		}
		if strings.Contains(corpus, " "+phrase+" ") {
			return phrase, true
		}
	}
	return "", false
}

// buildRequirementVerdicts turns a requirement list into the per-row breakdown.
// A requirement with no searchable surface form — "8+ years of experience" has
// no literal a résumé could contain — is reported as unevaluable rather than as
// a gap, because calling it a gap would be a claim the data cannot support.
func buildRequirementVerdicts(corpus string, reqs []jobRequirement) []RequirementVerdict {
	if len(reqs) == 0 {
		return nil
	}
	out := make([]RequirementVerdict, 0, len(reqs))
	for _, req := range reqs {
		verdict := RequirementVerdict{
			Label:    req.Label,
			Kind:     req.Kind,
			Required: req.Required,
		}
		searchable := len(req.Aliases) > 0 || req.Kind == "skill"
		switch {
		case !searchable:
			verdict.Basis = "unevaluable"
		default:
			evidence, ok := requirementEvidence(corpus, req)
			verdict.Covered = ok
			verdict.Basis = "literal"
			verdict.Evidence = evidence
		}
		out = append(out, verdict)
	}
	return out
}

// withRoleAlignment layers title/department alignment onto a scored result.
// Shared by the lexicon and LLM requirement paths so both report role fit the
// same way.
func withRoleAlignment(match MatchResult, resumeRoles map[string]bool, job JobMatchData) MatchResult {
	match.RoleScore, match.MatchedRoleTerms = scoreRoleAlignment(resumeRoles, job)
	if match.Confidence == "low" && match.RoleScore == 0 && len(resumeRoles) > 0 && len(roleTerms(job.Title+" "+job.Department)) > 0 && match.Score >= 60 {
		match.Score = 59
		match.Verdict = verdictForScore(match.Score)
		match.Summary = "A few shared skills were detected, but your past roles do not establish alignment with this position. Review its responsibilities before applying."
	}
	if len(match.MatchedRoleTerms) > 0 && match.RoleScore >= 50 {
		match.Recommendations = append(match.Recommendations, "Connect your "+strings.Join(match.MatchedRoleTerms, ", ")+" role experience to this position's scope and seniority.")
	} else if match.RequirementCount > 0 && match.RoleScore == 0 {
		match.Recommendations = append(match.Recommendations, "Make transferable role context explicit so reviewers can see how your past scope maps to this title.")
	}
	return match
}

// verdictForScore and summaryForScore band a 0-100 score into the human-facing
// labels. Shared so any path that adjusts the score (e.g. the semantic blend)
// re-derives these consistently instead of leaving them describing the old score.
func verdictForScore(score int) string {
	switch {
	case score >= 80:
		return "Excellent fit"
	case score >= 65:
		return "Strong fit"
	case score >= 45:
		return "Promising fit"
	default:
		return "Stretch"
	}
}

func summaryForScore(score int) string {
	switch {
	case score >= 80:
		return "The resume covers nearly all explicit skills in this posting and should be competitive after role-specific tailoring."
	case score >= 65:
		return "The resume covers most explicit skills, with a small number of gaps to address in the application."
	case score >= 45:
		return "The resume shows meaningful overlap, but the missing requirements should be addressed with adjacent experience or targeted evidence."
	default:
		return "The resume has limited overlap with the explicit skills in this posting."
	}
}

// jobRequirement is one requirement the LLM read out of a posting. Aliases are
// the literal résumé surface forms that evidence it; coverage is decided from
// them deterministically, never by asking the model whether the résumé matches.
type jobRequirement struct {
	Label    string   `json:"label"`
	Kind     string   `json:"kind"`
	Required bool     `json:"required"`
	Aliases  []string `json:"aliases"`
}

// normalizedCorpus renders text as a space-padded run of normalized tokens, so
// a needle can be tested with a boundary-safe substring check.
func normalizedCorpus(text string) string {
	words := tokenizeSkillText(text)
	if len(words) == 0 {
		return ""
	}
	return " " + strings.Join(words, " ") + " "
}

// resumeCorpus flattens a résumé mapping into searchable text. Everything the
// candidate wrote counts: a certification requirement is evidenced by the
// certifications section, a degree by education — not by the skills list.
func resumeCorpus(mapping json.RawMessage) string {
	var m struct {
		Summary string `json:"summary"`
		Skills  []struct {
			Name string   `json:"name"`
			Tags []string `json:"tags"`
		} `json:"skills"`
		Experience []struct {
			Company string `json:"company"`
			Role    string `json:"role"`
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"experience"`
		Projects []struct {
			Name    string   `json:"name"`
			Tags    []string `json:"tags"`
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"projects"`
		Education []struct {
			School  string `json:"school"`
			Degree  string `json:"degree"`
			Details string `json:"details"`
		} `json:"education"`
		Certifications []struct {
			Name   string `json:"name"`
			Issuer string `json:"issuer"`
		} `json:"certifications"`
		Awards       []string `json:"awards"`
		Publications []string `json:"publications"`
		Languages    []string `json:"languages"`
	}
	if err := json.Unmarshal(mapping, &m); err != nil {
		return ""
	}
	var b strings.Builder
	add := func(parts ...string) {
		for _, p := range parts {
			if p = strings.TrimSpace(p); p != "" {
				b.WriteString(p)
				b.WriteByte('\n')
			}
		}
	}
	add(m.Summary)
	for _, s := range m.Skills {
		add(s.Name)
		add(s.Tags...)
	}
	for _, e := range m.Experience {
		add(e.Company, e.Role)
		for _, bl := range e.Bullets {
			add(bl.Text)
		}
	}
	for _, p := range m.Projects {
		add(p.Name)
		add(p.Tags...)
		for _, bl := range p.Bullets {
			add(bl.Text)
		}
	}
	for _, e := range m.Education {
		add(e.School, e.Degree, e.Details)
	}
	for _, c := range m.Certifications {
		add(c.Name, c.Issuer)
	}
	add(m.Awards...)
	add(m.Publications...)
	add(m.Languages...)
	return normalizedCorpus(b.String())
}

// scoreJobMatch scores one job against a resume skill set. Title skills
// weigh double: missing a headline requirement hurts more than missing one
// buried in the description. Deterministic — same inputs, same output.
// thinEvidencePrior is how much requirement weight (about three skills) a
// posting needs before a high overlap reads at full strength.
const thinEvidencePrior = 3.0

// dampThinEvidence keeps a high score honest when the posting names only a skill
// or two: matching 1 of 1 detected skills is weak evidence of fit, not a 100%
// match. Scores at or under 50 pass through unchanged, so a gap is never hidden;
// above 50 the excess shrinks by weight/(weight+prior).
func dampThinEvidence(coverage, weight float64) float64 {
	if coverage <= 50 || weight <= 0 {
		return coverage
	}
	return 50 + (coverage-50)*weight/(weight+thinEvidencePrior)
}

func scoreJobMatch(resumeSkills map[string]bool, job JobMatchData) MatchResult {
	titleSkills := extractSkills(job.Title, nil)
	allSkills := extractSkills(job.Department+" "+job.Description, nil)
	for s := range titleSkills {
		allSkills[s] = true
	}

	matched := []string{}
	missing := []string{}
	var matchedWeight, totalWeight float64
	for s := range allSkills {
		w := 1.0
		if titleSkills[s] {
			w = 2.0
		}
		totalWeight += w
		if resumeSkills[s] {
			matchedWeight += w
			matched = append(matched, s)
		} else {
			missing = append(missing, s)
		}
	}
	sort.Strings(matched)
	sort.Strings(missing)
	resumeOnly := make([]string, 0, len(resumeSkills))
	for skill := range resumeSkills {
		if !allSkills[skill] && skillLexicon[skill] {
			resumeOnly = append(resumeOnly, skill)
		}
	}
	sort.Strings(resumeOnly)
	if len(resumeOnly) > 10 {
		resumeOnly = resumeOnly[:10]
	}

	if totalWeight == 0 {
		return MatchResult{
			Score:            0,
			SkillScore:       0,
			MatchedSkills:    matched,
			MissingSkills:    missing,
			ResumeOnlySkills: resumeOnly,
			Verdict:          "Needs review",
			Summary:          "This posting does not expose enough explicit technical requirements for a reliable automated comparison.",
			Confidence:       "low",
			RequirementCount: 0,
			Recommendations: []string{
				"Review the original posting for responsibilities, seniority, and domain expectations.",
				"Tailor the resume summary to the role title and the outcomes the team is hiring for.",
			},
		}
	}
	coverage := 100 * matchedWeight / totalWeight
	score := int(math.Round(dampThinEvidence(coverage, totalWeight)))
	if len(matched) > 0 && score < 5 {
		score = 5
	}
	if score > 100 {
		score = 100
	}

	confidence := "low"
	if len(allSkills) >= 6 {
		confidence = "high"
	} else if len(allSkills) >= 3 {
		confidence = "medium"
	}
	verdict := verdictForScore(score)
	summary := summaryForScore(score)

	recommendations := make([]string, 0, 3)
	if len(matched) > 0 {
		lead := matched
		if len(lead) > 3 {
			lead = lead[:3]
		}
		recommendations = append(recommendations, "Lead with evidence for "+strings.Join(lead, ", ")+" in the summary and strongest experience bullets.")
	}
	if len(missing) > 0 {
		gaps := missing
		if len(gaps) > 3 {
			gaps = gaps[:3]
		}
		recommendations = append(recommendations, "Address "+strings.Join(gaps, ", ")+" with adjacent experience, a focused project, or honest interview preparation.")
	}
	if confidence == "low" {
		recommendations = append(recommendations, "Treat this as a directional score and review the responsibilities manually because few explicit skills were detected.")
	} else if score < 65 {
		recommendations = append(recommendations, "Tailor the resume headline and top bullets before applying; generic positioning will understate the fit.")
	} else {
		recommendations = append(recommendations, "Quantify impact and ownership around the matched skills to turn keyword alignment into credible evidence.")
	}

	return MatchResult{
		Score:            score,
		SkillScore:       score,
		MatchedSkills:    matched,
		MissingSkills:    missing,
		ResumeOnlySkills: resumeOnly,
		Verdict:          verdict,
		Summary:          summary,
		Confidence:       confidence,
		RequirementCount: len(allSkills),
		Recommendations:  recommendations,
	}
}
