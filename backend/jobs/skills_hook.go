package jobs

import (
	"sort"

	"github.com/LinearBits/linear-job/jobs/ingest"
)

func init() {
	ingest.SetSkillsExtractor(SkillsForJob)
}

// SkillsForJob returns sorted canonical lexicon skill tokens for a posting.
// Title, department, description, and feed tags are all mined.
func SkillsForJob(title, department, description string, tags []string) []string {
	set := extractSkills(title, nil)
	extractSkills(department+" "+description, set)
	for _, tag := range tags {
		extractSkills(tag, set)
		if canon := normalizeSkillToken(tag); canon != "" && skillLexicon[canon] {
			set[canon] = true
		}
	}
	out := make([]string, 0, len(set))
	for skill := range set {
		out = append(out, skill)
	}
	sort.Strings(out)
	return out
}
