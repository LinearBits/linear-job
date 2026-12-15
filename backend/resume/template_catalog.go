package resume

import (
	_ "embed"
	"encoding/json"
	"math"
	"strconv"
	"strings"
)

// The résumé template catalog: twenty designs described as data. The
// canonical file is web/apps/jobs/shell/resumes/templates/catalog.json
// (the live page and the browser PDF read it); template_catalog.json here is
// its byte-identical copy, and resolveTemplateDesign mirrors the studio's
// resolveTemplateDesign in templateCatalog.ts so all exports agree.

//go:embed template_catalog.json
var templateCatalogJSON []byte

const defaultCatalogTemplateID = "classic"

type templateSpec struct {
	ID              string  `json:"id"`
	Label           string  `json:"label"`
	Blurb           string  `json:"blurb"`
	Category        string  `json:"category"`
	Public          bool    `json:"public"`
	Layout          string  `json:"layout"`
	Header          string  `json:"header"`
	Heading         string  `json:"heading"`
	HeadingCase     string  `json:"headingCase"`
	HeadingTracking float64 `json:"headingTracking"`
	HeadingItalic   bool    `json:"headingItalic"`
	Dates           string  `json:"dates"`
	Entry           string  `json:"entry"`
	NameCase        string  `json:"nameCase"`
	NameTracking    float64 `json:"nameTracking"`
	NameWeight      int     `json:"nameWeight"`
	Fonts           struct {
		Body        string `json:"body"`
		BodyFace    string `json:"bodyFace"`
		Display     string `json:"display"`
		DisplayFace string `json:"displayFace"`
	} `json:"fonts"`
	Sizes struct {
		Name    float64 `json:"name"`
		Heading float64 `json:"heading"`
		Body    float64 `json:"body"`
	} `json:"sizes"`
	Colors struct {
		Accent string `json:"accent"`
		Text   string `json:"text"`
		Muted  string `json:"muted"`
	} `json:"colors"`
	Roles struct {
		Name    string `json:"name"`
		Heading string `json:"heading"`
		Rule    string `json:"rule"`
	} `json:"roles"`
	Panel         string   `json:"panel"`
	MetaItalic    bool     `json:"metaItalic"`
	Bullet        string   `json:"bullet"`
	Separator     string   `json:"separator"`
	Margin        float64  `json:"margin"`
	LineSpacing   float64  `json:"lineSpacing"`
	Sidebar       []string `json:"sidebar"`
	ContactOrder  []string `json:"contactOrder"`
	RunningHeader bool     `json:"runningHeader"`
	PageNumbers   bool     `json:"pageNumbers"`
}

type templateCatalogFile struct {
	Version   int            `json:"version"`
	Templates []templateSpec `json:"templates"`
}

var templateCatalog = mustParseTemplateCatalog(templateCatalogJSON)

func mustParseTemplateCatalog(data []byte) map[string]templateSpec {
	var file templateCatalogFile
	if err := json.Unmarshal(data, &file); err != nil {
		panic("resume: template_catalog.json: " + err.Error())
	}
	out := make(map[string]templateSpec, len(file.Templates))
	for _, spec := range file.Templates {
		out[spec.ID] = spec
	}
	if _, ok := out[defaultCatalogTemplateID]; !ok {
		panic("resume: template_catalog.json has no " + defaultCatalogTemplateID)
	}
	return out
}

// catalogTemplate is the template a résumé names, falling back to Classic for
// an unknown or empty id.
func catalogTemplate(templateID string) templateSpec {
	if spec, ok := templateCatalog[strings.ToLower(strings.TrimSpace(templateID))]; ok {
		return spec
	}
	return templateCatalog[defaultCatalogTemplateID]
}

// ─── resolution (mirrors templateCatalog.ts) ────────────────────────────────

const templateHairline = "#d1d5db"

var (
	templateLineHeights = map[string]float64{"compact": 1.24, "comfortable": 1.42, "relaxed": 1.62}
	templateMargins     = map[string]float64{"narrow": 0.42, "standard": 0.67, "wide": 0.9}
	templateKnobHeading = map[string]string{"rule": "rule", "plain": "plain", "accent": "box"}
)

// templateHex is a valid "#rrggbb" in lowercase, or "".
func templateHex(value string) string {
	if hex, ok := normalizedResumeColor(value); ok {
		return "#" + strings.ToLower(hex)
	}
	return ""
}

// mixWithWhite is share of color over white, as the DOCX accent tint mixes it.
func mixWithWhite(color string, share float64) string {
	value := strings.TrimPrefix(templateHex(color), "#")
	if value == "" {
		value = "000000"
	}
	var out strings.Builder
	out.WriteByte('#')
	for i := 0; i < 6; i += 2 {
		part, _ := strconv.ParseUint(value[i:i+2], 16, 8)
		mixed := uint64(math.Round(float64(part)*share + 255*(1-share)))
		pair := strconv.FormatUint(mixed, 16)
		if len(pair) == 1 {
			out.WriteByte('0')
		}
		out.WriteString(pair)
	}
	return out.String()
}

type templateKnobValues struct {
	lineHeight, pageMargin, headingStyle string
	accentColor, textColor, fontFamily   string
	headerAlignment                      string
}

// templateKnobs is the Design knobs' bucket for each of a template's own values.
func templateKnobs(spec templateSpec) templateKnobValues {
	knobs := templateKnobValues{
		accentColor: spec.Colors.Accent,
		textColor:   spec.Colors.Text,
		fontFamily:  spec.Fonts.Body,
	}
	switch {
	case spec.LineSpacing <= 1.2:
		knobs.lineHeight = "compact"
	case spec.LineSpacing <= 1.45:
		knobs.lineHeight = "comfortable"
	default:
		knobs.lineHeight = "relaxed"
	}
	switch {
	case spec.Margin < 0.55:
		knobs.pageMargin = "narrow"
	case spec.Margin < 0.8:
		knobs.pageMargin = "standard"
	default:
		knobs.pageMargin = "wide"
	}
	switch spec.Heading {
	case "rule", "double", "dashed":
		knobs.headingStyle = "rule"
	case "bar", "box":
		knobs.headingStyle = "accent"
	default:
		knobs.headingStyle = "plain"
	}
	knobs.headerAlignment = "left"
	if spec.Header == "center" {
		knobs.headerAlignment = "center"
	}
	return knobs
}

// templateDesign is everything a renderer needs to draw one résumé in one
// template: the template under the résumé's Design choices. Colours are
// lowercase "#rrggbb"; sizes are points with the font scale applied.
type templateDesign struct {
	id, layout, header, headerAlign           string
	heading, headingCase                      string
	headingItalic                             bool
	headingTracking                           float64
	dates, entry                              string
	sidebar                                   []string
	nameSize, headingSize, bodySize, metaSize float64
	lineSpacing, marginInches                 float64
	bodyFamily, displayFamily                 string
	bodyFace, displayFace                     string
	text, muted, accent, name, headingColor   string
	rule, panel, panelText, panelMuted        string
	panelRule                                 string
	nameCase                                  string
	nameTracking                              float64
	nameWeight                                int
	metaItalic                                bool
	bullet, separator                         string
	contactOrder                              []string
	runningHeader, pageNumbers                bool
}

func validEnum(value string, allowed ...string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	for _, candidate := range allowed {
		if value == candidate {
			return value
		}
	}
	return ""
}

// resolveTemplateDesign is one template under a résumé's Design choices:
//   - the font scale multiplies every size; line height, margins and the
//     heading treatment take the knob only when it left the template's own
//     bucket (accent headings draw a tinted box);
//   - an accent or text colour set in Design replaces the template's, and the
//     panel follows the accent;
//   - a font family other than the template's body family sets every face.
func resolveTemplateDesign(spec templateSpec, p *ResumePresentation) templateDesign {
	var raw ResumePresentation
	if p != nil {
		raw = *p
	}
	knobs := templateKnobs(spec)
	scale := 1.0
	if raw.FontScale != nil && !math.IsNaN(*raw.FontScale) && !math.IsInf(*raw.FontScale, 0) {
		scale = *raw.FontScale
	}
	scale = math.Min(1.2, math.Max(0.85, scale))

	accent := templateHex(raw.AccentColor)
	if accent == "" {
		accent = spec.Colors.Accent
	}
	text := templateHex(raw.TextColor)
	if text == "" {
		text = spec.Colors.Text
	}
	muted := spec.Colors.Muted
	role := func(value string) string {
		switch value {
		case "accent":
			return accent
		case "text":
			return text
		case "muted":
			return muted
		}
		return templateHairline
	}

	family := validEnum(raw.FontFamily, "sans", "serif", "mono")
	familyChanged := family != "" && family != spec.Fonts.Body

	d := templateDesign{
		id:              spec.ID,
		layout:          spec.Layout,
		header:          spec.Header,
		headerAlign:     normalizedResumeAlignment(raw.HeaderAlignment, knobs.headerAlignment),
		heading:         spec.Heading,
		headingCase:     spec.HeadingCase,
		headingItalic:   spec.HeadingItalic,
		headingTracking: spec.HeadingTracking,
		dates:           spec.Dates,
		entry:           spec.Entry,
		nameSize:        round1(spec.Sizes.Name * scale),
		headingSize:     round1(spec.Sizes.Heading * scale),
		bodySize:        round1(spec.Sizes.Body * scale),
		lineSpacing:     spec.LineSpacing,
		marginInches:    spec.Margin,
		bodyFamily:      spec.Fonts.Body,
		displayFamily:   spec.Fonts.Display,
		bodyFace:        spec.Fonts.BodyFace,
		displayFace:     spec.Fonts.DisplayFace,
		text:            text,
		muted:           muted,
		accent:          accent,
		name:            role(spec.Roles.Name),
		headingColor:    role(spec.Roles.Heading),
		rule:            role(spec.Roles.Rule),
		panelText:       text,
		panelMuted:      muted,
		panelRule:       role(spec.Roles.Rule),
		nameCase:        spec.NameCase,
		nameTracking:    spec.NameTracking,
		nameWeight:      spec.NameWeight,
		metaItalic:      spec.MetaItalic,
		bullet:          spec.Bullet,
		separator:       spec.Separator,
		contactOrder:    spec.ContactOrder,
		runningHeader:   spec.RunningHeader,
		pageNumbers:     spec.PageNumbers,
	}
	d.metaSize = round1(d.bodySize * 0.92)
	if strings.HasPrefix(spec.Layout, "sidebar") {
		d.sidebar = spec.Sidebar
	}
	if knob := validEnum(raw.HeadingStyle, "rule", "plain", "accent"); knob != "" && knob != knobs.headingStyle {
		d.heading = templateKnobHeading[knob]
	}
	if knob := validEnum(raw.LineHeight, "compact", "comfortable", "relaxed"); knob != "" && knob != knobs.lineHeight {
		d.lineSpacing = templateLineHeights[knob]
	}
	if knob := validEnum(raw.PageMargin, "narrow", "standard", "wide"); knob != "" && knob != knobs.pageMargin {
		d.marginInches = templateMargins[knob]
	}
	if familyChanged {
		d.bodyFamily, d.displayFamily = family, family
		d.bodyFace, d.displayFace = "", ""
	}
	switch spec.Panel {
	case "solid":
		d.panel = accent
		d.panelText = "#ffffff"
		d.panelMuted = mixWithWhite(accent, 0.25)
		d.panelRule = mixWithWhite(accent, 0.45)
	case "tint":
		d.panel = mixWithWhite(accent, 0.12)
	}
	return d
}

// ─── the design as a hand-set layout ────────────────────────────────────────

// docxHex is a design colour as WordprocessingML writes it ("1F4E79").
func docxHex(color string) string {
	return strings.ToUpper(strings.TrimPrefix(color, "#"))
}

// genericFace is the named face a family falls back to once Design picks
// another family (the faces the generic exports have always used).
func genericFace(family string) string {
	switch family {
	case "serif":
		return "Times New Roman"
	case "mono":
		return "Courier New"
	}
	return "Arial"
}

// templateHandSet is the hand-set layout both exports draw for a résumé's
// template: the uploaded file's own design, or a catalog template.
func templateHandSet(m *Mapping) handSetLayout {
	if isOriginalTemplate(m.TemplateID) {
		m.Presentation = resolvedResumePresentation(m.TemplateID, m.Presentation)
		return originalHandSet(*m)
	}
	return catalogHandSet(*m)
}

// catalogHandSet lays one catalog template out as a hand-set design, ready
// for the DOCX and PDF writers.
func catalogHandSet(m Mapping) handSetLayout {
	design := resolveTemplateDesign(catalogTemplate(m.TemplateID), m.Presentation)
	return designHandSet(design, m.Presentation)
}

func designHandSet(design templateDesign, p *ResumePresentation) handSetLayout {
	half := func(pt float64) int { return int(math.Round(pt * 2)) }
	bodyFace := design.bodyFace
	if bodyFace == "" {
		bodyFace = genericFace(design.bodyFamily)
	}
	displayFace := design.displayFace
	if displayFace == "" {
		displayFace = genericFace(design.displayFamily)
	}
	style := newDocxPresentation(p)
	style.fontName = bodyFace
	style.fontScale = 1
	style.lineTwips = int(math.Round(math.Max(220, math.Min(400, design.lineSpacing/1.15*240))))
	style.marginTwips = int(math.Round(design.marginInches * 1440))
	style.headingStyle = ""

	contactOrder := design.contactOrder
	if len(contactOrder) == 0 {
		contactOrder = []string{"email", "phone", "location", "links"}
	}
	dateMode := design.dates
	spec := handSetSpec{
		nameFont: displayFace, headingFont: displayFace,
		nameFamily: design.displayFamily, headingFamily: design.displayFamily, bodyFamily: design.bodyFamily,
		nameHalfPt:      half(design.nameSize),
		headlineHalfPt:  half(design.bodySize + 0.5),
		taglineHalfPt:   half(design.bodySize),
		contactHalfPt:   half(design.metaSize),
		headingHalfPt:   half(design.headingSize),
		entryHalfPt:     half(design.bodySize),
		metaHalfPt:      half(design.metaSize),
		bodyHalfPt:      half(design.bodySize),
		furnitureHalfPt: half(math.Max(design.bodySize-2, 7)),
		nameColor:       docxHex(design.name),
		headingColor:    docxHex(design.headingColor),
		metaColor:       docxHex(design.muted),
		ruleColor:       docxHex(design.rule),
		nameCaps:        design.nameCase == "upper",
		headingCaps:     design.headingCase == "upper",
		headingTitle:    design.headingCase == "title",
		headingBold:     !design.headingItalic,
		nameBold:        design.nameWeight >= 600,
		metaItalic:      design.metaItalic,
		dateRight:       dateMode != "inline",
		bullet:          design.bullet,
		contactSep:      design.separator,
		contactOrder:    contactOrder,
		marginTwips:     style.marginTwips,
		lineTwips:       style.lineTwips,
		runningHeader:   design.runningHeader,
		pageNumbers:     design.pageNumbers,
		headerAlign:     design.headerAlign,

		catalog:         true,
		layout:          design.layout,
		sidebarSections: design.sidebar,
		header:          design.header,
		heading:         design.heading,
		headingItalic:   design.headingItalic,
		headingTracking: design.headingTracking,
		nameTracking:    design.nameTracking,
		dateMode:        dateMode,
		companyFirst:    design.entry == "company-first",
		accentColor:     docxHex(design.accent),
		boxColor:        docxHex(mixWithWhite(design.accent, 0.12)),
		panelColor:      docxHex(design.panel),
		panelText:       docxHex(design.panelText),
		panelMuted:      docxHex(design.panelMuted),
		panelRule:       docxHex(design.panelRule),
	}
	if spec.bullet == "" {
		spec.bullet = "•"
	}
	if spec.contactSep == "" {
		spec.contactSep = "|"
	}
	return handSetLayout{spec: spec, style: style, textColor: docxHex(design.text), accent: docxHex(design.accent)}
}
