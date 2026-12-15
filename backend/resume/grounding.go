package resume

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// UngroundedLine is a parsed value that does not appear in the uploaded file's
// text. Path is dot-separated into the mapping ("experience.2.bullets.3",
// "contact.name", "skills.4"); a path ending in an index names an array item.
type UngroundedLine struct {
	Path string `json:"path"`
	Text string `json:"text"`
}

// maxUngroundedLines bounds what a single proposal reports; a parse this far off
// the source is a reread, not a review list.
const maxUngroundedLines = 200

// groundMapping lists every parsed value that cannot be found word for word in
// rawText. Matching is on whole words and ignores case, whitespace and line
// breaks (a wrapped bullet still matches), letter-spacing, Unicode
// normalization, typographic quote/dash variants, list glyphs and hyphenation
// at line ends — everything a text layer changes without changing the words.
// Derived values (skill/bullet tags, weights, booleans) are not checked.
func groundMapping(mapping json.RawMessage, rawText string) []UngroundedLine {
	if strings.TrimSpace(rawText) == "" || len(mapping) == 0 {
		return nil
	}
	var m Mapping
	if json.Unmarshal(mapping, &m) != nil {
		return nil
	}
	g := grounder{sources: groundingSources(rawText)}
	if len(g.sources) == 0 {
		return nil
	}
	for _, source := range g.sources {
		g.compact = append(g.compact, strings.ReplaceAll(source, " ", ""))
	}

	g.check("contact.name", m.Contact.Name)
	g.check("contact.headline", m.Contact.Headline)
	g.check("contact.tagline", m.Contact.Tagline)
	g.check("contact.email", m.Contact.Email)
	g.check("contact.phone", m.Contact.Phone)
	g.check("contact.location", m.Contact.Location)
	for i, link := range m.Contact.Links {
		g.checkLink(indexPath("contact.links", i), link)
	}
	g.check("summary", m.Summary)
	for i, skill := range m.Skills {
		g.check(indexPath("skills", i), skill.Name)
		if !internalSkillCategory(skill.Category) {
			g.check(indexPath("skills", i)+".category", skill.Category)
		}
	}
	for i, exp := range m.Experience {
		base := indexPath("experience", i)
		g.check(base+".role", exp.Role)
		g.check(base+".company", exp.Company)
		g.check(base+".location", exp.Location)
		g.check(base+".start", exp.Start)
		g.check(base+".end", exp.End)
		for j, bullet := range exp.Bullets {
			g.check(indexPath(base+".bullets", j), bullet.Text)
		}
	}
	for i, project := range m.Projects {
		base := indexPath("projects", i)
		g.check(base+".name", project.Name)
		g.check(base+".role", project.Role)
		g.checkLink(base+".link", project.Link)
		for j, tag := range project.Tags {
			g.check(indexPath(base+".tags", j), tag)
		}
		for j, bullet := range project.Bullets {
			g.check(indexPath(base+".bullets", j), bullet.Text)
		}
	}
	for i, edu := range m.Education {
		base := indexPath("education", i)
		g.check(base+".school", edu.School)
		g.check(base+".degree", edu.Degree)
		g.check(base+".location", edu.Location)
		g.check(base+".start", edu.Start)
		g.check(base+".end", edu.End)
		g.check(base+".details", edu.Details)
	}
	for i, cert := range m.Certifications {
		base := indexPath("certifications", i)
		g.check(base, cert.Name)
		g.check(base+".issuer", cert.Issuer)
		g.check(base+".date", cert.Date)
		g.checkLink(base+".url", cert.URL)
	}
	for i, award := range m.Awards {
		g.check(indexPath("awards", i), award)
	}
	for i, publication := range m.Publications {
		g.check(indexPath("publications", i), publication)
	}
	for i, language := range m.Languages {
		g.check(indexPath("languages", i), language)
	}
	return g.out
}

type grounder struct {
	sources []string
	// compact is sources without spaces, for text layers that letter-space a
	// heading ("J A N E  D O E") or drop or add spaces inside words.
	compact []string
	out     []UngroundedLine
}

// found reports whether key appears in the file as whole words: "Java" is not
// found in "JavaScript", "Go" not in "good", "Present" not in "presented".
// A value of several words may also match with every space removed on both
// sides (a letter-spaced name); a single word or a link may not, since it
// would then hide inside a longer word or link.
func (g *grounder) found(key string) bool {
	for _, source := range g.sources {
		if containsWholeWords(source, key) {
			return true
		}
	}
	if strings.Contains(key, " ") {
		bare := strings.ReplaceAll(key, " ", "")
		for _, source := range g.compact {
			if strings.Contains(source, bare) {
				return true
			}
		}
	}
	return false
}

// containsWholeWords finds key in source where neither end of it runs into a
// letter or digit of the surrounding text. An end of key that is punctuation
// ("C++", "(remote)") needs no boundary.
func containsWholeWords(source, key string) bool {
	first, _ := utf8.DecodeRuneInString(key)
	last, _ := utf8.DecodeLastRuneInString(key)
	for offset := 0; offset <= len(source); {
		i := strings.Index(source[offset:], key)
		if i < 0 {
			return false
		}
		start, end := offset+i, offset+i+len(key)
		before, _ := utf8.DecodeLastRuneInString(source[:start])
		after, _ := utf8.DecodeRuneInString(source[end:])
		if (!isWordRune(first) || start == 0 || !isWordRune(before)) &&
			(!isWordRune(last) || end == len(source) || !isWordRune(after)) {
			return true
		}
		_, size := utf8.DecodeRuneInString(source[start:])
		offset = start + size
	}
	return false
}

func isWordRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r)
}

func (g *grounder) check(path, value string) {
	value = strings.TrimSpace(value)
	if value == "" || len(g.out) >= maxUngroundedLines {
		return
	}
	key := groundingKey(value)
	if key == "" || g.found(key) {
		return
	}
	g.out = append(g.out, UngroundedLine{Path: path, Text: value})
}

// checkLink matches a URL without its scheme, "www." and trailing slash: a
// parser that writes "https://github.com/x" for the printed "github.com/x" has
// not changed the link.
func (g *grounder) checkLink(path, value string) {
	value = strings.TrimSpace(value)
	if value == "" || len(g.out) >= maxUngroundedLines {
		return
	}
	bare := strings.ToLower(value)
	for _, prefix := range []string{"https://", "http://", "mailto:", "tel:", "www."} {
		bare = strings.TrimPrefix(bare, prefix)
	}
	bare = strings.TrimRight(bare, "/")
	key := groundingKey(bare)
	if key == "" || g.found(key) {
		return
	}
	g.out = append(g.out, UngroundedLine{Path: path, Text: value})
}

// internalSkillCategory is a parser's placeholder ("parsed", "general"), which
// no export prints, so it is not a claim about the file.
func internalSkillCategory(category string) bool {
	switch strings.ToLower(strings.TrimSpace(category)) {
	case "parsed", "general":
		return true
	}
	return false
}

func indexPath(base string, index int) string {
	return base + "." + strconv.Itoa(index)
}

// lineEndHyphen is a hyphen that ends a line of the extracted text.
var lineEndHyphen = regexp.MustCompile(`-[ \t]*\r?\n[ \t]*`)

// groundingSources keys the source text twice: once with a line-end hyphen
// kept ("cross-\nfunctional" → "cross-functional") and once with it joined
// ("develop-\nment" → "development"). A parsed value may match either.
func groundingSources(rawText string) []string {
	kept := groundingKey(lineEndHyphen.ReplaceAllString(rawText, "-"))
	if kept == "" {
		return nil
	}
	joined := groundingKey(lineEndHyphen.ReplaceAllString(rawText, ""))
	if joined == kept {
		return []string{kept}
	}
	return []string{kept, joined}
}

var groundingLigatures = strings.NewReplacer(
	"\ufb00", "ff", "\ufb01", "fi", "\ufb02", "fl", "\ufb03", "ffi", "\ufb04", "ffl",
	"\u00ad", "", // soft hyphen
)

// groundingKey folds text to the form both sides are compared in: lower case,
// typographic variants and ligatures unified, list glyphs dropped, and every
// whitespace run (line breaks included) collapsed to one space.
func groundingKey(text string) string {
	// NFKC: "é" typed as e + combining accent matches the composed letter, and
	// compatibility forms (full-width letters, ligatures) fold to plain ones.
	text = groundingLigatures.Replace(norm.NFKC.String(text))
	var b strings.Builder
	b.Grow(len(text))
	space := false
	for _, r := range text {
		r = foldGroundingRune(r)
		switch {
		case r == 0:
			continue
		case unicode.IsSpace(r):
			space = true
			continue
		}
		if space && b.Len() > 0 {
			b.WriteByte(' ')
		}
		space = false
		b.WriteRune(unicode.ToLower(r))
	}
	return b.String()
}

func foldGroundingRune(r rune) rune {
	switch r {
	case '\u2018', '\u2019', '\u201a', '\u2032', '`', '\u00b4':
		return '\''
	case '\u201c', '\u201d', '\u201e', '\u2033':
		return '"'
	case '\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015', '\u2212':
		return '-'
	case '\u00a0', '\u2007', '\u202f', '\u2009', '\u200a':
		return ' '
	case '\u200b', '\u200c', '\u200d', '\ufeff':
		return 0
	// List glyphs a text layer emits in front of bullets (including the Symbol
	// and Wingdings private-use bullets Word exports). Parsed bullets never
	// carry them, so they must not split the source.
	case '\u2022', '\u25cf', '\u25aa', '\u25a0', '\u25e6', '\u2023', '\u2043', '\u2219',
		'\u00b7', '\uf0b7', '\uf0a7', '\uf0d8', '\u27a2', '\u2794', '\u25ba', '\u25b8':
		return ' '
	}
	return r
}
