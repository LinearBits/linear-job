package policyrules

import (
	"regexp"
	"slices"
	"strings"
)

// HealthInput is what the posting-health and scam rules read.
type HealthInput struct {
	Company     string
	Description string
	// FullText is true when Description is the whole posting, not a feed's
	// summary; only then do pay and thin-scope rules apply.
	FullText     bool
	PayDisclosed bool
}

type compiledHealth struct {
	HealthRule
	re *regexp.Regexp
}

type compiledScam struct {
	ScamRule
	re, unless *regexp.Regexp
}

var (
	healthRules   = compileHealth()
	scamRules     = compileScam()
	scamSplit     = regexp.MustCompile(ScamSentenceSplit)
	scamWarning   = compile(ScamWarning)
	flagWeights   = weights()
	knownFlagList = knownFlags()
)

func compileHealth() []compiledHealth {
	out := make([]compiledHealth, len(Health))
	for i, rule := range Health {
		out[i] = compiledHealth{HealthRule: rule}
		if rule.Pattern != "" {
			out[i].re = compile(rule.Pattern)
		}
	}
	return out
}

func compileScam() []compiledScam {
	out := make([]compiledScam, len(Scam))
	for i, rule := range Scam {
		out[i] = compiledScam{ScamRule: rule, re: compile(rule.Pattern)}
		if rule.Unless != "" {
			out[i].unless = compile(rule.Unless)
		}
	}
	return out
}

func weights() map[string]int {
	out := map[string]int{}
	for _, rule := range Health {
		out[rule.Code] = rule.Weight
	}
	for _, rule := range Scam {
		out[rule.Code] = rule.Weight
	}
	return out
}

func knownFlags() []string {
	out := make([]string, 0, len(Health)+len(Scam)+1)
	for _, rule := range Health {
		out = append(out, rule.Code)
	}
	for _, rule := range Scam {
		out = append(out, rule.Code)
	}
	return append(out, FlagUserReported)
}

// RiskFlags returns the posting-health and scam flags the text raises, in
// table order.
func RiskFlags(in HealthInput) []string {
	flags := HealthFlags(in)
	return append(flags, ScamFlags(in.Description)...)
}

// HealthFlags applies the posting-health table.
func HealthFlags(in HealthInput) []string {
	var flags []string
	description := strings.TrimSpace(in.Description)
	for _, rule := range healthRules {
		if rule.Full && !in.FullText {
			continue
		}
		hit := false
		switch rule.Scope {
		case "pay":
			hit = !in.PayDisclosed && description != ""
		case "head":
			hit = rule.re.MatchString(head(description))
		case "company":
			hit = rule.re.MatchString(in.Company + " " + description)
		default:
			hit = rule.re.MatchString(description)
		}
		if !hit && rule.ThinBelowWords > 0 && in.FullText && description != "" {
			hit = len(strings.Fields(description)) < rule.ThinBelowWords
		}
		if hit {
			flags = append(flags, rule.Code)
		}
	}
	return flags
}

func head(text string) string {
	count := 0
	for i := range text {
		if count == HeadChars {
			return text[:i]
		}
		count++
	}
	return text
}

// ScamFlags applies the scam table sentence by sentence, skipping sentences
// that warn about scams.
func ScamFlags(description string) []string {
	if strings.TrimSpace(description) == "" {
		return nil
	}
	var sentences []string
	for _, s := range scamSplit.Split(description, -1) {
		if s = strings.TrimSpace(s); s != "" && !scamWarning.MatchString(s) {
			sentences = append(sentences, s)
		}
	}
	var flags []string
	for _, rule := range scamRules {
		for _, s := range sentences {
			if rule.re.MatchString(s) && (rule.unless == nil || !rule.unless.MatchString(s)) {
				flags = append(flags, rule.Code)
				break
			}
		}
	}
	return flags
}

// FlagScore sums the weights of known flags, counting each once.
func FlagScore(flags []string) int {
	total := 0
	seen := map[string]bool{}
	for _, flag := range flags {
		if !seen[flag] {
			seen[flag] = true
			total += flagWeights[flag]
		}
	}
	return total
}

// ReportScore is what distinct reporters add to a ghost score: nothing until
// ReportedFlagThreshold members have reported the posting, so no one member
// moves it for everyone; then each reporter's reason weight, capped at
// ReportScoreCap.
func ReportScore(reporters map[string]int) int {
	total, count := 0, 0
	for reason, n := range reporters {
		total += ReportReasons[reason] * n
		count += n
	}
	if count < ReportedFlagThreshold {
		return 0
	}
	return min(total, ReportScoreCap)
}

// KnownFlag reports whether flag is one the tables can raise.
func KnownFlag(flag string) bool {
	return slices.Contains(knownFlagList, flag)
}
