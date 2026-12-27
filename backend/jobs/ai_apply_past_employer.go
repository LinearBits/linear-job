package jobs

import (
	"encoding/json"
	"regexp"
	"slices"
)

// pastEmployerQuestionRe matches a question that asks only whether the
// candidate has worked for this employer. A longer label may ask something
// else as well ("...or are you related to an employee?"), so it must match whole.
var pastEmployerQuestionRe = regexp.MustCompile(`^(?:have you (?:ever |previously )*(?:been (?:previously )?employed (?:by|at|with)|worked (?:for|at)) (.+?)|are you a current or former employee of (.+?)|(?:have you (?:ever |previously )*worked|did you ever work) here)(?: or any of (?:its|our) (?:subsidiaries|affiliates|subsidiaries or affiliates|affiliates or subsidiaries))?(?: before| previously| in the past)?$`)

// thisEmployerPhrases are the ways a form names its own company without a name.
var thisEmployerPhrases = []string{"us", "our company", "this company", "our organization", "this organization", "the company"}

// pastEmployerAnswer answers "Yes" when the résumé going out with the
// application lists this employer. It never answers "No": a résumé may leave a
// job out, so a missing employer stays a question for the candidate.
func pastEmployerAnswer(q aiQuestion, company string, resumeMapping json.RawMessage) (string, bool) {
	match := pastEmployerQuestionRe.FindStringSubmatch(normalizeQuestion(q.Label))
	employer := legalEmployerKey(company)
	if match == nil || employer == "" || len(resumeMapping) == 0 {
		return "", false
	}
	if named := match[1] + match[2]; named != "" && legalEmployerKey(named) != employer {
		if !slices.Contains(thisEmployerPhrases, named) {
			return "", false
		}
	}
	var resume struct {
		Experience []struct {
			Company string `json:"company"`
		} `json:"experience"`
	}
	if json.Unmarshal(resumeMapping, &resume) != nil {
		return "", false
	}
	for _, job := range resume.Experience {
		if legalEmployerKey(job.Company) == employer {
			return "Yes", true
		}
	}
	return "", false
}

var legalEndingRe = regexp.MustCompile(` (?:inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|plc)$`)

// legalEmployerKey compares company names without case, punctuation or a legal
// ending. Unlike normalizeEmployerKey it keeps "Labs" and "Technologies":
// Nimbus Labs and Nimbus may be two employers, and this answer is a statement of fact.
func legalEmployerKey(name string) string {
	return legalEndingRe.ReplaceAllString(normalizeQuestion(name), "")
}
