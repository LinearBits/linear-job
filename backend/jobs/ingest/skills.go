package ingest

// SkillsExtractorFunc derives canonical skill tokens for a posting at upsert time.
type SkillsExtractorFunc func(title, department, description string, tags []string) []string

// skillsExtractor is set by the parent jobs package (via SetSkillsExtractor) so
// ingest can persist skills without importing the lexicon scorer (which would
// create an import cycle).
var skillsExtractor SkillsExtractorFunc

// SetSkillsExtractor registers the skill extractor used during upsert.
func SetSkillsExtractor(fn SkillsExtractorFunc) {
	skillsExtractor = fn
}

func skillsForRawJob(rj RawJob) []string {
	if skillsExtractor == nil {
		return nil
	}
	return skillsExtractor(rj.Title, rj.Department, rj.Description, rj.Tags)
}
