package jobs

import (
	"strings"
	"unicode/utf8"
)

func validExactAnswerKey(answer Answer) (string, bool) {
	key := savedQuestionKey(answer.Question)
	return key, key != "" && strings.TrimSpace(answer.Answer) != "" && !hasUnresolvedTemplateFields(answer.Answer)
}

func indexExactAnswers(answers []Answer) map[string]string {
	index := make(map[string]string, len(answers))
	for _, answer := range answers {
		key, valid := validExactAnswerKey(answer)
		if !valid {
			continue
		}
		if _, found := index[key]; !found {
			index[key] = answer.Answer
		}
	}
	return index
}

// libraryReusable is whether a saved answer to the question may fill other
// forms. A signature or declaration never does, and motivation text stays with
// the employer it was written for; a choice between a form's own options is
// not such text.
func libraryReusable(q aiQuestion) bool {
	return savedQuestionKey(q.Label) != "" && !q.thisJobOnly &&
		!signatureRe.MatchString(q.Label) && !certificationRe.MatchString(q.Label) &&
		(len(q.Options) > 0 || !jobSpecificQuestion(q.Label))
}

func exactAnswerFromIndex(q aiQuestion, index map[string]string) (string, bool) {
	if !libraryReusable(q) {
		return "", false
	}
	answer, found := index[savedQuestionKey(q.Label)]
	return answer, found
}

type indexedAnswer struct {
	normalized string
	words      map[string]bool
	answer     string
}

type answerLibraryIndex struct {
	exact   map[string]string
	entries []indexedAnswer
}

func indexAnswerLibrary(answers []Answer) answerLibraryIndex {
	idx := answerLibraryIndex{
		exact:   make(map[string]string, len(answers)),
		entries: make([]indexedAnswer, 0, len(answers)),
	}
	for _, a := range answers {
		candidate, valid := validExactAnswerKey(a)
		if !valid {
			continue
		}
		if _, found := idx.exact[candidate]; !found {
			idx.exact[candidate] = a.Answer
		}
		idx.entries = append(idx.entries, indexedAnswer{
			normalized: candidate,
			words:      wordSet(candidate),
			answer:     a.Answer,
		})
	}
	return idx
}

func (idx answerLibraryIndex) lookup(q aiQuestion) (string, bool) {
	if signatureRe.MatchString(q.Label) || certificationRe.MatchString(q.Label) {
		return "", false
	}
	target := savedQuestionKey(q.Label)
	if target == "" {
		return "", false
	}
	if exact, found := idx.exact[target]; found {
		return exact, true
	}
	if neverDraft(q.Label) || personalYesNoQuestion(q.Label) || jobSpecificQuestion(q.Label) {
		return "", false
	}
	targetWords := wordSet(target)
	best, bestScore := "", 0.0
	for _, entry := range idx.entries {
		score := jaccard(targetWords, entry.words)
		if utf8.RuneCountInString(entry.normalized) >= 12 && (strings.Contains(target, entry.normalized) || strings.Contains(entry.normalized, target)) {
			score = max(score, 0.8)
		}
		if score > bestScore {
			best, bestScore = entry.answer, score
		}
	}
	if bestScore >= 0.6 {
		return best, true
	}
	return "", false
}

// answerFromLibrary matches a question against the candidate's saved answers.
func answerFromLibrary(q aiQuestion, answers []Answer) (string, bool) {
	return indexAnswerLibrary(answers).lookup(q)
}

func wordSet(s string) map[string]bool {
	out := map[string]bool{}
	for _, w := range strings.Fields(s) {
		if len(w) > 2 {
			out[w] = true
		}
	}
	return out
}

func jaccard(a, b map[string]bool) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	inter := 0
	for w := range a {
		if b[w] {
			inter++
		}
	}
	return float64(inter) / float64(len(a)+len(b)-inter)
}
