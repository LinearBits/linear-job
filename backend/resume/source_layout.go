package resume

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"unicode"

	"github.com/LinearBits/linear-job/internal/resumefocus"
)

// originalTemplateID is the template that redraws a résumé in its uploaded
// file's own design: the fonts, sizes, colours, rules, margins and spacing
// the source layout reader found, kept in presentation.sourceStyle.
const originalTemplateID = "original"

// maxSourceLayoutBytes bounds the files the layout reader opens. The PDF and
// DOCX readers are themselves bounded (object, decode and XML budgets); this
// keeps the regex scan over a raw PDF short as well.
const maxSourceLayoutBytes = 8 << 20

const (
	maxSourceLayoutLines = 400
	maxSourceFontUses    = 8
	maxSourceColorUses   = 6
	maxSourceStyleString = 64
)

func isOriginalTemplate(templateID string) bool {
	return strings.EqualFold(strings.TrimSpace(templateID), originalTemplateID)
}

// SourceStyle is the uploaded file's design, as the "original" template and
// exports redraw it. Sizes are points; colours are lowercase #rrggbb.
type SourceStyle = resumefocus.SourceStyle

// SourceLayout is the full reading of an uploaded file: every line with the
// role it played, the fonts and colours in use, the headings in order, the
// design distilled from them, and the presentation that redraws it.
type SourceLayout struct {
	Format       string              `json:"format"`
	PageCount    int                 `json:"pageCount"`
	Pages        []SourceLayoutPage  `json:"pages"`
	Fonts        []SourceFontUse     `json:"fonts"`
	Colors       []SourceColorUse    `json:"colors"`
	Sections     []SourceSection     `json:"sections"`
	Style        SourceStyle         `json:"style"`
	Presentation *ResumePresentation `json:"presentation"`
	TemplateID   string              `json:"templateId"`
	Notes        []string            `json:"notes"`
	Truncated    bool                `json:"truncated,omitempty"`
}

type SourceLayoutPage struct {
	Width  float64      `json:"width"`
	Height float64      `json:"height"`
	Flow   bool         `json:"flow,omitempty"`
	Lines  []SourceLine `json:"lines"`
	Rules  []SourceRule `json:"rules,omitempty"`
}

type SourceLine struct {
	Text    string  `json:"text"`
	X       float64 `json:"x"`
	Y       float64 `json:"y"`
	W       float64 `json:"w"`
	Size    float64 `json:"size"`
	Font    string  `json:"font"`
	Family  string  `json:"family"`
	Bold    bool    `json:"bold,omitempty"`
	Italic  bool    `json:"italic,omitempty"`
	Color   string  `json:"color,omitempty"`
	Align   string  `json:"align,omitempty"`
	Role    string  `json:"role"`
	Section string  `json:"section,omitempty"`
}

type SourceRule struct {
	X         float64 `json:"x"`
	Y         float64 `json:"y"`
	W         float64 `json:"w"`
	Thickness float64 `json:"thickness"`
	Color     string  `json:"color,omitempty"`
}

type SourceFontUse struct {
	Name   string    `json:"name"`
	Family string    `json:"family"`
	Share  float64   `json:"share"`
	Roles  []string  `json:"roles"`
	Sizes  []float64 `json:"sizes"`
}

type SourceColorUse struct {
	Hex   string   `json:"hex"`
	Share float64  `json:"share"`
	Roles []string `json:"roles"`
}

type SourceSection struct {
	Title string `json:"title"`
	ID    string `json:"id"`
	Page  int    `json:"page"`
	Line  int    `json:"line"`
	Lines int    `json:"lines"`
}

// AnalyzeSourceLayout reads a PDF or DOCX résumé's design. It returns nil, nil
// for formats with no layout to read (TXT, Markdown, HTML…). It never panics.
func AnalyzeSourceLayout(filename, contentType string, data []byte) (layout *SourceLayout, err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			layout, err = nil, fmt.Errorf("source layout: %v", recovered)
		}
	}()
	if len(data) == 0 {
		return nil, nil
	}
	if len(data) > maxSourceLayoutBytes {
		return nil, fmt.Errorf("source layout: file is larger than %d bytes", maxSourceLayoutBytes)
	}
	var doc *layoutDoc
	switch sourceLayoutFormat(filename, contentType, data) {
	case "pdf":
		doc, err = readPDFLayoutDoc(data)
	case "docx":
		doc, err = readDOCXLayoutDoc(data)
	default:
		return nil, nil
	}
	if err != nil || doc == nil {
		return nil, err
	}
	return analyzeLayoutDoc(doc), nil
}

func sourceLayoutFormat(filename, contentType string, data []byte) string {
	ct := strings.ToLower(strings.TrimSpace(contentType))
	ext := strings.ToLower(filepath.Ext(filename))
	switch {
	case ct == "application/pdf" || ext == ".pdf":
		return "pdf"
	case ct == docxContentType || ext == ".docx":
		return "docx"
	}
	if len(data) > 5 && string(data[:5]) == "%PDF-" {
		return "pdf"
	}
	return ""
}

// ── presentation ────────────────────────────────────────────────────────────

func clampRound(v, lo, hi float64, decimals int) float64 {
	p := math.Pow(10, float64(decimals))
	return math.Round(math.Max(lo, math.Min(hi, v))*p) / p
}

// sourceFontScale is the presentation fontScale that matches the file's body
// size. Sizes in SourceStyle are absolute, so renderers read a user's later
// change as fontScale ÷ sourceFontScale.
func sourceFontScale(s *SourceStyle) float64 {
	if s == nil || s.BodySize <= 0 {
		return 1
	}
	return clampRound(s.BodySize/10.5, 0.85, 1.2, 2)
}

func sourceLineHeight(spacing float64) string {
	switch {
	case spacing <= 0:
		return ""
	case spacing <= 1.2:
		return "compact"
	case spacing <= 1.45:
		return "comfortable"
	default:
		return "relaxed"
	}
}

func sourcePageMargin(inches float64) string {
	switch {
	case inches <= 0:
		return ""
	case inches < 0.55:
		return "narrow"
	case inches < 0.8:
		return "standard"
	default:
		return "wide"
	}
}

func sourceHeadingStyle(s *SourceStyle) string {
	switch {
	case s == nil:
		return ""
	case s.HeadingRule:
		return "rule"
	case s.HeadingColor != "":
		return "accent"
	default:
		return "plain"
	}
}

// sourceAccent is the colour the file uses for emphasis: its headings', else
// its name's.
func sourceAccent(s *SourceStyle) string {
	if s == nil {
		return ""
	}
	if s.HeadingColor != "" {
		return s.HeadingColor
	}
	return s.NameColor
}

// presentationFromSourceStyle maps the file's design onto the presentation
// knobs every template reads, so the page, the PDF and the DOCX agree even
// where a renderer only understands the coarse buckets.
func presentationFromSourceStyle(s *SourceStyle) ResumePresentation {
	if s == nil {
		return ResumePresentation{HeaderAlignment: "left", FontFamily: "sans", HeadingStyle: "plain"}
	}
	scale := sourceFontScale(s)
	p := ResumePresentation{
		AccentColor:     sourceAccent(s),
		TextColor:       s.TextColor,
		HeaderAlignment: s.HeaderAlign,
		FontFamily:      s.BodyFamily,
		FontScale:       &scale,
		LineHeight:      sourceLineHeight(s.LineSpacing),
		PageMargin:      sourcePageMargin(s.MarginInches),
		SectionSpacing:  "standard",
		HeadingStyle:    sourceHeadingStyle(s),
		SourceStyle:     s,
	}
	if p.HeaderAlignment == "" {
		p.HeaderAlignment = "left"
	}
	if p.FontFamily == "" {
		p.FontFamily = "sans"
	}
	if p.LineHeight == "" {
		p.LineHeight = "comfortable"
	}
	if p.PageMargin == "" {
		p.PageMargin = "standard"
	}
	return p
}

func validHexColor(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if _, ok := normalizedResumeColor(value); !ok {
		return ""
	}
	return value
}

// cleanFontString keeps what a font family name is made of — letters (any
// script), digits, spaces, hyphens, periods, plus signs and underscores — and
// drops the rest, so no name can break out of a CSS value or an XML attribute.
func cleanFontString(value string) string {
	value = strings.Map(func(r rune) rune {
		switch {
		case unicode.IsLetter(r), unicode.IsDigit(r), unicode.IsMark(r):
			return r
		case r == '-' || r == '.' || r == '+' || r == '_':
			return r
		case unicode.IsSpace(r):
			return ' '
		}
		return -1
	}, value)
	value = strings.Join(strings.Fields(value), " ")
	if r := []rune(value); len(r) > maxSourceStyleString {
		value = strings.TrimSpace(string(r[:maxSourceStyleString]))
	}
	return value
}

// cleanGlyph keeps a short bullet or separator mark; anything that could
// quote, escape or end a CSS or XML value voids it.
func cleanGlyph(value string) string {
	value = strings.Join(strings.Fields(value), " ")
	if value == "" || len([]rune(value)) > 3 {
		return ""
	}
	for _, r := range value {
		if r < 0x20 || strings.ContainsRune("<>\"'\\;{}()&`", r) {
			return ""
		}
	}
	return value
}

// numberedGlyphRe is a list number ("1.", "a)", "iv."), not a bullet.
var numberedGlyphRe = regexp.MustCompile(`^\(?[0-9A-Za-z]{1,4}[.)]$`)

func enumOrEmpty(value string, allowed ...string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	for _, candidate := range allowed {
		if value == candidate {
			return value
		}
	}
	return ""
}

func sizeOrZero(v, lo, hi float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < lo || v > hi {
		return 0
	}
	return math.Round(v*10) / 10
}

// sanitizeSourceStyle returns a copy holding only valid values; nil when
// nothing valid is left. Invalid values are dropped, never an error: the style
// is a rendering hint, and a save must not fail over one.
func sanitizeSourceStyle(s *SourceStyle) *SourceStyle {
	if s == nil {
		return nil
	}
	out := SourceStyle{
		BodyFont:         cleanFontString(s.BodyFont),
		BodyFamily:       enumOrEmpty(s.BodyFamily, "serif", "sans", "mono"),
		BodySize:         sizeOrZero(s.BodySize, 6, 48),
		HeadingFont:      cleanFontString(s.HeadingFont),
		HeadingFamily:    enumOrEmpty(s.HeadingFamily, "serif", "sans", "mono"),
		HeadingSize:      sizeOrZero(s.HeadingSize, 6, 48),
		HeadingCase:      enumOrEmpty(s.HeadingCase, "upper", "title", "asis"),
		HeadingColor:     validHexColor(s.HeadingColor),
		HeadingRule:      s.HeadingRule,
		NameFont:         cleanFontString(s.NameFont),
		NameFamily:       enumOrEmpty(s.NameFamily, "serif", "sans", "mono"),
		NameSize:         sizeOrZero(s.NameSize, 6, 72),
		NameColor:        validHexColor(s.NameColor),
		NameCase:         enumOrEmpty(s.NameCase, "upper", "asis"),
		TextColor:        validHexColor(s.TextColor),
		MetaColor:        validHexColor(s.MetaColor),
		MetaItalic:       s.MetaItalic,
		DateAlign:        enumOrEmpty(s.DateAlign, "right", "inline"),
		BulletGlyph:      cleanGlyph(s.BulletGlyph),
		ContactSeparator: cleanGlyph(s.ContactSeparator),
		HeaderAlign:      enumOrEmpty(s.HeaderAlign, "left", "center", "right"),
		RunningHeader:    s.RunningHeader,
		PageNumbers:      s.PageNumbers,
	}
	if s.HeadingBold != nil {
		bold := *s.HeadingBold
		out.HeadingBold = &bold
	}
	if numberedGlyphRe.MatchString(out.BulletGlyph) {
		out.BulletGlyph = ""
	}
	if m := s.MarginInches; !math.IsNaN(m) && m >= 0.2 && m <= 1.5 {
		out.MarginInches = math.Round(m*100) / 100
	}
	if l := s.LineSpacing; !math.IsNaN(l) && l >= 0.9 && l <= 2.2 {
		out.LineSpacing = math.Round(l*100) / 100
	}
	if s.Columns == 1 || s.Columns == 2 {
		out.Columns = s.Columns
	}
	seen := map[string]bool{}
	for _, item := range s.ContactOrder {
		item = enumOrEmpty(item, "email", "phone", "location", "links")
		if item != "" && !seen[item] && len(out.ContactOrder) < 4 {
			seen[item] = true
			out.ContactOrder = append(out.ContactOrder, item)
		}
	}
	if reflect.DeepEqual(out, SourceStyle{}) {
		return nil
	}
	return &out
}

// sanitizeMappingSourceStyle cleans presentation.sourceStyle in a raw mapping,
// leaving every other byte of it as sent. A mapping without one, or whose one
// is already clean, comes back unchanged.
func sanitizeMappingSourceStyle(raw json.RawMessage) json.RawMessage {
	var mapping map[string]json.RawMessage
	if err := json.Unmarshal(raw, &mapping); err != nil || mapping == nil {
		return raw
	}
	var presentation map[string]json.RawMessage
	if err := json.Unmarshal(mapping["presentation"], &presentation); err != nil || presentation == nil {
		return raw
	}
	styleRaw, ok := presentation["sourceStyle"]
	if !ok {
		return raw
	}
	var style *SourceStyle
	if err := json.Unmarshal(styleRaw, &style); err != nil {
		delete(presentation, "sourceStyle")
	} else {
		clean := sanitizeSourceStyle(style)
		if style != nil && clean != nil && reflect.DeepEqual(*style, *clean) {
			return raw
		}
		if clean == nil {
			delete(presentation, "sourceStyle")
		} else if encoded, err := json.Marshal(clean); err == nil {
			presentation["sourceStyle"] = encoded
		}
	}
	encoded, err := json.Marshal(presentation)
	if err != nil {
		return raw
	}
	mapping["presentation"] = encoded
	out, err := json.Marshal(mapping)
	if err != nil {
		return raw
	}
	return out
}

// withUploadSourceLayout records the uploaded file's measured sourceStyle inside
// presentation.sourceStyle (so "Your original" stays available in the template
// gallery) without forcing templateId="original" or overriding clean template
// layout defaults on the initial editable version.
func withUploadSourceLayout(filename, contentType string, data []byte, mapping json.RawMessage) json.RawMessage {
	layout, err := AnalyzeSourceLayout(filename, contentType, data)
	if err != nil || layout == nil || layout.Presentation == nil || layout.Presentation.SourceStyle == nil {
		if err != nil {
			slog.Debug("resume: source layout not read; default template kept", "err", err)
		}
		return mapping
	}
	var parsed map[string]json.RawMessage
	if err := json.Unmarshal(mapping, &parsed); err != nil || parsed == nil {
		return mapping
	}
	var presentation map[string]json.RawMessage
	if existing, ok := parsed["presentation"]; ok {
		_ = json.Unmarshal(existing, &presentation)
	}
	if presentation == nil {
		presentation = map[string]json.RawMessage{}
	}
	if styleRaw, err := json.Marshal(layout.Presentation.SourceStyle); err == nil {
		presentation["sourceStyle"] = styleRaw
		if encoded, err := json.Marshal(presentation); err == nil {
			parsed["presentation"] = encoded
		}
	}
	if existingTpl, ok := parsed["templateId"]; !ok || string(bytes.TrimSpace(existingTpl)) == "" || string(bytes.TrimSpace(existingTpl)) == `""` || string(bytes.TrimSpace(existingTpl)) == `"null"` {
		parsed["templateId"] = json.RawMessage(`"classic"`)
	}
	out, err := json.Marshal(parsed)
	if err != nil {
		return mapping
	}
	return out
}
