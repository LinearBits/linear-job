package resume

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestTemplateCatalogCopyMatchesTheStudio(t *testing.T) {
	canonical := filepath.Join("..", "..", "web", "apps", "jobs", "shell", "resumes", "templates", "catalog.json")
	studio, err := os.ReadFile(canonical)
	if os.IsNotExist(err) {
		t.Skip("the studio's catalog is not in this checkout")
	}
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(studio, templateCatalogJSON) {
		t.Fatal("template_catalog.json drifted from web/apps/jobs/shell/resumes/templates/catalog.json: copy it over")
	}
}

func TestTemplateCatalogHasTwentySixDistinctTemplates(t *testing.T) {
	if len(templateCatalog) != 26 {
		t.Fatalf("catalog has %d templates, want 26", len(templateCatalog))
	}
	public := 0
	for id, spec := range templateCatalog {
		if catalogTemplate(id).ID != id {
			t.Errorf("%q does not resolve to itself", id)
		}
		if spec.Public {
			public++
		}
	}
	if public != 18 {
		t.Fatalf("%d public templates, want 18", public)
	}
	if catalogTemplate("no-such-template").ID != "classic" || catalogTemplate("").ID != "classic" {
		t.Fatal("unknown templates must fall back to Classic")
	}
}

// The same answers templateCatalog.ts gives for these inputs.
func TestResolveTemplateDesignMatchesTheStudio(t *testing.T) {
	classic := resolveTemplateDesign(catalogTemplate("classic"), nil)
	if classic.nameSize != 22 || classic.headingSize != 10.5 || classic.bodySize != 10.5 || classic.metaSize != 9.7 ||
		classic.lineSpacing != 1.32 || classic.marginInches != 0.75 || classic.heading != "rule" ||
		classic.headerAlign != "center" || classic.name != "#1f2937" || classic.headingColor != "#1f2937" ||
		classic.panel != "" || classic.bodyFace != "Georgia" {
		t.Fatalf("classic = %+v", classic)
	}

	scale := 1.1
	atlas := resolveTemplateDesign(catalogTemplate("atlas"), &ResumePresentation{
		AccentColor: "#0F766E", FontScale: &scale, HeadingStyle: "plain", PageMargin: "wide",
	})
	if atlas.heading != "plain" || atlas.nameSize != 30.8 || atlas.headingSize != 11 || atlas.bodySize != 11 ||
		atlas.metaSize != 10.1 || atlas.marginInches != 0.9 || atlas.accent != "#0f766e" || atlas.name != "#0f766e" ||
		atlas.panel != "#0f766e" || atlas.panelText != "#ffffff" || atlas.panelMuted != "#c3dddb" ||
		atlas.panelRule != "#93c1be" ||
		!reflect.DeepEqual(atlas.sidebar, []string{"skills", "education", "certifications", "languages"}) {
		t.Fatalf("atlas = %+v", atlas)
	}

	product := resolveTemplateDesign(catalogTemplate("product"), &ResumePresentation{FontFamily: "serif"})
	if product.bodyFamily != "serif" || product.displayFamily != "serif" || product.bodyFace != "" ||
		product.displayFace != "" || product.panel != "#e2efee" || product.panelText != "#1f2937" ||
		product.panelMuted != "#6b7280" || product.panelRule != "#0f766e" {
		t.Fatalf("product = %+v", product)
	}

	// A knob left on the template's own bucket changes nothing.
	same := resolveTemplateDesign(catalogTemplate("classic"), &ResumePresentation{
		HeadingStyle: "rule", LineHeight: "comfortable", PageMargin: "standard", FontFamily: "serif",
	})
	if same.heading != "rule" || same.lineSpacing != 1.32 || same.marginInches != 0.75 || same.bodyFace != "Georgia" {
		t.Fatalf("bucket knobs moved the design: %+v", same)
	}
}

func catalogFixture(templateID string) Mapping {
	m := classicSerifMapping()
	m.TemplateID = templateID
	m.Presentation = nil
	m.Experience = append(m.Experience, Experience{
		Role: "Software Engineer", Company: "Northwind", Location: "Remote", Start: "2015", End: "2018",
		Bullets: []Bullet{{Text: "Rebuilt the billing pipeline."}},
	})
	m.Certifications = []Certification{{Name: "AWS Certified", Issuer: "Amazon", Date: "2024"}}
	m.Languages = []string{"English", "Arabic"}
	return m
}

func TestEveryCatalogTemplateExportsReadablePDFAndDocx(t *testing.T) {
	for id := range templateCatalog {
		t.Run(id, func(t *testing.T) {
			raw, err := json.Marshal(catalogFixture(id))
			if err != nil {
				t.Fatal(err)
			}
			pdf, err := BuildResumePDF(raw)
			if err != nil {
				t.Fatalf("BuildResumePDF: %v", err)
			}
			text, err := extractPDFText(pdf)
			if err != nil {
				t.Fatalf("PDF not readable: %v", err)
			}
			lower := strings.ToLower(text)
			for _, want := range []string{"jordan rivera", "experience", "owned delivery from requirements", "rebuilt the billing pipeline", "aws certified"} {
				if !strings.Contains(lower, want) {
					t.Errorf("extracted text missing %q:\n%s", want, text)
				}
			}
			docx, err := BuildResumeDocx(raw)
			if err != nil {
				t.Fatalf("BuildResumeDocx: %v", err)
			}
			for _, part := range []string{"[Content_Types].xml", "word/document.xml", "word/numbering.xml"} {
				assertWellFormedXML(t, part, readZipEntry(t, docx, part))
			}
			doc := readZipEntry(t, docx, "word/document.xml")
			for _, want := range []string{"Jordan Rivera", "Owned delivery from requirements", "Rebuilt the billing pipeline."} {
				if !strings.Contains(doc, want) {
					t.Errorf("document.xml missing %q", want)
				}
			}

			empty, _ := json.Marshal(Mapping{TemplateID: id})
			if _, err := BuildResumePDF(empty); err != nil {
				t.Errorf("empty PDF: %v", err)
			}
			if _, err := BuildResumeDocx(empty); err != nil {
				t.Errorf("empty DOCX: %v", err)
			}
		})
	}
}

func TestSidePanelLayoutsWriteTheStoryFirst(t *testing.T) {
	document := buildPDFString(t, catalogFixture("atlas"))
	story := strings.Index(document, "(Owned delivery from requirements")
	panel := strings.Index(document, "(Full Stack Development:) Tj")
	if story < 0 || panel < 0 || story > panel {
		t.Fatalf("story at %d, panel skills at %d: the story must come first", story, panel)
	}
	// Atlas's navy panel bleeds from the left edge to the page foot.
	if !strings.Contains(document, "0.1176 0.2275 0.3725 rg 0.00 0.00 ") {
		t.Error("atlas panel fill missing")
	}
	// Panel text is white on navy.
	if op := pdfTextOperation(t, document, "English"); !strings.HasPrefix(op, "1.0000 1.0000 1.0000 rg") {
		t.Errorf("panel text = %q, want white", op)
	}
	extracted, err := extractPDFText([]byte(document))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Index(extracted, "Owned delivery") > strings.Index(extracted, "English") {
		t.Errorf("extraction reads the panel before the story:\n%s", extracted)
	}

	// The story column sits right of the panel; the right-panel layout mirrors it.
	if x, _ := pdfTextExtent(t, document, "Senior Software Engineer"); x < 43.2+pdfSidebarW {
		t.Errorf("atlas story starts at %.2f, inside the panel", x)
	}
	product := buildPDFString(t, catalogFixture("product"))
	if _, right := pdfTextExtent(t, product, "Senior Software Engineer"); right > pdfPageW-43.2-pdfSidebarW {
		t.Errorf("product story reaches %.2f, into the right panel", right)
	}

	doc := readZipEntry(t, buildDocxDocument(t, catalogFixture("atlas")), "word/document.xml")
	if !strings.Contains(doc, `<w:shd w:val="clear" w:color="auto" w:fill="1E3A5F"/>`) || !strings.Contains(doc, "<w:tbl>") {
		t.Error("atlas DOCX misses its shaded panel cell")
	}
}

func TestBandAndSplitHeaders(t *testing.T) {
	horizon := buildPDFString(t, catalogFixture("horizon"))
	if !strings.Contains(horizon, "0.1137 0.3059 0.8471 rg 0.00 ") {
		t.Error("horizon's band fill missing")
	}
	if op := pdfTextOperation(t, horizon, "Jordan Rivera"); !strings.HasPrefix(op, "1.0000 1.0000 1.0000 rg") {
		t.Errorf("band name = %q, want white", op)
	}
	if doc := readZipEntry(t, buildDocxDocument(t, catalogFixture("horizon")), "word/document.xml"); !strings.Contains(doc, `w:fill="1D4ED8"`) {
		t.Error("horizon DOCX band shading missing")
	}

	faang := buildPDFString(t, catalogFixture("faang"))
	margin := 792.0 / 20 // 0.55in
	if x, _ := pdfTextExtent(t, faang, "Jordan Rivera"); math.Abs(x-margin) > 0.05 {
		t.Errorf("split name starts at %.2f, want %.2f", x, margin)
	}
	for _, item := range []string{"jordan@example.com", "+1 555 0100", "linearbits.com", "Berwyn, IL"} {
		if _, right := pdfTextExtent(t, faang, item); math.Abs(right-(pdfPageW-margin)) > 0.05 {
			t.Errorf("split contact %q ends at %.2f, want flush right", item, right)
		}
	}
}

func TestMarginColumns(t *testing.T) {
	// Academic: each entry's dates in their own column (wrapping inside it),
	// the entry beside them.
	academic := buildPDFString(t, catalogFixture("academic"))
	margin := 1152.0 / 20 // 0.8in
	if x, right := pdfTextExtent(t, academic, "April 2018 -"); math.Abs(x-margin) > 0.05 || right > margin+pdfGutterDatesW {
		t.Errorf("academic dates at %.2f, want the margin %.2f", x, margin)
	}
	if x, _ := pdfTextExtent(t, academic, "Senior Software Engineer"); math.Abs(x-(margin+pdfGutterDatesW)) > 0.05 {
		t.Errorf("academic entry at %.2f, want %.2f", x, margin+pdfGutterDatesW)
	}
	// Timeline: a dot per entry and the line through them.
	timeline := buildPDFString(t, catalogFixture("timeline"))
	if strings.Count(timeline, " c f\n") < 2 || !strings.Contains(timeline, "1.00 w 0.0157 0.4706 0.3412 RG") {
		t.Error("timeline dots or line missing")
	}
	if doc := readZipEntry(t, buildDocxDocument(t, catalogFixture("timeline")), "word/document.xml"); !strings.Contains(doc, `<w:tcBorders><w:left w:val="single" w:sz="12"`) {
		t.Error("timeline DOCX line missing")
	}
	// Swiss: section titles in the margin column, content beside them.
	swiss := buildPDFString(t, catalogFixture("swiss"))
	swissMargin := 936.0 / 20 // 0.65in
	if x, _ := pdfTextExtent(t, swiss, "EXPERIENCE"); math.Abs(x-swissMargin) > 0.05 {
		t.Errorf("swiss title at %.2f, want %.2f", x, swissMargin)
	}
	if x, _ := pdfTextExtent(t, swiss, "Senior Software Engineer"); math.Abs(x-(swissMargin+pdfGutterTitleW)) > 0.05 {
		t.Errorf("swiss content at %.2f, want %.2f", x, swissMargin+pdfGutterTitleW)
	}
	// A long title eases its spacing to fit the column rather than break a word.
	if x0, x1 := pdfTextExtent(t, swiss, "CERTIFICATIONS"); x1-x0 > pdfGutterTitleW-12+0.05 {
		t.Errorf("swiss CERTIFICATIONS spans %.2f, wider than its column", x1-x0)
	}
}

func TestIvyLeadsWithTheFirm(t *testing.T) {
	ivy := buildPDFString(t, catalogFixture("ivy"))
	firm := strings.Index(ivy, "(Arity \\(Allstate\\)) Tj")
	role := strings.Index(ivy, "(Senior Software Engineer) Tj")
	if firm < 0 || role < 0 || firm > role {
		t.Fatalf("firm at %d, role at %d: Ivy leads with the firm", firm, role)
	}
	if op := pdfTextOperation(t, ivy, "Senior Software Engineer"); !strings.Contains(op, "/F8 ") {
		t.Errorf("role %q, want Garamond's italic (Times-Italic)", op)
	}
	if _, right := pdfTextExtent(t, ivy, "Chicago, IL"); math.Abs(right-(pdfPageW-54)) > 0.05 {
		t.Errorf("place ends at %.2f, want flush right", right)
	}
	// Education leads with the school too; its dates take the meta style.
	school := strings.Index(ivy, "(Maharishi University of Management) Tj")
	degree := strings.Index(ivy, "(M.S., Computer Science) Tj")
	if school < 0 || degree < 0 || school > degree {
		t.Errorf("school at %d, degree at %d: Ivy education leads with the school", school, degree)
	}
	if op := pdfTextOperation(t, ivy, "2017"); !strings.HasPrefix(op, "0.2157 0.2549 0.3176 rg") || !strings.Contains(op, "/F8 10.0 Tf") {
		t.Errorf("education dates %q, want the muted italic meta style", op)
	}
	if _, right := pdfTextExtent(t, ivy, "Fairfield, IA"); math.Abs(right-(pdfPageW-54)) > 0.05 {
		t.Errorf("school place ends at %.2f, want flush right", right)
	}
	doc := readZipEntry(t, buildDocxDocument(t, catalogFixture("ivy")), "word/document.xml")
	if strings.Index(doc, ">Arity (Allstate)<") > strings.Index(doc, ">Senior Software Engineer<") {
		t.Error("Ivy DOCX does not lead with the firm")
	}
	if strings.Index(doc, ">Maharishi University of Management<") > strings.Index(doc, ">M.S., Computer Science<") {
		t.Error("Ivy DOCX education does not lead with the school")
	}
}

func TestHeadingTreatments(t *testing.T) {
	bold := buildPDFString(t, catalogFixture("bold"))
	for i := 1; i <= 3; i++ {
		if !strings.Contains(bold, fmt.Sprintf("(%02d) Tj", i)) {
			t.Errorf("bold misses section number %02d", i)
		}
	}
	if doc := readZipEntry(t, buildDocxDocument(t, catalogFixture("bold")), "word/document.xml"); !strings.Contains(doc, ">01  <") {
		t.Error("bold DOCX misses its section numbers")
	}
	// Tracking: Classic's spaced name (0.08em of 22pt) and headings.
	classic := buildPDFString(t, catalogFixture("classic"))
	if op := pdfTextOperation(t, classic, "JORDAN RIVERA"); !strings.Contains(op, "BT 1.76 Tc ") || !strings.Contains(op, " 0 Tc ET") {
		t.Errorf("name tracking missing: %q", op)
	}
	if doc := readZipEntry(t, buildDocxDocument(t, catalogFixture("classic")), "word/document.xml"); !strings.Contains(doc, `<w:spacing w:val="35"/>`) {
		t.Error("classic DOCX name tracking missing")
	}
	// Executive's double rule, Mono's dashed one, Elegant's hairlines above and below.
	if executive := buildPDFString(t, catalogFixture("executive")); strings.Count(executive, "0.50 w 0.1176 0.1647 0.2667 RG") < 2 {
		t.Error("executive double rule missing")
	}
	if mono := buildPDFString(t, catalogFixture("mono")); !strings.Contains(mono, "[2 2] 0 d") {
		t.Error("mono dashed rule missing")
	}
	elegant := buildPDFString(t, catalogFixture("elegant"))
	left, right := pdfTextExtent(t, elegant, "EXPERIENCE")
	if mid := (left + right) / 2; math.Abs(mid-pdfPageW/2) > 0.6 {
		t.Errorf("elegant title midpoint %.2f, want centred", mid)
	}
	// Slate's tinted box and Modern's accent bar.
	if slate := buildPDFString(t, catalogFixture("slate")); !strings.Contains(slate, "0.9059 0.9098 0.9216 rg") {
		t.Error("slate box tint missing")
	}
	if modern := buildPDFString(t, catalogFixture("modern")); !strings.Contains(modern, "0.2627 0.2196 0.7922 rg") ||
		!strings.Contains(modern, " 3.00 ") {
		t.Error("modern accent bar missing")
	}
}

func TestDesignAccentRecoloursHeadingsAndPanel(t *testing.T) {
	m := catalogFixture("atlas")
	m.Presentation = &ResumePresentation{AccentColor: "#7C2D12"}
	document := buildPDFString(t, m)
	const accent = "0.4863 0.1765 0.0706 rg"
	if op := pdfTextOperation(t, document, "EXPERIENCE"); !strings.HasPrefix(op, accent) {
		t.Errorf("heading %q, want the new accent", op)
	}
	if !strings.Contains(document, accent+" 0.00 0.00 ") {
		t.Error("panel did not follow the accent")
	}
}

func TestRedesignPromptOffersEveryTemplate(t *testing.T) {
	prompt, err := os.ReadFile(filepath.Join("..", "internal", "jobai", "resume_patch.go"))
	if err != nil {
		t.Fatal(err)
	}
	for id := range templateCatalog {
		if !bytes.Contains(prompt, []byte(fmt.Sprintf("%q", id))) {
			t.Errorf("the redesign prompt does not name %q", id)
		}
		if got := sanitizeDesignRecommendation(ResumeDesignRecommendation{TemplateID: id}, Mapping{}); got.TemplateID != id {
			t.Errorf("a suggested %q became %q", id, got.TemplateID)
		}
	}
}

func TestRedesignGoalsPickTheirTemplate(t *testing.T) {
	for goal, want := range map[string]string{"graduate": "graduate", "federal": "federal", "pivot": "pivot", "academic": "academic"} {
		got := HeuristicRedesignRecommendation(Mapping{}, "", "", "Preferred template aesthetic: "+goal)
		if got.TemplateID != want {
			t.Errorf("goal %q picked %q, want %q", goal, got.TemplateID, want)
		}
	}
	// A summary that mentions a federal client is not a request for that layout.
	if got := HeuristicRedesignRecommendation(Mapping{Summary: "Built payroll for a federal agency."}, "", "", ""); got.TemplateID == "federal" {
		t.Error("the summary picked the government layout")
	}
}

func TestNewSingleColumnTemplates(t *testing.T) {
	// Executive Brief leads with the firm and stacks contact details flush right.
	briefing := buildPDFString(t, catalogFixture("briefing"))
	firm, role := strings.Index(briefing, "(Arity \\(Allstate\\)) Tj"), strings.Index(briefing, "(Senior Software Engineer) Tj")
	if firm < 0 || role < 0 || firm > role {
		t.Errorf("briefing: firm at %d, role at %d, want the firm first", firm, role)
	}
	margin := 0.55 * 72
	if _, right := pdfTextExtent(t, briefing, "jordan@example.com"); math.Abs(right-(pdfPageW-margin)) > 0.05 {
		t.Errorf("briefing contact ends at %.2f, want flush right", right)
	}
	// Government and the Research CV number their pages; the others do not.
	for id, want := range map[string]bool{"federal": true, "scholar": true, "graduate": false, "pivot": false, "principal": false} {
		spec := catalogTemplate(id)
		if spec.PageNumbers != want || spec.RunningHeader != want {
			t.Errorf("%s: page numbers %v, running header %v, want both %v", id, spec.PageNumbers, spec.RunningHeader, want)
		}
	}
	// Career Change draws each heading on a tint of its accent.
	if pivot := buildPDFString(t, catalogFixture("pivot")); !strings.Contains(pivot, "0.9294 0.8980 0.9804 rg") {
		t.Error("pivot heading tint missing")
	}
}
