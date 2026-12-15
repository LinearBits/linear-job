package jobs

import (
	"strings"
	"unicode"
)

// titleSynonymGroups are job titles a search for any one of them should also
// find. Each entry is lower case, words separated by single spaces.
var titleSynonymGroups = [][]string{
	{"software engineer", "software developer", "swe", "sde", "programmer"},
	{"frontend engineer", "front end engineer", "frontend developer", "front end developer", "ui engineer"},
	{"backend engineer", "back end engineer", "backend developer", "back end developer"},
	{"full stack engineer", "fullstack engineer", "full stack developer", "fullstack developer"},
	{"site reliability engineer", "sre", "devops engineer", "platform engineer"},
	{"machine learning engineer", "ml engineer", "ai engineer"},
	{"data engineer", "analytics engineer", "etl developer"},
	{"qa engineer", "quality assurance engineer", "test engineer", "sdet", "software engineer in test"},
	{"mobile engineer", "mobile developer", "app developer"},
	{"ios engineer", "ios developer"},
	{"android engineer", "android developer"},
	{"security engineer", "application security engineer", "appsec engineer", "cybersecurity engineer"},
	{"solutions architect", "solution architect"},
	{"engineering manager", "software engineering manager", "development manager"},
	{"product designer", "ux designer", "ui ux designer", "ux ui designer"},
}

// titleSeniorityPrefixes may lead a title search and carry over to its
// synonyms ("senior swe" also finds "senior software engineer").
var titleSeniorityPrefixes = map[string]bool{
	"junior": true, "jr": true, "mid": true, "senior": true, "sr": true,
	"staff": true, "principal": true, "lead": true, "head": true, "chief": true,
}

var titleSynonymIndex = func() map[string][]string {
	index := map[string][]string{}
	for _, group := range titleSynonymGroups {
		for _, title := range group {
			index[title] = group
		}
	}
	return index
}()

// normalizeTitleSynonymQuery lower-cases q and reduces it to words split by single
// spaces; hyphens, slashes and other punctuation separate words.
func normalizeTitleSynonymQuery(q string) string {
	return strings.Join(strings.FieldsFunc(strings.ToLower(q), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	}), " ")
}

// titleSynonyms lists the other titles a search for q should find: q (with
// at most one seniority word in front) must be exactly one known title.
func titleSynonyms(q string) []string {
	words := strings.Fields(normalizeTitleSynonymQuery(q))
	if len(words) == 0 || len(words) > 6 {
		return nil
	}
	prefix := ""
	if len(words) > 1 && titleSeniorityPrefixes[words[0]] {
		prefix, words = words[0]+" ", words[1:]
	}
	base := strings.Join(words, " ")
	group := titleSynonymIndex[base]
	out := make([]string, 0, len(group))
	for _, title := range group {
		if title != base {
			out = append(out, prefix+title)
		}
	}
	return out
}

// titleSynonymQuery is titleSynonyms as a websearch_to_tsquery string, each
// synonym a quoted phrase joined by or (” = none).
func titleSynonymQuery(q string) string {
	synonyms := titleSynonyms(q)
	if len(synonyms) == 0 {
		return ""
	}
	parts := make([]string, len(synonyms))
	for i, s := range synonyms {
		parts[i] = `"` + s + `"`
	}
	return strings.Join(parts, " or ")
}
