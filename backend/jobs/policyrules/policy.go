package policyrules

import (
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// Policy is what a posting's text says about work authorization.
type Policy struct {
	SponsorshipNo     bool
	SponsorshipYes    bool
	Clearance         bool
	Citizenship       bool
	RelocationOffered bool
}

type category struct {
	any      *regexp.Regexp
	negation *negation
}

type negation struct {
	before, after *regexp.Regexp
}

var (
	requirementNegation = compileNegation(RequirementNegation)
	sponsorNoCategory   = compileCategory(SponsorshipNo, nil)
	sponsorYesCategory  = compileCategory(SponsorshipYes, compileNegation(SponsorshipYesNegation))
	clearanceCategory   = compileCategory(Clearance, requirementNegation)
	citizenshipCategory = compileCategory(Citizenship, requirementNegation)
	relocationCategory  = compileCategory(RelocationOffered, requirementNegation)
	citizenshipRules    = compileRules(Citizenship)
)

func compile(pattern string) *regexp.Regexp {
	return regexp.MustCompile("(?i)" + pattern)
}

func compileNegation(n Negation) *negation {
	out := &negation{}
	if n.Before != "" {
		out.before = compile(n.Before)
	}
	if n.After != "" {
		out.after = compile(n.After)
	}
	return out
}

func compileCategory(rules []Rule, neg *negation) category {
	parts := make([]string, len(rules))
	for i, rule := range rules {
		parts[i] = "(?:" + rule.Pattern + ")"
	}
	return category{any: compile(strings.Join(parts, "|")), negation: neg}
}

type compiledRule struct {
	region string
	re     *regexp.Regexp
}

func compileRules(rules []Rule) []compiledRule {
	out := make([]compiledRule, len(rules))
	for i, rule := range rules {
		out[i] = compiledRule{region: rule.Region, re: compile(rule.Pattern)}
	}
	return out
}

func (c category) match(text string) bool {
	if c.negation == nil {
		return c.any.MatchString(text)
	}
	for _, m := range c.any.FindAllStringIndex(text, -1) {
		if !c.negation.negates(text, m[0], m[1]) {
			return true
		}
	}
	return false
}

// negates reports whether the words around text[start:end], within
// NegationWindow and the same sentence and line, cancel it.
func (n *negation) negates(text string, start, end int) bool {
	from := max(0, start-NegationWindow)
	for from < start && !utf8.RuneStart(text[from]) {
		from++
	}
	to := min(len(text), end+NegationWindow)
	for to < len(text) && !utf8.RuneStart(text[to]) {
		to--
	}
	before, after := text[from:start], text[end:to]
	if i := strings.LastIndexAny(before, NegationStops); i >= 0 {
		before = before[i+1:]
	}
	if i := strings.IndexAny(after, NegationStops); i >= 0 {
		after = after[:i]
	}
	return (n.before != nil && n.before.MatchString(before)) || (n.after != nil && n.after.MatchString(after))
}

// Classify reads every policy category from posting text.
func Classify(text string) Policy {
	return Policy{
		SponsorshipNo:     sponsorNoCategory.match(text),
		SponsorshipYes:    sponsorYesCategory.match(text),
		Clearance:         clearanceCategory.match(text),
		Citizenship:       citizenshipCategory.match(text),
		RelocationOffered: relocationCategory.match(text),
	}
}

// Sponsorship applies the precedence: "no" for a no-sponsorship signal or a
// clearance or citizenship requirement, "yes" for a sponsorship offer, ""
// when the text says neither.
func (p Policy) Sponsorship() string {
	switch {
	case p.SponsorshipNo || p.Clearance || p.Citizenship:
		return "no"
	case p.SponsorshipYes:
		return "yes"
	default:
		return ""
	}
}

// Restrictions reports clearance and citizenship requirements.
func Restrictions(text string) (clearance, citizenship bool) {
	return clearanceCategory.match(text), citizenshipCategory.match(text)
}

// CitizenshipRegions lists, once each, the regions (us, uk, au, ca) whose
// citizenship the text requires, or just "any" when it names no country.
func CitizenshipRegions(text string) []string {
	var out []string
	for _, rule := range citizenshipRules {
		if slices.Contains(out, rule.region) {
			continue
		}
		for _, m := range rule.re.FindAllStringIndex(text, -1) {
			if !requirementNegation.negates(text, m[0], m[1]) {
				out = append(out, rule.region)
				break
			}
		}
	}
	if len(out) > 1 {
		out = slices.DeleteFunc(out, func(region string) bool { return region == "any" })
	}
	return out
}

// Requirement codes, as ingest stores them in jobtrace_jobs.work_restrictions.
const (
	RequirementClearance         = "clearance"
	RequirementCitizenshipPrefix = "citizenship:"
)

// RequirementCodes are the clearance and citizenship requirements text
// states: "clearance" and "citizenship:<region>" per CitizenshipRegions.
func RequirementCodes(text string) []string {
	clearance, _ := Restrictions(text)
	var out []string
	if clearance {
		out = append(out, RequirementClearance)
	}
	for _, region := range CitizenshipRegions(text) {
		out = append(out, RequirementCitizenshipPrefix+region)
	}
	return out
}

var regionCountryCodes = map[string]string{"us": "US", "uk": "GB", "au": "AU", "ca": "CA"}

// RegionCountryCode is the ISO country code of a rule region ("uk" → "GB"),
// or "" for "any", which stands for the job's own country.
func RegionCountryCode(region string) string {
	return regionCountryCodes[region]
}
