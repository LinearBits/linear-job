package resume

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
)

// ── font names ──────────────────────────────────────────────────────────────

var (
	fontSubsetPrefixRe = regexp.MustCompile(`^[A-Z]{6}\+`)
	fontStyleSuffixRe  = regexp.MustCompile(`(?i)(bolditalic|boldoblique|semibold|demibold|extrabold|bold|italic|oblique|regular|light|medium|black|heavy|condensed|book)+$`)
	fontPSSuffixRe     = regexp.MustCompile(`(PSMT|PS|MT)$`)
)

// cleanFontName turns a PDF BaseFont or a Word font name into the family a
// person would pick: "ABCDEF+TimesNewRomanPS-BoldMT" → "Times New Roman".
func cleanFontName(raw string) string {
	name := strings.TrimSpace(raw)
	name = fontSubsetPrefixRe.ReplaceAllString(name, "")
	if name == "" {
		return ""
	}
	// Word names are already families ("Calibri Light" stays as written).
	if strings.Contains(name, " ") && !strings.ContainsAny(name, ",-") {
		return cleanFontString(name)
	}
	if i := strings.IndexAny(name, ",-"); i > 0 {
		name = name[:i]
	}
	if len(name) > 4 {
		name = fontPSSuffixRe.ReplaceAllString(name, "")
	}
	if stripped := fontStyleSuffixRe.ReplaceAllString(name, ""); len(stripped) >= 3 {
		name = stripped
	}
	// Split camel case: "LiberationSerif" → "Liberation Serif".
	var b strings.Builder
	runes := []rune(name)
	for i, r := range runes {
		if i > 0 && unicode.IsUpper(r) && unicode.IsLower(runes[i-1]) {
			b.WriteRune(' ')
		}
		b.WriteRune(r)
	}
	out := strings.TrimSpace(b.String())
	out = strings.ReplaceAll(out, "Deja Vu", "DejaVu")
	return cleanFontString(out)
}

var (
	monoFontHints  = []string{"courier", "consolas", "mono", "menlo", "monaco", "inconsolata", "source code", "fira code", "jetbrains", "lucida console", "andale", "cmtt", "lmmono", "nimbus mono"}
	sansFontHints  = []string{"sans", "arial", "helvetica", "calibri", "verdana", "tahoma", "segoe", "roboto", "lato", "inter", "gill", "futura", "avenir", "gothic", "trebuchet", "franklin", "myriad", "frutiger", "univers", "montserrat", "aptos", "carlito", "poppins", "nunito", "raleway", "ubuntu", "corbel", "candara", "century gothic", "liberation sans", "arimo", "geneva", "lucida grande"}
	serifFontHints = []string{"serif", "times", "georgia", "garamond", "cambria", "palatino", "antiqua", "baskerville", "bodoni", "didot", "caslon", "minion", "charter", "constantia", "century", "bookman", "merriweather", "playfair", "lora", "crimson", "sitka", "hoefler", "iowan", "charis", "tinos", "caladea", "cmr", "cmbx", "cmti", "lmroman", "computer modern", "nimbus rom", "sfrm", "utopia", "goudy", "perpetua", "rockwell", "cochin", "athelas", "calisto", "elephant", "bell mt"}
)

func fontFamilyClass(name string, serifFlag, monoFlag bool) string {
	lower := strings.ToLower(name)
	for _, hint := range monoFontHints {
		if strings.Contains(lower, hint) {
			return "mono"
		}
	}
	for _, hint := range sansFontHints {
		if strings.Contains(lower, hint) {
			return "sans"
		}
	}
	for _, hint := range serifFontHints {
		if strings.Contains(lower, hint) {
			return "serif"
		}
	}
	switch {
	case monoFlag:
		return "mono"
	case serifFlag:
		return "serif"
	}
	return "sans"
}

// ── text cues ───────────────────────────────────────────────────────────────

var (
	layoutDateRangeRe  = regexp.MustCompile(`(?i)\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+\d{4}|\d{1,2}/\d{4}|\d{4})\s*(?:[-–—]|to)\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+\d{4}|\d{1,2}/\d{4}|\d{4}|present|current|now|today)\b`)
	layoutSingleDateRe = regexp.MustCompile(`(?i)^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+)?\d{4}$`)
	layoutEmailRe      = regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}`)
	layoutPhoneRe      = regexp.MustCompile(`\+?\(?\d[\d\s().\-]{6,}\d`)
	layoutURLRe        = regexp.MustCompile(`(?i)(https?://|www\.|linkedin\.com|github\.com|gitlab\.com|behance\.net|dribbble\.com|[a-z0-9\-]+\.(?:com|io|dev|me|net|org|app|co)\b)`)
	layoutPageNumberRe = regexp.MustCompile(`(?i)^(?:page\s+)?\d{1,3}(?:\s*(?:/|of)\s*\d{1,3})?$`)
	bulletGlyphs       = []string{"•", "●", "▪", "■", "◦", "‣", "∙", "·", "–", "—", "-", "*", "➢", "►", "▸", "▶", "✓", "✔", "❖", "◆", "○", "□", "➤", "→", ">"}
	contactSeparators  = []string{"|", "•", "·", "◆", "♦", "⋄", "–", "—", "/", "∙", "‧"}
)

func looksLikeDateText(text string) bool {
	text = strings.TrimSpace(text)
	if text == "" {
		return false
	}
	if loc := layoutDateRangeRe.FindStringIndex(text); loc != nil {
		rest := strings.TrimSpace(text[:loc[0]] + text[loc[1]:])
		return len(strings.Fields(rest)) <= 3
	}
	return layoutSingleDateRe.MatchString(text)
}

func isBulletGlyphText(text string) bool {
	for _, glyph := range bulletGlyphs {
		if text == glyph {
			return true
		}
	}
	return false
}

// leadingBullet is the glyph a line opens with ("• Built…"), if any.
func leadingBullet(text string) string {
	text = strings.TrimSpace(text)
	for _, glyph := range bulletGlyphs {
		if strings.HasPrefix(text, glyph) {
			rest := strings.TrimPrefix(text, glyph)
			if rest == "" {
				return glyph
			}
			r := []rune(rest)[0]
			// "-" and "*" need a space after them; "–2020" is not a bullet.
			if unicode.IsSpace(r) || (glyph != "-" && glyph != "*" && glyph != "–" && glyph != "—" && glyph != ">" && !unicode.IsDigit(r)) {
				return glyph
			}
		}
	}
	return ""
}

func letterCase(text string) string {
	upper, lower := 0, 0
	for _, r := range text {
		switch {
		case unicode.IsUpper(r):
			upper++
		case unicode.IsLower(r):
			lower++
		}
	}
	switch {
	case upper > 0 && lower == 0:
		return "upper"
	case upper == 0:
		return "asis"
	}
	smallWords := map[string]bool{"and": true, "of": true, "&": true, "the": true, "in": true, "for": true, "a": true, "to": true, "on": true, "at": true, "with": true}
	for _, word := range strings.Fields(text) {
		r := []rune(word)
		if len(r) == 0 || !unicode.IsLetter(r[0]) {
			continue
		}
		if !unicode.IsUpper(r[0]) && !smallWords[strings.ToLower(word)] {
			return "asis"
		}
	}
	return "title"
}

// jobTitleWordRe spots a role line: a heading never names a job.
var jobTitleWordRe = regexp.MustCompile(`(?i)\b(?:engineers?|managers?|developers?|analysts?|interns?|lead|directors?|scientists?|consultants?|designers?|specialists?|architects?|administrators?|coordinators?|officers?|technicians?|programmers?|researchers?|professors?|lecturers?|teachers?|accountants?|founder|co-founder|president|contractor|freelancer|vp)\b`)

var continuedHeadingRe = regexp.MustCompile(`(?i)[\s(\-–—,]*(?:cont(?:inued|'d|\.)?)\)?\s*$`)

// matchSectionTitle maps a printed heading to a page section id, or "" when it
// names no section the résumé model knows.
func matchSectionTitle(title string) string {
	t := strings.ToLower(strings.TrimSpace(strings.TrimRight(title, ": ")))
	t = strings.TrimSpace(continuedHeadingRe.ReplaceAllString(t, ""))
	if kind, ok := classifySectionHeader(t); ok && kind != sectionOther {
		return string(kind)
	}
	t = strings.Join(strings.Fields(t), " ")
	// A role line ("Research Engineer", "Training Lead") is an entry, never a
	// section, whatever keyword it carries.
	if jobTitleWordRe.MatchString(t) {
		return ""
	}
	words := strings.Fields(strings.NewReplacer("&", " ", "/", " ", ",", " ", "|", " ").Replace(t))
	// A keyword counts only at the start or the end of the heading ("Work
	// Experience", "Experience Highlights"), never buried mid-line.
	anchored := func(keyword string) bool {
		kw := strings.Fields(keyword)
		if len(kw) == 0 || len(kw) > len(words) {
			return false
		}
		match := func(at int) bool {
			for i, k := range kw {
				w := words[at+i]
				if i == len(kw)-1 {
					if !strings.HasPrefix(w, k) {
						return false
					}
				} else if w != k {
					return false
				}
			}
			return true
		}
		return match(0) || match(len(words)-len(kw))
	}
	has := func(parts ...string) bool {
		for _, p := range parts {
			if anchored(p) {
				return true
			}
		}
		return false
	}
	switch {
	case has("programming language", "technical skill", "tech stack", "technolog", "tools", "toolkit", "competenc", "expertise", "skill", "proficienc", "strengths"):
		return "skills"
	case has("language"):
		return "languages"
	case has("experience", "employment", "work history", "career history", "professional history", "positions held"):
		return "experience"
	case has("summary", "profile", "objective", "about me", "overview", "introduction", "career goal"):
		return "summary"
	case has("project", "product development", "portfolio", "selected work", "open source", "side work"):
		return "projects"
	case has("education", "academic", "qualification", "degrees", "schooling", "training"):
		return "education"
	case has("certif", "licens", "credential", "accreditation"):
		return "certifications"
	case has("award", "honor", "honour", "achievement", "recognition", "accomplishment"):
		return "awards"
	case has("publication", "papers", "research", "patents", "talks", "presentations"):
		return "publications"
	}
	return ""
}

func nearBlack(hex string) bool {
	if len(hex) != 7 {
		return true
	}
	var r, g, b int
	if _, err := fmt.Sscanf(hex, "#%02x%02x%02x", &r, &g, &b); err != nil {
		return true
	}
	return r <= 42 && g <= 42 && b <= 42
}

func nonBlack(hex string) string {
	if nearBlack(hex) {
		return ""
	}
	return hex
}
