package resume

import (
	"math"
	"strings"
)

// accentHeadingFallback colours accent headings on a file with no colour of
// its own (Word's heading blue); the studio uses the same.
const accentHeadingFallback = "2F5496"

// originalHandSet is the uploaded file's own design as a hand-set layout: the
// real font names, sizes and colours, the heading case and rule, flush-right
// dates, the file's bullet and contact separator, its margins and spacing.
// A knob the member changed since upload (font scale, margins, spacing,
// accent, heading style) wins over what the file had. The DOCX and PDF
// exports both draw from it.
func originalHandSet(m Mapping) handSetLayout {
	p := m.Presentation
	var s SourceStyle
	if p != nil && p.SourceStyle != nil {
		if clean := sanitizeSourceStyle(p.SourceStyle); clean != nil {
			s = *clean
		}
	}
	style := newDocxPresentation(p)
	body := s.BodySize
	if body <= 0 {
		body = 10.5
	}
	half := func(pt, fallback float64) int {
		if pt <= 0 {
			pt = fallback
		}
		return int(math.Round(pt * 2))
	}
	hex := func(value string) string {
		out, _ := normalizedResumeColor(value)
		return out
	}

	var accentValue, textValue, alignmentValue string
	if p != nil {
		accentValue, textValue, alignmentValue = p.AccentColor, p.TextColor, p.HeaderAlignment
	}
	accent := hex(accentValue)
	textColor := hex(textValue)
	if textColor == "" {
		textColor = hex(s.TextColor)
	}
	nameColor, headingColor := hex(s.NameColor), hex(s.HeadingColor)
	// A new accent picked after upload recolours the name and headings.
	if accent != "" && !strings.EqualFold(accent, hex(sourceAccent(&s))) {
		nameColor, headingColor = accent, accent
	}
	// Accent headings picked in Design colour headings the file left black.
	if headingColor == "" && resumeHeadingStyle(p) == "accent" && sourceHeadingStyle(&s) != "accent" {
		headingColor = accent
		if headingColor == "" {
			headingColor = nameColor
		}
		if headingColor == "" {
			headingColor = accentHeadingFallback
		}
	}
	metaColor := hex(s.MetaColor)
	if metaColor == "" {
		metaColor = textColor
	}

	// A family picked after upload sets every face, as on the page.
	familyChanged := p != nil && p.FontFamily != "" && s.BodyFamily != "" && p.FontFamily != s.BodyFamily
	bodyFont, headingFont, nameFont := s.BodyFont, s.HeadingFont, s.NameFont
	bodyFamily, headingFamily, nameFamily := s.BodyFamily, s.HeadingFamily, s.NameFamily
	if familyChanged {
		bodyFont, headingFont, nameFont = "", "", ""
		bodyFamily, headingFamily, nameFamily = p.FontFamily, p.FontFamily, p.FontFamily
	}
	if bodyFont == "" {
		bodyFont = style.fontName
	}
	style.fontName = bodyFont
	if headingFont == "" {
		headingFont = bodyFont
	}
	if nameFont == "" {
		nameFont = headingFont
	}
	if bodyFamily == "" {
		bodyFamily = resumeFontFamily(p)
	}
	if headingFamily == "" {
		headingFamily = bodyFamily
	}
	if nameFamily == "" {
		nameFamily = headingFamily
	}

	// Sizes are the file's own; a later font-scale change applies as a ratio.
	style.fontScale = resumeFontScale(p) / sourceFontScale(&s)
	spec := handSetSpec{
		nameFont: nameFont, headingFont: headingFont,
		nameFamily: nameFamily, headingFamily: headingFamily, bodyFamily: bodyFamily,
		nameHalfPt:      half(s.NameSize, body*2.2),
		headlineHalfPt:  half(body+1, 0),
		taglineHalfPt:   half(body, 0),
		contactHalfPt:   half(body-0.5, 0),
		headingHalfPt:   half(s.HeadingSize, body*1.25),
		entryHalfPt:     half(body, 0),
		metaHalfPt:      half(body-1, 0),
		bodyHalfPt:      half(body, 0),
		furnitureHalfPt: half(math.Max(body-2, 7), 0),
		nameColor:       nameColor, headingColor: headingColor, metaColor: metaColor,
		ruleColor:      headingColor,
		nameCaps:       s.NameCase == "upper",
		headingCaps:    s.HeadingCase == "upper",
		headingTitle:   s.HeadingCase == "title",
		headingBold:    s.HeadingBold == nil || *s.HeadingBold,
		nameBold:       true,
		metaItalic:     s.MetaItalic,
		sourceHeadings: true,
		headingRule:    resumeHeadingStyle(p) == "rule",
		dateRight:      s.DateAlign == "right",
		bullet:         s.BulletGlyph,
		contactSep:     s.ContactSeparator,
		contactOrder:   s.ContactOrder,
		runningHeader:  s.RunningHeader,
		pageNumbers:    s.PageNumbers,
		headerAlign:    normalizedResumeAlignment(alignmentValue, normalizedResumeAlignment(s.HeaderAlign, "left")),
	}
	if s.MetaColor == "" && !s.MetaItalic {
		spec.metaHalfPt = spec.bodyHalfPt
	}
	if spec.bullet == "" {
		spec.bullet = "•"
	}
	if spec.contactSep == "" {
		spec.contactSep = "|"
	}
	if spec.ruleColor == "" {
		spec.ruleColor = "595959"
	}
	if s.MarginInches > 0 && resumePageMargin(p) == sourcePageMargin(s.MarginInches) {
		spec.marginTwips = int(math.Round(s.MarginInches * 1440))
	}
	if s.LineSpacing > 0 && resumeLineHeight(p) == sourceLineHeight(s.LineSpacing) {
		// Word's single spacing (240) is about 1.15× the font size.
		spec.lineTwips = int(math.Round(math.Max(220, math.Min(400, s.LineSpacing/1.15*240))))
	}
	return handSetLayout{spec: spec, style: style, textColor: textColor, accent: accent}
}
