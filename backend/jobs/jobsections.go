package jobs

// Deterministic job-description structuring.
//
// This is a Go port of the client-side cascade in
// web/apps/jobs/shell/jobs/data/jobDigest.ts: the same ordered heading rules, the
// same bullet detection, the same "does this line read like a requirement"
// test, so requirement-level matching needs no model call.
//
// The port is deliberate about staying in sync: the rule order below mirrors
// HEADING_RULES exactly, including the subtlety that nice-to-have is tested
// before requirements ("preferred qualifications" contains "qualification") and
// that ignored sections are matched so their bullets don't spill into whichever
// bucket preceded them.
//
// Requirements carry the {Label, Kind, Required, Aliases} shape
// buildRequirementVerdicts consumes, and every kind assigned here is one of
// eight: skill, experience, education, certification, domain, leadership,
// clearance or other.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"regexp"
	"strings"
	"time"
)

type sectionBucket int

const (
	bucketNone sectionBucket = iota
	bucketIgnore
	bucketResponsibilities
	bucketRequirements
	bucketNiceToHave
)

// headingRules mirrors HEADING_RULES in jobDigest.ts. Order is load-bearing.
var headingRules = []struct {
	bucket sectionBucket
	re     *regexp.Regexp
}{
	{bucketIgnore, regexp.MustCompile(`(?i)\b(benefits?|perks|what we offer|why (join|you'?ll love)|compensation|our offer|about (us|the company|the team|company|our)|who we are|our mission|equal opportunity|eeo)\b`)},
	{bucketNiceToHave, regexp.MustCompile(`(?i)\b(nice[- ]to[- ]haves?|bonus(es)?|preferred|pluses|great to have|good to have|even better|it'?s a plus|extra credit)\b`)},
	{bucketRequirements, regexp.MustCompile(`(?i)\b(requirements?|qualifications?|what we'?re looking for|what we look for|who you are|about you|you('?ll| will) (have|need|bring)|you have|you bring|what you bring|must[- ]haves?|minimum|basic qualifications?|the ideal candidate|skills? (and|&) experience|experience (required|we'?d)|we'?d love)\b`)},
	{bucketResponsibilities, regexp.MustCompile(`(?i)\b(responsibilit|what you'?ll do|what you will do|what you'?ll be doing|what you will be doing|the role|role overview|day[- ]to[- ]day|in this role|your impact|about the role|key duties|the opportunity|what you'?ll own)\b`)},
}

var (
	bulletRe      = regexp.MustCompile(`^\s*([-–—•‣◦*·▪]|\d+[.)])\s+`)
	endsWithColon = regexp.MustCompile(`:\s*$`)
	whitespaceRe  = regexp.MustCompile(`\s+`)
	trailingPunct = regexp.MustCompile(`[;:,]\s*$`)

	// requirementCueRe mirrors looksLikeRequirement in jobDigest.ts — used to
	// bucket bullets that appear before any heading.
	requirementCueRe = regexp.MustCompile(`(?i)\b(\d+\+?\s*years|experience (with|in|of)|proficien|strong (background|understanding|knowledge)|degree|bs/ms|b\.s\.|m\.s\.|bachelor|master|familiar(ity)? with|expertise|track record|ability to|solid understanding|deep (knowledge|understanding))\b`)

	// Kind classifiers. Order of application matters: a bullet naming both a
	// degree and a skill is an education requirement first.
	yearsRe   = regexp.MustCompile(`(?i)\b\d{1,2}\+?\s*(\+\s*)?years?\b`)
	degreeRe  = regexp.MustCompile(`(?i)\b(bachelor|master|phd|ph\.d|doctorate|b\.?s\.?|m\.?s\.?|bs/ms|degree in|undergraduate|graduate degree)\b`)
	certRe    = regexp.MustCompile(`(?i)\b(certifi(ed|cation)|aws certified|pmp|cissp|cpa|scrum master|licence|license)\b`)
	clearRe   = regexp.MustCompile(`(?i)\b(security clearance|clearance|ts/sci|public trust|right to work|work authorization|visa sponsorship)\b`)
	leaderRe  = regexp.MustCompile(`(?i)\b(lead|leading|mentor|manage|management|stakeholder|cross[- ]functional|own(ership)? of|drive)\b`)
	domainRe  = regexp.MustCompile(`(?i)\b(fintech|healthcare|e[- ]?commerce|saas|b2b|b2c|gaming|logistics|insurance|banking|domain)\b`)
	maxJobReq = 24
)

// maxSectionBullets caps each bucket the way MAX_BULLETS_PER_SECTION does.
const (
	maxSectionBullets = 12
	maxBulletChars    = 220
	minBulletChars    = 3
	maxHeadingChars   = 80
)

// JobSections is the structured form of a posting's description.
type JobSections struct {
	Responsibilities []string `json:"responsibilities"`
	Requirements     []string `json:"requirements"`
	NiceToHave       []string `json:"niceToHave"`
}

func headingBucket(line string) sectionBucket {
	if len(line) > maxHeadingChars {
		return bucketNone
	}
	for _, rule := range headingRules {
		if rule.re.MatchString(line) {
			return rule.bucket
		}
	}
	// A short colon-terminated line is a heading for a section we don't know.
	// Bucket it as ignore so its bullets aren't misfiled under the previous one.
	if endsWithColon.MatchString(line) && len(strings.Fields(line)) <= 8 {
		return bucketIgnore
	}
	return bucketNone
}

func cleanBullet(text string) string {
	trimmed := strings.TrimSpace(trailingPunct.ReplaceAllString(whitespaceRe.ReplaceAllString(text, " "), ""))
	clamped := clampLen(trimmed, maxBulletChars)
	if clamped == trimmed {
		return trimmed
	}
	return strings.TrimRight(clamped, " ") + "…"
}

func appendUnique(list []string, value string) []string {
	v := cleanBullet(value)
	if len(v) < minBulletChars || len(list) >= maxSectionBullets {
		return list
	}
	lower := strings.ToLower(v)
	for _, existing := range list {
		if strings.ToLower(existing) == lower {
			return list
		}
	}
	return append(list, v)
}

// buildJobSections parses a plain-text description into buckets. The backend
// already flattens source HTML to text (block tags to newlines, <li> to "- "),
// so this keys off blank-line paragraphs, headings, and bullet markers.
func buildJobSections(description string) JobSections {
	var out JobSections
	current := bucketNone

	for _, raw := range strings.Split(strings.ReplaceAll(description, "\r\n", "\n"), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}

		if bulletRe.MatchString(line) {
			body := strings.TrimSpace(bulletRe.ReplaceAllString(line, ""))
			if body == "" {
				continue
			}
			target := current
			if target == bucketNone {
				if requirementCueRe.MatchString(body) {
					target = bucketRequirements
				} else {
					target = bucketResponsibilities
				}
			}
			switch target {
			case bucketResponsibilities:
				out.Responsibilities = appendUnique(out.Responsibilities, body)
			case bucketRequirements:
				out.Requirements = appendUnique(out.Requirements, body)
			case bucketNiceToHave:
				out.NiceToHave = appendUnique(out.NiceToHave, body)
			}
			continue
		}

		if b := headingBucket(line); b != bucketNone {
			current = b
		}
	}

	return out
}

// requirementKindFor classifies a requirement bullet into one of the eight
// requirement kinds. Anything unclassified is "other" rather
// than dropped — a requirement the résumé cannot evidence still belongs on the
// checklist, it just reads as a gap under its own label.
func requirementKindFor(text string, aliases []string) string {
	switch {
	case degreeRe.MatchString(text):
		return "education"
	case certRe.MatchString(text):
		return "certification"
	case clearRe.MatchString(text):
		return "clearance"
	case yearsRe.MatchString(text):
		return "experience"
	case len(aliases) > 0:
		return "skill"
	case leaderRe.MatchString(text):
		return "leadership"
	case domainRe.MatchString(text):
		return "domain"
	default:
		return "other"
	}
}

// skillAliasesIn returns the canonical lexicon tokens named by a bullet. These
// become the literal surface forms requirementEvidence searches for, which is
// why they are canonical: the résumé corpus is normalized the same way, so
// "Golang" in the posting and "Go" in the résumé both reduce to "go".
func skillAliasesIn(text string) []string {
	words := tokenizeSkillText(text)
	seen := make(map[string]bool, len(words))
	out := make([]string, 0, 4)
	for _, w := range words {
		token := normalizeSkillToken(w)
		if token == "" || seen[token] || !skillLexicon[token] {
			continue
		}
		// Short ambiguous tokens ("go", "r", "c") only count with skill context,
		// mirroring how extractSkills guards them.
		if ambiguousShortSkills[token] {
			continue
		}
		seen[token] = true
		out = append(out, token)
	}
	return out
}

// extractJobRequirements derives a requirement list from the posting text alone.
// Must-haves come from the requirements bucket; nice-to-haves are included as
// optional so the checklist shows what would strengthen an application without
// counting their absence as a gap.
func extractJobRequirements(description string) []jobRequirement {
	sections := buildJobSections(description)
	out := make([]jobRequirement, 0, maxJobReq)
	seen := make(map[string]bool, maxJobReq)

	add := func(label string, required bool) {
		label = strings.TrimSpace(label)
		if label == "" || len(out) >= maxJobReq {
			return
		}
		key := strings.ToLower(label)
		if seen[key] {
			return
		}
		seen[key] = true
		aliases := skillAliasesIn(label)
		out = append(out, jobRequirement{
			Label:    label,
			Kind:     requirementKindFor(label, aliases),
			Required: required,
			Aliases:  aliases,
		})
	}

	for _, r := range sections.Requirements {
		add(r, true)
	}
	for _, r := range sections.NiceToHave {
		add(r, false)
	}
	return out
}

var sharedJobRequirementsCache = newTTLCache[[]jobRequirement](2*time.Hour, 2048)

// extractJobRequirementsCached wraps extractJobRequirements with an in-memory TTL cache keyed
// by SHA-256 of the job description. This ensures ATS scoring, Match evaluation, AI Apply
// tailoring, and Interview Studio all share identical extracted requirements without re-parsing.
func extractJobRequirementsCached(description string) []jobRequirement {
	trimmed := strings.TrimSpace(description)
	if trimmed == "" {
		return nil
	}
	hash := sha256.Sum256([]byte(trimmed))
	key := hex.EncodeToString(hash[:])
	reqs, err := sharedJobRequirementsCache.loadContext(context.Background(), key, func(context.Context) ([]jobRequirement, error) {
		return extractJobRequirements(trimmed), nil
	})
	if err != nil {
		return extractJobRequirements(trimmed)
	}
	return reqs
}
