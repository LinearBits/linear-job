package resume

import (
	"math"
	"strings"
)

var resumeSectionIDs = []string{
	"summary",
	"skills",
	"experience",
	"projects",
	"education",
	"certifications",
	"awards",
	"publications",
	"languages",
}

func resolvedResumePresentation(templateID string, p *ResumePresentation) *ResumePresentation {
	var defaults ResumePresentation
	switch strings.ToLower(strings.TrimSpace(templateID)) {
	case originalTemplateID:
		// The uploaded file's design; its renderers read SourceStyle itself.
		var source *SourceStyle
		if p != nil {
			source = sanitizeSourceStyle(p.SourceStyle)
		}
		defaults = presentationFromSourceStyle(source)
		defaults.SourceStyle = source
	default:
		// Catalog templates resolve their own design (template_catalog.go);
		// the uploaded file's style rides along, cleaned.
		if p == nil {
			return nil
		}
		out := *p
		out.SourceStyle = sanitizeSourceStyle(p.SourceStyle)
		return &out
	}

	if p != nil {
		defaults.SectionOrder = p.SectionOrder
		defaults.SectionAlignments = p.SectionAlignments
		defaults.SectionBulletStyles = p.SectionBulletStyles
		defaults.HiddenSections = p.HiddenSections
		defaults.SectionTitles = p.SectionTitles
		defaults.LockedTargets = p.LockedTargets
		if defaults.SourceStyle == nil {
			defaults.SourceStyle = sanitizeSourceStyle(p.SourceStyle)
		}
		for destination, source := range map[*string]string{
			&defaults.AccentColor:     p.AccentColor,
			&defaults.TextColor:       p.TextColor,
			&defaults.HeaderAlignment: p.HeaderAlignment,
			&defaults.FontFamily:      p.FontFamily,
			&defaults.LineHeight:      p.LineHeight,
			&defaults.PageMargin:      p.PageMargin,
			&defaults.SectionSpacing:  p.SectionSpacing,
			&defaults.HeadingStyle:    p.HeadingStyle,
			&defaults.SkillLayout:     p.SkillLayout,
		} {
			if strings.TrimSpace(source) != "" {
				*destination = source
			}
		}
		if p.FontScale != nil {
			defaults.FontScale = p.FontScale
		}
	}
	return &defaults
}

func resolvedResumeSectionOrder(p *ResumePresentation) []string {
	supported := make(map[string]struct{}, len(resumeSectionIDs))
	for _, id := range resumeSectionIDs {
		supported[id] = struct{}{}
	}
	seen := make(map[string]struct{}, len(resumeSectionIDs))
	order := make([]string, 0, len(resumeSectionIDs))
	if p != nil {
		for _, id := range p.SectionOrder {
			if _, ok := supported[id]; !ok {
				continue
			}
			if _, ok := seen[id]; ok {
				continue
			}
			seen[id] = struct{}{}
			order = append(order, id)
		}
	}
	for _, id := range resumeSectionIDs {
		if _, ok := seen[id]; !ok {
			order = append(order, id)
		}
	}
	return order
}

func resumeSectionHidden(p *ResumePresentation, section string) bool {
	if p == nil {
		return false
	}
	for _, hidden := range p.HiddenSections {
		if hidden == section {
			return true
		}
	}
	return false
}

func resumeSectionTitle(p *ResumePresentation, section, fallback string) string {
	if p == nil {
		return fallback
	}
	if title := strings.TrimSpace(p.SectionTitles[section]); title != "" {
		return title
	}
	return fallback
}

func normalizedResumeAlignment(value, fallback string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "left":
		return "left"
	case "center":
		return "center"
	case "right":
		return "right"
	default:
		return fallback
	}
}

func resumeSectionAlignment(p *ResumePresentation, section string) string {
	if p == nil {
		return "left"
	}
	return normalizedResumeAlignment(p.SectionAlignments[section], "left")
}

func resumeFontFamily(p *ResumePresentation) string {
	if p == nil {
		return "sans"
	}
	switch strings.ToLower(strings.TrimSpace(p.FontFamily)) {
	case "serif":
		return "serif"
	case "mono":
		return "mono"
	case "sans":
		return "sans"
	default:
		return "sans"
	}
}

func resumeFontScale(p *ResumePresentation) float64 {
	if p == nil || p.FontScale == nil || math.IsNaN(*p.FontScale) {
		return 1
	}
	return math.Max(0.85, math.Min(1.2, *p.FontScale))
}

func resumeLineHeight(p *ResumePresentation) string {
	if p == nil {
		return "comfortable"
	}
	switch strings.ToLower(strings.TrimSpace(p.LineHeight)) {
	case "compact":
		return "compact"
	case "relaxed":
		return "relaxed"
	default:
		return "comfortable"
	}
}

func resumePageMargin(p *ResumePresentation) string {
	if p == nil {
		return ""
	}
	switch strings.ToLower(strings.TrimSpace(p.PageMargin)) {
	case "narrow":
		return "narrow"
	case "standard":
		return "standard"
	case "wide":
		return "wide"
	default:
		return ""
	}
}

func resumeSectionSpacing(p *ResumePresentation) string {
	if p == nil {
		return "standard"
	}
	switch strings.ToLower(strings.TrimSpace(p.SectionSpacing)) {
	case "tight":
		return "tight"
	case "airy":
		return "airy"
	default:
		return "standard"
	}
}

func resumeHeadingStyle(p *ResumePresentation) string {
	if p == nil {
		return "rule"
	}
	switch strings.ToLower(strings.TrimSpace(p.HeadingStyle)) {
	case "plain":
		return "plain"
	case "accent":
		return "accent"
	default:
		return "rule"
	}
}

func validResumePresentation(p *ResumePresentation) bool {
	if p == nil {
		return true
	}
	for _, color := range []string{p.AccentColor, p.TextColor} {
		if strings.TrimSpace(color) != "" {
			if _, ok := normalizedResumeColor(color); !ok {
				return false
			}
		}
	}
	if !validResumeEnum(p.HeaderAlignment, "left", "center", "right") {
		return false
	}
	for _, alignment := range p.SectionAlignments {
		if !validResumeEnum(alignment, "left", "center", "right") {
			return false
		}
	}
	if p.FontScale != nil &&
		(math.IsNaN(*p.FontScale) || math.IsInf(*p.FontScale, 0) || *p.FontScale < 0.85 || *p.FontScale > 1.2) {
		return false
	}
	return validResumeEnum(p.FontFamily, "serif", "sans", "mono") &&
		validResumeEnum(p.LineHeight, "compact", "comfortable", "relaxed") &&
		validResumeEnum(p.PageMargin, "narrow", "standard", "wide") &&
		validResumeEnum(p.SectionSpacing, "tight", "standard", "airy") &&
		validResumeEnum(p.HeadingStyle, "rule", "plain", "accent") &&
		validResumeEnum(p.SkillLayout, "inline", "chips", "grouped")
}

func validResumeEnum(value string, allowed ...string) bool {
	value = strings.TrimSpace(value)
	if value == "" {
		return true
	}
	for _, candidate := range allowed {
		if value == candidate {
			return true
		}
	}
	return false
}

func normalizedResumeColor(value string) (string, bool) {
	value = strings.TrimSpace(value)
	if len(value) != 7 || value[0] != '#' {
		return "", false
	}
	for _, r := range value[1:] {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')) {
			return "", false
		}
	}
	return strings.ToUpper(value[1:]), true
}
