package resume

import (
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"strings"
	"testing"
)

func classicSerifMapping() Mapping {
	return Mapping{
		TemplateID: "classic-serif",
		Contact: Contact{
			Name:     "Jordan Rivera",
			Headline: "Senior Software Development Engineer",
			Tagline:  "Java Full Stack | Product Delivery | React | AWS",
			Email:    "jordan@example.com",
			Phone:    "+1 555 0100",
			Location: "Berwyn, IL",
			Links:    []string{"linearbits.com"},
		},
		Summary: "Senior engineer shipping enterprise applications.",
		Skills: []Skill{
			{Name: "Java", Category: "Full Stack Development"},
			{Name: "React", Category: "Full Stack Development"},
			{Name: "Go", Category: "Backend and Data"},
			{Name: "Agile", Category: "parsed"},
		},
		Experience: []Experience{{
			Role: "Senior Software Engineer", Company: "Arity (Allstate)", Location: "Chicago, IL",
			Start: "April 2018", End: "June 2026",
			Bullets: []Bullet{{Text: "Owned delivery from requirements to production."}},
		}},
		Projects: []Project{{
			Name: "LinearBits", Role: "Independent Product Development", Link: "www.linearbits.com",
			Tags:    []string{"React", "Go", "PostgreSQL"},
			Bullets: []Bullet{{Text: "Built a coding interview preparation platform."}},
		}},
		Education: []Education{{
			Degree: "M.S., Computer Science", School: "Maharishi University of Management",
			Location: "Fairfield, IA", End: "2017",
		}},
		Presentation: &ResumePresentation{
			SectionTitles: map[string]string{"projects": "Selected Product Development"},
		},
	}
}

func buildDocxDocument(t *testing.T, m Mapping) []byte {
	t.Helper()
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("marshal mapping: %v", err)
	}
	data, err := BuildResumeDocx(raw)
	if err != nil {
		t.Fatalf("BuildResumeDocx: %v", err)
	}
	return data
}

func assertWellFormedXML(t *testing.T, part, content string) {
	t.Helper()
	dec := xml.NewDecoder(strings.NewReader(content))
	for {
		_, err := dec.Token()
		if errors.Is(err, io.EOF) {
			return
		}
		if err != nil {
			t.Fatalf("part %q is not well-formed XML: %v", part, err)
		}
	}
}

func TestBuildResumeDocxSectionBulletStyles(t *testing.T) {
	t.Parallel()
	m := classicSerifMapping()
	m.Presentation = &ResumePresentation{SectionBulletStyles: map[string]string{
		"experience": "square",
		"projects":   "dash",
	}}
	data := buildDocxDocument(t, m)
	numbering := readZipEntry(t, data, "word/numbering.xml")
	assertWellFormedXML(t, "word/numbering.xml", numbering)
	body := readZipEntry(t, data, "word/document.xml")
	for _, item := range []struct{ id, glyph, text string }{
		{"2", "▪", m.Experience[0].Bullets[0].Text},
		{"3", "–", m.Projects[0].Bullets[0].Text},
	} {
		if !strings.Contains(numbering, `<w:lvlText w:val="`+item.glyph+`"/>`) {
			t.Errorf("missing list for %q", item.glyph)
		}
		paragraph, _, _ := strings.Cut(body, item.text)
		if !strings.Contains(paragraph[strings.LastIndex(paragraph, "<w:p>"):], `<w:numId w:val="`+item.id+`"/>`) {
			t.Errorf("wrong list for %q", item.text)
		}
	}
}

func TestBuildResumeDocxClassicSerifLayout(t *testing.T) {
	data := buildDocxDocument(t, classicSerifMapping())
	for _, part := range []string{
		"[Content_Types].xml", "_rels/.rels", "word/document.xml",
		"word/_rels/document.xml.rels", "word/header1.xml", "word/footer1.xml", "word/footer2.xml",
		"word/numbering.xml",
	} {
		assertWellFormedXML(t, part, readZipEntry(t, data, part))
	}
	doc := readZipEntry(t, data, "word/document.xml")

	for _, want := range []string{
		// Times name and headings, Arial body.
		`w:ascii="Times New Roman"`,
		`w:ascii="Arial"`,
		`<w:sz w:val="60"/>`,
		">Jordan Rivera<",
		// Headline, tagline, one "location | phone | email | links" line.
		">Senior Software Development Engineer<",
		">Java Full Stack | Product Delivery | React | AWS<",
		">Berwyn, IL | +1 555 0100 | jordan@example.com | linearbits.com<",
		// Title-case custom heading, no rule or caps.
		">Selected Product Development<",
		// "Name | Role", then the grey "link | tags" meta line.
		">LinearBits | Independent Product Development<",
		`<w:color w:val="5C5C5C"/></w:rPr><w:t xml:space="preserve">www.linearbits.com | React, Go, PostgreSQL<`,
		// Role, then "Company | Location | Start - End".
		">Senior Software Engineer<",
		">Arity (Allstate) | Chicago, IL | April 2018 - June 2026<",
		// Real list bullets on a hanging indent.
		`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>`,
		`<w:ind w:left="245" w:hanging="245"/>`,
		// Category lines with the category bold; parser labels print plain.
		">Full Stack Development: <",
		">Java, React<",
		">Backend and Data: <",
		">Agile<",
		// One-line education: bold degree, then the rest.
		">M.S., Computer Science<",
		"> | Maharishi University of Management | Fairfield, IA | 2017<",
		// Page furniture: page-2+ header and page-number footers.
		`<w:headerReference w:type="default" r:id="rIdHeader1"/>`,
		`<w:footerReference w:type="first" r:id="rIdFooter2"/>`,
		`<w:titlePg/>`,
		`<w:pgSz w:w="12240" w:h="15840"/>`,
	} {
		if !strings.Contains(doc, want) {
			t.Errorf("classic-serif document.xml missing %q", want)
		}
	}
	for _, forbidden := range []string{`<w:caps/>`, `<w:pBdr>`, ">parsed:"} {
		if strings.Contains(doc, forbidden) {
			t.Errorf("classic-serif document.xml contains %q", forbidden)
		}
	}

	if header := readZipEntry(t, data, "word/header1.xml"); !strings.Contains(header, ">Jordan Rivera<") {
		t.Errorf("running header missing the name:\n%s", header)
	}
	if footer := readZipEntry(t, data, "word/footer1.xml"); !strings.Contains(footer, `w:instr=" PAGE "`) {
		t.Errorf("footer missing the page number field:\n%s", footer)
	}
	types := readZipEntry(t, data, "[Content_Types].xml")
	if numbering := readZipEntry(t, data, "word/numbering.xml"); !strings.Contains(numbering, `<w:numFmt w:val="bullet"/><w:lvlText w:val="•"/>`) {
		t.Errorf("numbering.xml missing the bullet level:\n%s", numbering)
	}
	for _, want := range []string{`PartName="/word/header1.xml"`, `PartName="/word/footer2.xml"`, `PartName="/word/numbering.xml"`} {
		if !strings.Contains(types, want) {
			t.Errorf("[Content_Types].xml missing %q", want)
		}
	}
}

func TestBuildResumeDocxClassicSerifHonorsHeadingStyleOverride(t *testing.T) {
	m := classicSerifMapping()
	m.Presentation.HeadingStyle = "rule"
	m.Presentation.FontFamily = "serif"
	doc := readZipEntry(t, buildDocxDocument(t, m), "word/document.xml")
	if !strings.Contains(doc, `<w:pBdr>`) {
		t.Error("rule heading style override ignored")
	}
	if strings.Contains(doc, `w:ascii="Arial"`) {
		t.Error("serif body font override ignored")
	}
}

func TestBuildResumeDocxPrintsHeadlineTaglineAndProjectRoleInEveryTemplate(t *testing.T) {
	for _, templateID := range []string{"", "classic", "modern", "minimal", "executive"} {
		t.Run(templateID, func(t *testing.T) {
			m := classicSerifMapping()
			m.TemplateID = templateID
			doc := readZipEntry(t, buildDocxDocument(t, m), "word/document.xml")
			for _, want := range []string{
				">Senior Software Development Engineer<",
				">Java Full Stack | Product Delivery | React | AWS<",
				"Independent Product Development",
			} {
				if !strings.Contains(doc, want) {
					t.Errorf("document.xml missing %q", want)
				}
			}
		})
	}
}

func TestBuildResumePDFPrintsHeadlineTaglineAndProjectRole(t *testing.T) {
	document := buildPDFString(t, classicSerifMapping())
	pdfTextOperation(t, document, "Senior Software Development Engineer")
	pdfTextOperation(t, document, "Java Full Stack | Product Delivery | React | AWS")
	pdfTextOperation(t, document, "LinearBits | Independent Product Development")
}
