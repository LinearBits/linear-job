package jobs

import (
	"math"
	"regexp"
	"sort"
	"strings"
)

var (
	employerSuffixRe = regexp.MustCompile(`(?i)[,.]?\s*\b(inc|incorporated|llc|ltd|limited|gmbh|corp|corporation|co|plc|technologies|labs)\b\.?\s*$`)
	nonAlnumRunRe    = regexp.MustCompile(`[^a-z0-9]+`)
	roleSeniorityRe  = regexp.MustCompile(`(?i)\b(sr\.?|senior|staff|principal|lead|jr\.?|junior|mid|entry|level\s*[0-9]+|i{1,3}|iv|l[3-8])\b`)
)

// normalizeEmployerKey canonicalizes an employer display name for cross-board
// cooldown checks and contact-to-application matching.
func normalizeEmployerKey(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	if s == "" {
		return ""
	}
	for {
		trimmed := strings.TrimSpace(employerSuffixRe.ReplaceAllString(s, ""))
		if trimmed == s {
			break
		}
		s = trimmed
	}
	s = nonAlnumRunRe.ReplaceAllString(s, " ")
	return strings.TrimSpace(s)
}

// normalizeRoleTitleKey strips level prefixes and punctuation so duplicate role
// checks match across slightly reworded ATS postings (e.g. "Senior Backend Engineer" vs "Backend Engineer").
func normalizeRoleTitleKey(title string) string {
	s := strings.ToLower(strings.TrimSpace(title))
	if s == "" {
		return ""
	}
	s = roleSeniorityRe.ReplaceAllString(s, " ")
	s = nonAlnumRunRe.ReplaceAllString(s, " ")
	return strings.TrimSpace(s)
}

func roleTitlesOverlap(a, b string) bool {
	ka := normalizeRoleTitleKey(a)
	kb := normalizeRoleTitleKey(b)
	if ka == "" || kb == "" {
		return false
	}
	if ka == kb || strings.Contains(ka, kb) || strings.Contains(kb, ka) {
		return true
	}
	ta := strings.Fields(ka)
	tb := strings.Fields(kb)
	if len(ta) == 0 || len(tb) == 0 {
		return false
	}
	setB := make(map[string]bool, len(tb))
	for _, tok := range tb {
		if len(tok) >= 2 {
			setB[tok] = true
		}
	}
	shared := 0
	totalA := 0
	for _, tok := range ta {
		if len(tok) < 2 {
			continue
		}
		totalA++
		if setB[tok] {
			shared++
		}
	}
	if totalA == 0 || len(setB) == 0 {
		return false
	}
	minLen := min(totalA, len(setB))
	return shared > 0 && float64(shared)/float64(minLen) >= 0.75
}

func medianFloat64(values []float64) *float64 {
	if len(values) == 0 {
		return nil
	}
	cp := append([]float64(nil), values...)
	sort.Float64s(cp)
	mid := len(cp) / 2
	var m float64
	if len(cp)%2 == 1 {
		m = cp[mid]
	} else {
		m = (cp[mid-1] + cp[mid]) / 2.0
	}
	rounded := math.Round(m*10) / 10
	return &rounded
}

func safeRate(num, den int) float64 {
	if den <= 0 {
		return 0
	}
	return math.Round(float64(num)/float64(den)*1000) / 10
}
