package resume

import (
	"bytes"
	"fmt"
	"strings"
	"unicode/utf8"
)

// The hand-set PDF draws every template from the same walker as its DOCX
// export: the twenty catalog designs, Classic Serif among them, and the
// uploaded file's own design ("original"). Per-role faces, sizes and colours,
// flush-right dates, the template's bullet and contact separator, side
// panels, margin columns, header bands, heading treatments, a running name
// and page numbers. Nothing is embedded, so each named font falls back to the
// base-14 family that matches it.

// Bullets and separators ride through wrapping as control-character
// stand-ins (pdfSanitize strips control characters from member text, so none
// can collide) and are written as their WinAnsi codes.
const (
	pdfGlyphBullet = "\x01" // • 0x95
	pdfGlyphMiddot = "\x02" // · 0xB7
	pdfGlyphEnDash = "\x03" // – 0x96
	pdfGlyphEmDash = "\x04" // — 0x97
	pdfGlyphAngle  = "\x05" // › 0x9B
	pdfGlyphSquare = "\x06"
)

var pdfGlyphCodes = strings.NewReplacer(
	pdfGlyphBullet, `\225`, pdfGlyphMiddot, `\267`, pdfGlyphEnDash, `\226`, pdfGlyphEmDash, `\227`,
	pdfGlyphAngle, `\233`,
)

// pdfGlyph is the drawable form of a file's bullet or contact separator.
func pdfGlyph(glyph, fallback string) string {
	glyph = strings.TrimSpace(glyph)
	switch glyph {
	case "":
		return fallback
	case "·", "∙", "⋅":
		return pdfGlyphMiddot
	case "–", "‒":
		return pdfGlyphEnDash
	case "—", "―":
		return pdfGlyphEmDash
	case "›", "»":
		return pdfGlyphAngle
	case "|", "/", "-", ",", ";", "*", "+", ">", "~", ":":
		return glyph
	}
	// •, ▪, ■, ◦, ➢, ✓ … have no base-14 glyph; a bullet stands in.
	return pdfGlyphBullet
}

// Base-14 Times-Italic advance widths (units/1000) for ASCII 32..126.
var timesItalicWidths = [95]int16{
	250, 333, 420, 500, 500, 833, 778, 214, 333, 333, 500, 675, 250, 333, 250, 278,
	500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 675, 675, 675, 500,
	920, 611, 611, 667, 722, 611, 611, 722, 722, 333, 444, 667, 556, 833, 667, 722,
	611, 722, 611, 500, 556, 722, 611, 833, 611, 556, 556, 389, 278, 389, 422, 500,
	333, 500, 500, 444, 500, 444, 278, 500, 500, 278, 278, 444, 278, 722, 500, 500,
	500, 500, 389, 389, 278, 500, 444, 667, 444, 444, 389, 400, 275, 400, 541,
}

// pdfFace is one base-14 face: a family with its weight and slant.
type pdfFace struct {
	family string
	bold   bool
	italic bool
}

func (f pdfFace) resource() string {
	switch f.family {
	case "serif":
		switch {
		case f.italic:
			return "F8"
		case f.bold:
			return "F4"
		}
		return "F3"
	case "mono":
		switch {
		case f.italic:
			return "F9"
		case f.bold:
			return "F6"
		}
		return "F5"
	}
	switch {
	case f.italic:
		return "F7"
	case f.bold:
		return "F2"
	}
	return "F1"
}

func (f pdfFace) charWidth(r rune) float64 {
	mono := f.family == "mono"
	switch string(r) {
	case pdfGlyphSquare:
		return 400
	case pdfGlyphBullet:
		if mono {
			return 600
		}
		return 350
	case pdfGlyphMiddot:
		switch f.family {
		case "mono":
			return 600
		case "serif":
			return 250
		}
		return 278
	case pdfGlyphEnDash:
		switch f.family {
		case "mono":
			return 600
		case "serif":
			return 500
		}
		return 556
	case pdfGlyphEmDash:
		if mono {
			return 600
		}
		return 1000
	case pdfGlyphAngle:
		if mono {
			return 600
		}
		return 333
	}
	if f.italic && !f.bold && f.family == "serif" && r >= 32 && r <= 126 {
		return float64(timesItalicWidths[r-32])
	}
	return pdfFontCharWidth(r, f.bold, f.family)
}

func (f pdfFace) width(s string, size float64) float64 {
	var w float64
	for _, r := range s {
		w += f.charWidth(r)
	}
	return w * size / 1000
}

// pdfRun is text in one face, size and colour, with optional letter spacing
// (points added after every character). Text is already sanitised.
type pdfRun struct {
	text  string
	face  pdfFace
	size  float64
	color pdfRGB
	track float64
}

func (r pdfRun) width(s string) float64 {
	return r.face.width(s, r.size) + r.track*float64(utf8.RuneCountInString(s))
}

func pdfTextOp(buf *bytes.Buffer, run pdfRun, text string, x, baseline float64) {
	// WinAnsi has no square marker. Draw it beside the selectable text.
	if strings.HasPrefix(text, pdfGlyphSquare) {
		size := run.size * 0.4
		pdfFillRect(buf, run.color, x, baseline+run.size*0.15, size, size)
		text = strings.TrimPrefix(text, pdfGlyphSquare)
		if text == "" {
			return
		}
		x += size
	}
	literal := pdfGlyphCodes.Replace(pdfEscape(text))
	if run.track != 0 {
		fmt.Fprintf(buf, "%.4f %.4f %.4f rg BT %.2f Tc /%s %.1f Tf %.2f %.2f Td (%s) Tj 0 Tc ET\n",
			run.color.r, run.color.g, run.color.b, run.track, run.face.resource(), run.size, x, baseline, literal)
		return
	}
	fmt.Fprintf(buf, "%.4f %.4f %.4f rg BT /%s %.1f Tf %.2f %.2f Td (%s) Tj ET\n",
		run.color.r, run.color.g, run.color.b, run.face.resource(), run.size, x, baseline, literal)
}

func pdfFillRect(buf *bytes.Buffer, color pdfRGB, x, y, w, h float64) {
	fmt.Fprintf(buf, "%.4f %.4f %.4f rg %.2f %.2f %.2f %.2f re f\n", color.r, color.g, color.b, x, y, w, h)
}

func pdfStrokeLine(buf *bytes.Buffer, color pdfRGB, width, x0, y0, x1, y1 float64, dashed bool) {
	if dashed {
		fmt.Fprintf(buf, "[2 2] 0 d %.2f w %.4f %.4f %.4f RG %.2f %.2f m %.2f %.2f l S [] 0 d\n",
			width, color.r, color.g, color.b, x0, y0, x1, y1)
		return
	}
	fmt.Fprintf(buf, "%.2f w %.4f %.4f %.4f RG %.2f %.2f m %.2f %.2f l S\n",
		width, color.r, color.g, color.b, x0, y0, x1, y1)
}

// pdfDot fills a small circle (four Bézier quarters).
func pdfDot(buf *bytes.Buffer, color pdfRGB, cx, cy, r float64) {
	k := r * 0.5523
	fmt.Fprintf(buf, "%.4f %.4f %.4f rg %.2f %.2f m %.2f %.2f %.2f %.2f %.2f %.2f c %.2f %.2f %.2f %.2f %.2f %.2f c "+
		"%.2f %.2f %.2f %.2f %.2f %.2f c %.2f %.2f %.2f %.2f %.2f %.2f c f\n",
		color.r, color.g, color.b, cx+r, cy,
		cx+r, cy+k, cx+k, cy+r, cx, cy+r,
		cx-k, cy+r, cx-r, cy+k, cx-r, cy,
		cx-r, cy-k, cx-k, cy-r, cx, cy-r,
		cx+k, cy-r, cx+r, cy-k, cx+r, cy)
}

// pdfPara is one paragraph: runs wrapped to the measure, an optional hanging
// marker at the start of the measure and flush-right text on the first line.
type pdfPara struct {
	runs          []pdfRun
	alignment     string
	indent        float64
	before, after float64
	marker, right *pdfRun
	// fill shades each line across the measure (boxed headings).
	fill *pdfRGB
	// keep is more height to keep on the page with the first line.
	keep float64
}

type pdfWord struct {
	text  string
	run   int
	space bool
	width float64
}

type pdfLine struct {
	words []pdfWord
	width float64
}

// pdfMark is a place in the flow: a page and a height on it.
type pdfMark struct {
	page int
	y    float64
	set  bool
}
