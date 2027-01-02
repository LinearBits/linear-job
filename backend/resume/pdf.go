package resume

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/LinearBits/linear-job/internal/config"
)

// A minimal, dependency-free PDF writer that emits real text using the base-14
// Helvetica fonts (no font embedding needed). The output is selectable and
// machine-parseable — unlike the client's raster html2pdf export, which is an
// image and can defeat the very ATS parsing our match score optimizes for.

const (
	pdfPageW = 612.0 // US Letter @72dpi
	pdfPageH = 792.0
)

// Base-14 Helvetica advance widths (units/1000) for ASCII 32..126.
var helvWidths = [95]int16{
	278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
	556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
	1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
	667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
	333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
	556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
}

var helvBoldWidths = [95]int16{
	278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
	556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
	975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
	667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
	333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
	611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
}

var timesWidths = [95]int16{
	250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278,
	500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
	921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
	556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
	333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
	500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
}

var timesBoldWidths = [95]int16{
	250, 333, 555, 500, 500, 1000, 833, 278, 333, 333, 500, 570, 250, 333, 250, 278,
	500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 570, 570, 570, 500,
	930, 722, 667, 722, 722, 667, 611, 778, 778, 389, 500, 778, 667, 944, 722, 778,
	611, 778, 722, 556, 667, 722, 722, 1000, 722, 722, 667, 333, 278, 333, 581, 500,
	333, 500, 556, 444, 556, 444, 333, 500, 556, 278, 333, 556, 278, 833, 556, 500,
	556, 556, 444, 389, 333, 556, 500, 722, 500, 500, 444, 394, 220, 394, 520,
}

func pdfFontCharWidth(r rune, bold bool, family string) float64 {
	if r < 32 || r > 126 {
		if family == "mono" {
			return 600
		}
		return 556
	}
	if family == "mono" {
		return 600
	}
	if family == "serif" {
		if bold {
			return float64(timesBoldWidths[r-32])
		}
		return float64(timesWidths[r-32])
	}
	if bold {
		return float64(helvBoldWidths[r-32])
	}
	return float64(helvWidths[r-32])
}

// pdfSanitize maps the punctuation résumés actually contain into WinAnsi-safe
// ASCII and drops anything else, so no glyph renders as garbage.
var pdfTranslit = strings.NewReplacer(
	"—", "-", "–", "-", "‑", "-",
	"“", "\"", "”", "\"", "„", "\"",
	"‘", "'", "’", "'",
	"•", "-", "·", "-", "…", "...",
	" ", " ", "\t", " ",
	// A line break stored inside a paragraph (PDF imports keep the source's
	// wrapping) is a word boundary; dropping it with the other control
	// characters would glue "an\nOpenRTB" into "anOpenRTB".
	"\r\n", " ", "\n", " ", "\r", " ", "\v", " ", "\f", " ", "\u2028", " ", "\u2029", " ",
)

// pdfLetterTranslit folds accented Latin letters to the ASCII the base-14 fonts
// can render. Names are why this table is broad: silently deleting the "Ł" from
// "Łukasz" or the "ß" from "Straßer" corrupts a person's name on their own résumé.
var pdfLetterTranslit = strings.NewReplacer(
	// ligatures / multi-letter expansions
	"Æ", "AE", "æ", "ae", "Œ", "OE", "œ", "oe", "ß", "ss",
	"Ĳ", "IJ", "ĳ", "ij", "ﬁ", "fi", "ﬂ", "fl",
	// Latin-1 Supplement + Latin Extended-A
	"À", "A", "Á", "A", "Â", "A", "Ã", "A", "Ä", "A", "Å", "A", "Ā", "A", "Ă", "A", "Ą", "A",
	"à", "a", "á", "a", "â", "a", "ã", "a", "ä", "a", "å", "a", "ā", "a", "ă", "a", "ą", "a",
	"Ç", "C", "Ć", "C", "Č", "C", "Ĉ", "C", "Ċ", "C",
	"ç", "c", "ć", "c", "č", "c", "ĉ", "c", "ċ", "c",
	"Ð", "D", "Ď", "D", "Đ", "D", "ð", "d", "ď", "d", "đ", "d",
	"È", "E", "É", "E", "Ê", "E", "Ë", "E", "Ē", "E", "Ė", "E", "Ę", "E", "Ě", "E",
	"è", "e", "é", "e", "ê", "e", "ë", "e", "ē", "e", "ė", "e", "ę", "e", "ě", "e",
	"Ĝ", "G", "Ğ", "G", "Ģ", "G", "ĝ", "g", "ğ", "g", "ģ", "g",
	"Ĥ", "H", "ĥ", "h",
	"Ì", "I", "Í", "I", "Î", "I", "Ï", "I", "Ī", "I", "Į", "I", "İ", "I",
	"ì", "i", "í", "i", "î", "i", "ï", "i", "ī", "i", "į", "i", "ı", "i",
	"Ĵ", "J", "ĵ", "j", "Ķ", "K", "ķ", "k",
	"Ĺ", "L", "Ļ", "L", "Ľ", "L", "Ł", "L", "ĺ", "l", "ļ", "l", "ľ", "l", "ł", "l",
	"Ñ", "N", "Ń", "N", "Ņ", "N", "Ň", "N", "ñ", "n", "ń", "n", "ņ", "n", "ň", "n",
	"Ò", "O", "Ó", "O", "Ô", "O", "Õ", "O", "Ö", "O", "Ø", "O", "Ō", "O", "Ő", "O",
	"ò", "o", "ó", "o", "ô", "o", "õ", "o", "ö", "o", "ø", "o", "ō", "o", "ő", "o",
	"Ŕ", "R", "Ŗ", "R", "Ř", "R", "ŕ", "r", "ŗ", "r", "ř", "r",
	"Ś", "S", "Ş", "S", "Š", "S", "Ŝ", "S", "ś", "s", "ş", "s", "š", "s", "ŝ", "s",
	"Ţ", "T", "Ť", "T", "Ŧ", "T", "ţ", "t", "ť", "t", "ŧ", "t", "Þ", "T", "þ", "t",
	"Ù", "U", "Ú", "U", "Û", "U", "Ü", "U", "Ū", "U", "Ů", "U", "Ű", "U", "Ų", "U",
	"ù", "u", "ú", "u", "û", "u", "ü", "u", "ū", "u", "ů", "u", "ű", "u", "ų", "u",
	"Ŵ", "W", "ŵ", "w",
	"Ý", "Y", "Ŷ", "Y", "Ÿ", "Y", "ý", "y", "ŷ", "y", "ÿ", "y",
	"Ź", "Z", "Ż", "Z", "Ž", "Z", "ź", "z", "ż", "z", "ž", "z",
)

// pdfSanitize folds text down to the printable ASCII the base-14 fonts can render.
// Anything with no ASCII equivalent (CJK, Cyrillic, emoji) is dropped — Helvetica
// has no glyph for it — and the DOCX export stays the full-fidelity path.
func pdfSanitize(s string) string {
	s = pdfLetterTranslit.Replace(pdfTranslit.Replace(s))
	var b strings.Builder
	for _, r := range s {
		if r >= 32 && r <= 126 {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// pdfEscape escapes the three characters that are special inside a PDF literal string.
func pdfEscape(s string) string {
	r := strings.NewReplacer("\\", "\\\\", "(", "\\(", ")", "\\)")
	return r.Replace(s)
}

// pdfBaseFonts are the base-14 faces every page can use, as /F1, /F2, ….
var pdfBaseFonts = []string{
	"Helvetica", "Helvetica-Bold", "Times-Roman", "Times-Bold", "Courier", "Courier-Bold",
	"Helvetica-Oblique", "Times-Italic", "Courier-Oblique",
}

type pdfDoc struct {
	pages  []*bytes.Buffer
	cur    *bytes.Buffer
	y      float64
	margin float64
}

type pdfRGB struct {
	r float64
	g float64
	b float64
}

func pdfRGBFromHex(value string) (pdfRGB, bool) {
	hex, ok := normalizedResumeColor(value)
	if !ok {
		return pdfRGB{}, false
	}
	component := func(pair string) float64 {
		n, _ := strconv.ParseUint(pair, 16, 8)
		return float64(n) / 255
	}
	return pdfRGB{
		r: component(hex[0:2]),
		g: component(hex[2:4]),
		b: component(hex[4:6]),
	}, true
}

// gap moves the flow down by h points.
func (d *pdfDoc) gap(h float64) { d.y -= h }

// BuildResumePDF renders a résumé mapping into a real, selectable-text PDF in
// its template's design (the same hand-set layout its DOCX export draws),
// upgrading automatically to Typst when non-WinAnsi Unicode text is present or
// LINEAR_RESUME_PDF_ENGINE=typst is set.
func BuildResumePDF(mapping json.RawMessage) ([]byte, error) {
	if (strings.EqualFold(config.ResumePDFEngine(), "typst") || containsNonWinAnsi(mapping)) && TypstAvailable() {
		if data, err := BuildResumePDFTypst(mapping); err == nil {
			return data, nil
		}
	}
	return buildHandSetPDFFromMapping(mapping)
}

func buildHandSetPDFFromMapping(mapping json.RawMessage) ([]byte, error) {
	var m Mapping
	if err := json.Unmarshal(mapping, &m); err != nil {
		return nil, err
	}
	return buildHandSetPDF(m, templateHandSet(&m))
}

// render assembles the object graph, xref table and trailer.
func (d *pdfDoc) render() ([]byte, error) {
	var out bytes.Buffer
	out.WriteString("%PDF-1.4\n")

	nPages := len(d.pages)
	// Object ids: 1 catalog, 2 pages, the base-14 fonts, then page/content pairs.
	firstPage := 3 + len(pdfBaseFonts)
	objs := make([]string, 0, firstPage-1+nPages*2)

	kids := make([]string, nPages)
	for i := 0; i < nPages; i++ {
		kids[i] = fmt.Sprintf("%d 0 R", firstPage+i*2)
	}

	objs = append(objs, "<< /Type /Catalog /Pages 2 0 R >>")
	objs = append(objs, fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>",
		strings.Join(kids, " "), nPages))
	var fonts strings.Builder
	for i, base := range pdfBaseFonts {
		objs = append(objs, "<< /Type /Font /Subtype /Type1 /BaseFont /"+base+" /Encoding /WinAnsiEncoding >>")
		fmt.Fprintf(&fonts, " /F%d %d 0 R", i+1, 3+i)
	}

	for i, page := range d.pages {
		contentID := firstPage + 1 + i*2
		objs = append(objs, fmt.Sprintf(
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.0f %.0f] /Resources << /Font <<%s >> >> /Contents %d 0 R >>",
			pdfPageW, pdfPageH, fonts.String(), contentID))
		objs = append(objs, fmt.Sprintf("<< /Length %d >>\nstream\n%sendstream",
			page.Len(), page.String()))
	}

	offsets := make([]int, len(objs)+1)
	for i, body := range objs {
		offsets[i+1] = out.Len()
		fmt.Fprintf(&out, "%d 0 obj\n%s\nendobj\n", i+1, body)
	}

	xrefAt := out.Len()
	fmt.Fprintf(&out, "xref\n0 %d\n", len(objs)+1)
	out.WriteString("0000000000 65535 f \n")
	for i := 1; i <= len(objs); i++ {
		fmt.Fprintf(&out, "%010d 00000 n \n", offsets[i])
	}
	fmt.Fprintf(&out, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n",
		len(objs)+1, xrefAt)

	return out.Bytes(), nil
}
