package resume

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// handSetLayout is a hand-set design resolved for one résumé: the spec, the
// presentation it scales by, and the body text and accent colours.
type handSetLayout struct {
	spec      handSetSpec
	style     docxPresentation
	textColor string
	accent    string
}

// handSetWriter draws one hand-set layout (Classic Serif, or the uploaded
// file's own design). walkHandSet decides what goes on the page and in what
// order; the DOCX and PDF writers decide how it looks, so the two exports
// cannot drift apart.
type handSetWriter interface {
	header(name, headline, tagline string, contact []string, alignment string)
	sectionTitle(title, alignment string)
	// entry is a bold title line (parts joined by the layout's separator) over
	// a muted meta line; dates, when given, sit flush right on the title line.
	entry(title, meta []string, dates, alignment string)
	bullet(text, alignment, glyph string)
	// bodyText is a paragraph of body text, led by a bold "label: " when given.
	bodyText(label, text, alignment string)
	// education is the bold degree and the rest on one line with the dates
	// flush right, then the details in the meta style.
	education(degree string, rest []string, dates, details, alignment string)
	// firm is a Harvard-style entry: the organisation in bold with its place
	// flush right, then the role in italics with the dates flush right (in
	// the meta style when metaDates, as education sets them).
	firm(org, place, role, dates, alignment string, metaDates bool)
	// column moves the writer into the main column or the side panel, or
	// ("") back out to the full page; only side-panel layouts call it.
	column(which string)
}

// titleCaseWords capitalises the first letter of each word and leaves the
// rest as written, like CSS text-transform: capitalize.
func titleCaseWords(text string) string {
	words := strings.Split(text, " ")
	for i, word := range words {
		if r, size := utf8.DecodeRuneInString(word); size > 0 && unicode.IsLower(r) {
			words[i] = string(unicode.ToUpper(r)) + word[size:]
		}
	}
	return strings.Join(words, " ")
}

// presentParts trims each item and drops the blank ones.
func presentParts(items []string) []string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		if text := strings.TrimSpace(item); text != "" {
			out = append(out, text)
		}
	}
	return out
}

func walkHandSet(m Mapping, spec handSetSpec, w handSetWriter) {
	name := strings.TrimSpace(m.Contact.Name)
	if name == "" {
		name = "Resume"
	}
	w.header(name, strings.TrimSpace(m.Contact.Headline), strings.TrimSpace(m.Contact.Tagline),
		presentParts(orderedContact(m.Contact, spec.contactOrder)), spec.headerAlign)

	// A side-panel layout writes the story first, then the panel, so a reader
	// of the text (an ATS) meets the experience before the skills list.
	panel := map[string]bool{}
	if strings.HasPrefix(spec.layout, "sidebar") {
		for _, section := range spec.sidebarSections {
			panel[section] = true
		}
	}
	if len(panel) == 0 {
		walkHandSetSections(m, spec, w, func(string) bool { return true })
		return
	}
	w.column("main")
	walkHandSetSections(m, spec, w, func(section string) bool { return !panel[section] })
	w.column("sidebar")
	walkHandSetSections(m, spec, w, func(section string) bool { return panel[section] })
	w.column("")
}

func sectionBullet(p *ResumePresentation, section, fallback string) string {
	if p != nil {
		switch p.SectionBulletStyles[section] {
		case "round":
			return "•"
		case "square":
			return "▪"
		case "dash":
			return "–"
		}
	}
	return fallback
}

func walkHandSetSections(m Mapping, spec handSetSpec, w handSetWriter, include func(string) bool) {
	dates := func(start, end string, openEnded bool) (inline, right string) {
		value := serifDates(start, end, openEnded)
		if spec.dateRight {
			return "", value
		}
		return value, ""
	}
	for _, section := range resolvedResumeSectionOrder(m.Presentation) {
		if resumeSectionHidden(m.Presentation, section) || !include(section) {
			continue
		}
		alignment := resumeSectionAlignment(m.Presentation, section)
		glyph := sectionBullet(m.Presentation, section, spec.bullet)
		bullets := func(items []Bullet) {
			for _, item := range items {
				if text := strings.TrimSpace(item.Text); text != "" {
					w.bullet(text, alignment, glyph)
				}
			}
		}
		stringSection := func(title string, items []string) {
			wrote := false
			for _, item := range items {
				if text := strings.TrimSpace(item); text != "" {
					if !wrote {
						w.sectionTitle(title, alignment)
						wrote = true
					}
					w.bullet(text, alignment, glyph)
				}
			}
		}
		title := func(fallback string) string { return resumeSectionTitle(m.Presentation, section, fallback) }
		switch section {
		case "summary":
			if summary := strings.TrimSpace(m.Summary); summary != "" {
				w.sectionTitle(title("Summary"), alignment)
				w.bodyText("", summary, alignment)
			}
		case "skills":
			lines := skillLines(m.Skills)
			if len(lines) == 0 {
				continue
			}
			w.sectionTitle(title("Skills"), alignment)
			for _, line := range lines {
				w.bodyText(line.category, line.names, alignment)
			}
		case "experience":
			wrote := false
			for _, experience := range m.Experience {
				if spec.companyFirst {
					org := strings.TrimSpace(experience.Company)
					role := strings.TrimSpace(experience.Role)
					when := serifDates(experience.Start, experience.End, true)
					if org == "" && role == "" && when == "" && len(experience.Bullets) == 0 {
						continue
					}
					if !wrote {
						w.sectionTitle(title("Experience"), alignment)
						wrote = true
					}
					w.firm(org, strings.TrimSpace(experience.Location), role, when, alignment, false)
					bullets(experience.Bullets)
					continue
				}
				role := strings.TrimSpace(experience.Role)
				company := strings.TrimSpace(experience.Company)
				head := role
				if head == "" {
					head = company
					company = ""
				}
				inline, right := dates(experience.Start, experience.End, true)
				meta := presentParts([]string{company, experience.Location, inline})
				if head == "" && len(meta) == 0 && right == "" && len(experience.Bullets) == 0 {
					continue
				}
				if !wrote {
					w.sectionTitle(title("Experience"), alignment)
					wrote = true
				}
				w.entry(presentParts([]string{head}), meta, right, alignment)
				bullets(experience.Bullets)
			}
		case "projects":
			wrote := false
			for _, project := range m.Projects {
				head := presentParts([]string{project.Name, project.Role})
				meta := presentParts([]string{project.Link, joinNonEmpty(project.Tags, ", ")})
				if len(head) == 0 && len(meta) == 0 && len(project.Bullets) == 0 {
					continue
				}
				if !wrote {
					w.sectionTitle(title("Projects"), alignment)
					wrote = true
				}
				w.entry(head, meta, "", alignment)
				bullets(project.Bullets)
			}
		case "education":
			wrote := false
			for _, education := range m.Education {
				if spec.companyFirst {
					school := strings.TrimSpace(education.School)
					degree := strings.TrimSpace(education.Degree)
					when := serifDates(education.Start, education.End, false)
					details := strings.TrimSpace(education.Details)
					if school == "" && degree == "" && when == "" && details == "" {
						continue
					}
					if !wrote {
						w.sectionTitle(title("Education"), alignment)
						wrote = true
					}
					w.firm(school, strings.TrimSpace(education.Location), degree, when, alignment, true)
					if details != "" {
						w.education("", nil, "", details, alignment)
					}
					continue
				}
				degree := strings.TrimSpace(education.Degree)
				inline, right := dates(education.Start, education.End, false)
				rest := presentParts([]string{education.School, education.Location, inline})
				details := strings.TrimSpace(education.Details)
				if degree == "" && len(rest) == 0 && details == "" && right == "" {
					continue
				}
				if !wrote {
					w.sectionTitle(title("Education"), alignment)
					wrote = true
				}
				w.education(degree, rest, right, details, alignment)
			}
		case "certifications":
			wrote := false
			for _, certification := range m.Certifications {
				name := strings.TrimSpace(certification.Name)
				meta := presentParts([]string{certification.Issuer, certification.Date, certification.URL})
				if name == "" && len(meta) == 0 {
					continue
				}
				if !wrote {
					w.sectionTitle(title("Certifications"), alignment)
					wrote = true
				}
				w.entry(presentParts([]string{name}), meta, "", alignment)
			}
		case "awards":
			stringSection(title("Awards"), m.Awards)
		case "publications":
			stringSection(title("Publications"), m.Publications)
		case "languages":
			stringSection(title("Languages"), m.Languages)
		}
	}
}
