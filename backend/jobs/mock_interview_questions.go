package jobs

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"

	learnresume "github.com/LinearBits/linear-bits/shared/resumekit"
)

// jobSkillsQuestion asks about the skills the posting names, or nil when the
// description names none the skill lexicon recognises.
func jobSkillsQuestion(mapping json.RawMessage, title, description string) *learnresume.InterviewQuestion {
	if strings.TrimSpace(description) == "" {
		return nil
	}
	match := evaluateJobMatch(mapping, JobMatchData{Title: title, Description: description})
	skills := make([]string, 0, 3)
	for _, s := range append(append([]string{}, match.MatchedSkills...), match.MissingSkills...) {
		if s = strings.TrimSpace(s); s != "" && !containsFold(skills, s) {
			skills = append(skills, postingSpelling(description, s))
		}
		if len(skills) == 3 {
			break
		}
	}
	if len(skills) == 0 {
		return nil
	}
	return &learnresume.InterviewQuestion{
		Category: "technical",
		Question: "This role calls for " + strings.Join(skills, ", ") +
			". Pick the one you have used most: what did you build with it, and what was the hardest problem you hit?",
		Rationale:    "Built from the skills the job description asks for.",
		StarGuidance: "Name the system, your part in it, one hard problem and how you solved it, and a measurable result.",
	}
}

var metricCueRe = regexp.MustCompile(`(?i)\b(?:reduced|increased|optimized|migrated|architected|scaled|latency|throughput|%|\bms\b|rps|users|concurrency|pipeline)\b`)

// resumeClaimProbe extracts concrete claims from the candidate's resume experience bullets
// and turns them into a targeted architectural deep-dive question.
func resumeClaimProbe(mapping json.RawMessage) *learnresume.InterviewQuestion {
	if len(mapping) == 0 {
		return nil
	}
	var doc struct {
		Experience []struct {
			Company string `json:"company"`
			Role    string `json:"role"`
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"experience"`
		Projects []struct {
			Name    string `json:"name"`
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"projects"`
	}
	if err := json.Unmarshal(mapping, &doc); err != nil {
		return nil
	}
	for _, exp := range doc.Experience {
		for _, b := range exp.Bullets {
			text := strings.TrimSpace(b.Text)
			if len(text) >= 25 && len(text) <= 200 && metricCueRe.MatchString(text) {
				companyClause := ""
				if exp.Company != "" {
					companyClause = " at " + exp.Company
				}
				return &learnresume.InterviewQuestion{
					Category:     "technical",
					Question:     fmt.Sprintf("In your experience%s, you noted: %q. Walk me through the system architecture, the technical tradeoffs you evaluated, and what would fail under 10x traffic.", companyClause, text),
					Rationale:    "Direct probe grounded in the architectural claims and impact metrics from your résumé.",
					StarGuidance: "Break down the initial bottleneck, the alternative approaches you considered, why you chose this design, and how you verified stability.",
				}
			}
		}
	}
	for _, proj := range doc.Projects {
		for _, b := range proj.Bullets {
			text := strings.TrimSpace(b.Text)
			if len(text) >= 25 && len(text) <= 200 && metricCueRe.MatchString(text) {
				projClause := ""
				if proj.Name != "" {
					projClause = " on " + proj.Name
				}
				return &learnresume.InterviewQuestion{
					Category:     "technical",
					Question:     fmt.Sprintf("Regarding your project work%s (%q): what was the core technical complexity, what failed in production or testing, and how did you resolve it?", projClause, text),
					Rationale:    "Direct probe grounded in your project highlights.",
					StarGuidance: "Focus on technical failure modes, root-cause investigation, and edge-case handling.",
				}
			}
		}
	}
	return nil
}

// postingSpelling returns skill as the posting writes it ("PostgreSQL", not the
// lexicon's "postgresql"), or skill unchanged when it does not appear verbatim.
func postingSpelling(description, skill string) string {
	lower := strings.ToLower(description)
	if len(lower) != len(description) {
		return skill
	}
	if i := strings.Index(lower, strings.ToLower(skill)); i >= 0 {
		return description[i : i+len(skill)]
	}
	return skill
}

// summarizeMockInterview scores a finished session as the mean of its turns
// and lifts strengths from the best answers and gaps from the weakest. It
// returns a nil score while any question is unanswered.
func summarizeMockInterview(turns []MockInterviewTurn) (*int, MockInterviewSummary) {
	summary := MockInterviewSummary{Strengths: []string{}, Improve: []string{}}
	if len(turns) == 0 {
		return nil, summary
	}
	scored := make([]MockInterviewTurn, 0, len(turns))
	total := 0
	for _, t := range turns {
		if t.AnsweredAt == nil || t.Score == nil || t.Feedback == nil {
			return nil, summary
		}
		total += *t.Score
		scored = append(scored, t)
	}
	score := (total + len(scored)/2) / len(scored)
	sort.SliceStable(scored, func(i, j int) bool { return *scored[i].Score > *scored[j].Score })
	summary.Strengths = collectDistinct(scored, func(t MockInterviewTurn) []string { return t.Feedback.Strengths })
	for i, j := 0, len(scored)-1; i < j; i, j = i+1, j-1 {
		scored[i], scored[j] = scored[j], scored[i]
	}
	summary.Improve = collectDistinct(scored, func(t MockInterviewTurn) []string { return t.Feedback.Gaps })
	return &score, summary
}

func collectDistinct(turns []MockInterviewTurn, pick func(MockInterviewTurn) []string) []string {
	out := make([]string, 0, maxMockSummaryItems)
	seen := map[string]bool{}
	for _, t := range turns {
		for _, item := range pick(t) {
			item = strings.TrimSpace(item)
			key := strings.ToLower(item)
			if item == "" || seen[key] {
				continue
			}
			seen[key] = true
			out = append(out, item)
			if len(out) == maxMockSummaryItems {
				return out
			}
		}
	}
	return out
}
