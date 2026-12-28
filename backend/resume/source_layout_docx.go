package resume

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// The DOCX layout reader resolves each paragraph's effective formatting the
// way Word does — document defaults, then the paragraph style's basedOn chain,
// then the run style, then direct formatting — and turns paragraphs into
// layout lines. Word lays pages out itself, so lines carry no geometry.

const (
	maxDOCXStylesBytes    = 4 << 20
	maxDOCXSidePartBytes  = 2 << 20
	maxDOCXLayoutParas    = 2_000
	maxDOCXStyleChainHops = 16
	// Header and footer parts read, the bytes read from each, and the header
	// text kept for spotting a running name.
	maxDOCXFurnitureParts = 6
	maxDOCXFurnitureBytes = 256 << 10
	maxDOCXHeaderText     = 4 << 10
	// docxColumnCellParas: a table cell this full is a page column, not a
	// role | dates row.
	docxColumnCellParas = 6
)

var errDOCXNoDocument = errors.New("docx missing document.xml")

type docxRunProps struct {
	font, themeFont string
	halfPt          int
	bold, italic    *bool
	caps            *bool
	color           string
	style           string
}

func (p *docxRunProps) merge(o docxRunProps) {
	if o.font != "" {
		p.font, p.themeFont = o.font, ""
	}
	if o.themeFont != "" && o.font == "" {
		p.themeFont, p.font = o.themeFont, ""
	}
	if o.halfPt > 0 {
		p.halfPt = o.halfPt
	}
	if o.bold != nil {
		p.bold = o.bold
	}
	if o.italic != nil {
		p.italic = o.italic
	}
	if o.caps != nil {
		p.caps = o.caps
	}
	if o.color != "" {
		p.color = o.color
	}
}

type docxParaProps struct {
	style                   string
	jc                      string
	borderTop, borderBottom *bool
	before, after, line     int // twips; -1 unset
	lineRule                string
	numID, ilvl             string
	rightTab                *bool
	outline                 *int
}

func newDocxParaProps() docxParaProps {
	return docxParaProps{before: -1, after: -1, line: -1}
}

func (p *docxParaProps) merge(o docxParaProps) {
	if o.jc != "" {
		p.jc = o.jc
	}
	if o.borderTop != nil {
		p.borderTop = o.borderTop
	}
	if o.borderBottom != nil {
		p.borderBottom = o.borderBottom
	}
	if o.before >= 0 {
		p.before = o.before
	}
	if o.after >= 0 {
		p.after = o.after
	}
	if o.line >= 0 {
		p.line, p.lineRule = o.line, o.lineRule
	}
	if o.numID != "" {
		p.numID = o.numID
	}
	if o.ilvl != "" {
		p.ilvl = o.ilvl
	}
	if o.rightTab != nil {
		p.rightTab = o.rightTab
	}
	if o.outline != nil {
		p.outline = o.outline
	}
}

type docxStyleDef struct {
	id, name, basedOn, kind string
	isDefault               bool
	para                    docxParaProps
	run                     docxRunProps
}

type docxBullet struct {
	format string
	text   string
	font   string
}

type docxReader struct {
	styles       map[string]*docxStyleDef
	defaultPara  string
	defaultsRun  docxRunProps
	defaultsPara docxParaProps
	majorFont    string
	minorFont    string
	numToAbs     map[string]string
	abstractLvls map[string]map[string]docxBullet
}

func xmlAttr(el xml.StartElement, local string) (string, bool) {
	for _, attr := range el.Attr {
		if attr.Name.Local == local {
			return attr.Value, true
		}
	}
	return "", false
}

// docxOnOff reads a toggle element (<w:b/>, <w:b w:val="0"/>).
func docxOnOff(el xml.StartElement) *bool {
	v, ok := xmlAttr(el, "val")
	on := !ok || !(v == "0" || strings.EqualFold(v, "false") || strings.EqualFold(v, "off") || v == "none")
	return &on
}

func docxInt(el xml.StartElement, local string) int {
	v, ok := xmlAttr(el, local)
	if !ok {
		return -1
	}
	n, err := strconv.Atoi(strings.TrimSpace(v))
	if err != nil {
		f, ferr := strconv.ParseFloat(strings.TrimSpace(v), 64)
		if ferr != nil {
			return -1
		}
		return int(f)
	}
	return n
}

// parseRunProps reads an rPr element; the decoder sits just past its start.
func parseRunProps(dec *xml.Decoder) docxRunProps {
	var p docxRunProps
	depth := 1
	for depth > 0 {
		tok, err := dec.Token()
		if err != nil {
			return p
		}
		switch t := tok.(type) {
		case xml.StartElement:
			depth++
			switch t.Name.Local {
			case "rStyle":
				p.style, _ = xmlAttr(t, "val")
			case "rPrChange":
				// A tracked change holds the formatting before the edit.
				_ = dec.Skip()
				depth--
			case "rFonts":
				// As in Word, a theme attribute wins over the explicit face.
				if v, ok := xmlAttr(t, "asciiTheme"); ok && v != "" {
					p.themeFont = v
				} else if v, ok := xmlAttr(t, "ascii"); ok && v != "" {
					p.font = v
				} else if v, ok := xmlAttr(t, "hAnsiTheme"); ok && v != "" {
					p.themeFont = v
				} else if v, ok := xmlAttr(t, "hAnsi"); ok && v != "" {
					p.font = v
				}
			case "sz":
				if n := docxInt(t, "val"); n > 0 {
					p.halfPt = n
				}
			case "b":
				p.bold = docxOnOff(t)
			case "i":
				p.italic = docxOnOff(t)
			case "caps":
				p.caps = docxOnOff(t)
			case "color":
				if v, ok := xmlAttr(t, "val"); ok && !strings.EqualFold(v, "auto") {
					p.color = v
				}
			}
		case xml.EndElement:
			depth--
		}
	}
	return p
}

// parseParaProps reads a pPr element; the decoder sits just past its start.
func parseParaProps(dec *xml.Decoder) docxParaProps {
	p := newDocxParaProps()
	depth := 1
	inBorder := false
	for depth > 0 {
		tok, err := dec.Token()
		if err != nil {
			return p
		}
		switch t := tok.(type) {
		case xml.StartElement:
			depth++
			switch t.Name.Local {
			case "rPr":
				_ = parseRunProps(dec)
				depth--
			case "pPrChange", "sectPrChange", "numberingChange":
				// A tracked change holds the formatting before the edit.
				_ = dec.Skip()
				depth--
			case "pStyle":
				p.style, _ = xmlAttr(t, "val")
			case "jc":
				p.jc, _ = xmlAttr(t, "val")
			case "pBdr":
				inBorder = true
			case "top", "bottom":
				if inBorder {
					v, _ := xmlAttr(t, "val")
					on := v != "" && v != "nil" && v != "none"
					if t.Name.Local == "top" {
						p.borderTop = &on
					} else {
						p.borderBottom = &on
					}
				}
			case "spacing":
				p.before = docxInt(t, "before")
				p.after = docxInt(t, "after")
				if line := docxInt(t, "line"); line > 0 {
					p.line = line
					p.lineRule, _ = xmlAttr(t, "lineRule")
				}
			case "numId":
				p.numID, _ = xmlAttr(t, "val")
			case "ilvl":
				p.ilvl, _ = xmlAttr(t, "val")
			case "tab":
				v, _ := xmlAttr(t, "val")
				if v == "right" || v == "end" {
					on := true
					p.rightTab = &on
				}
			case "outlineLvl":
				if n := docxInt(t, "val"); n >= 0 {
					p.outline = &n
				}
			}
		case xml.EndElement:
			depth--
			if t.Name.Local == "pBdr" {
				inBorder = false
			}
		}
	}
	return p
}

func readDOCXZipFile(f *zip.File, name string, limit int64) ([]byte, error) {
	if database.Uint64LimitCheck(f.UncompressedSize64, limit) {
		return nil, fmt.Errorf("%s is larger than %d bytes", name, limit)
	}
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("%s is larger than %d bytes", name, limit)
	}
	return data, nil
}

func readZipPart(zr *zip.Reader, name string, limit int64) ([]byte, error) {
	for _, f := range zr.File {
		if f.Name != name {
			continue
		}
		return readDOCXZipFile(f, name, limit)
	}
	return nil, nil
}

func (r *docxReader) readStyles(data []byte) {
	if len(data) == 0 {
		return
	}
	dec := xml.NewDecoder(bytes.NewReader(data)) //nolint:gosec // G709: size-capped OOXML part from validated zip archive.
	var cur *docxStyleDef
	inDefaultsRun, inDefaultsPara := false, false
	for {
		tok, err := dec.Token()
		if err != nil {
			return
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "rPrDefault":
				inDefaultsRun = true
			case "pPrDefault":
				inDefaultsPara = true
			case "style":
				id, _ := xmlAttr(t, "styleId")
				kind, _ := xmlAttr(t, "type")
				def, _ := xmlAttr(t, "default")
				cur = &docxStyleDef{id: id, kind: kind, isDefault: def == "1" || def == "true", para: newDocxParaProps()}
				if len(r.styles) < 4_000 {
					r.styles[id] = cur
				}
				if cur.isDefault && kind == "paragraph" {
					r.defaultPara = id
				}
			case "name":
				if cur != nil {
					cur.name, _ = xmlAttr(t, "val")
				}
			case "basedOn":
				if cur != nil {
					cur.basedOn, _ = xmlAttr(t, "val")
				}
			case "rPr":
				props := parseRunProps(dec)
				switch {
				case cur != nil:
					cur.run = props
				case inDefaultsRun:
					r.defaultsRun = props
				}
			case "pPr":
				props := parseParaProps(dec)
				switch {
				case cur != nil:
					cur.para = props
				case inDefaultsPara:
					r.defaultsPara = props
				}
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "rPrDefault":
				inDefaultsRun = false
			case "pPrDefault":
				inDefaultsPara = false
			case "style":
				cur = nil
			}
		}
	}
}

func (r *docxReader) readTheme(data []byte) {
	if len(data) == 0 {
		return
	}
	dec := xml.NewDecoder(bytes.NewReader(data)) //nolint:gosec // G709: size-capped OOXML part from validated zip archive.
	section := ""
	for {
		tok, err := dec.Token()
		if err != nil {
			return
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "majorFont", "minorFont":
				section = t.Name.Local
			case "latin":
				face, _ := xmlAttr(t, "typeface")
				if section == "majorFont" && r.majorFont == "" {
					r.majorFont = face
				} else if section == "minorFont" && r.minorFont == "" {
					r.minorFont = face
				}
			}
		case xml.EndElement:
			if t.Name.Local == "majorFont" || t.Name.Local == "minorFont" {
				section = ""
			}
		}
	}
}

func (r *docxReader) readNumbering(data []byte) {
	if len(data) == 0 {
		return
	}
	dec := xml.NewDecoder(bytes.NewReader(data)) //nolint:gosec // G709: size-capped OOXML part from validated zip archive.
	abstractID, numID, lvl := "", "", ""
	var current docxBullet
	for {
		tok, err := dec.Token()
		if err != nil {
			return
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "abstractNum":
				abstractID, _ = xmlAttr(t, "abstractNumId")
				if r.abstractLvls[abstractID] == nil && len(r.abstractLvls) < 500 {
					r.abstractLvls[abstractID] = map[string]docxBullet{}
				}
			case "lvl":
				lvl, _ = xmlAttr(t, "ilvl")
				current = docxBullet{}
			case "numFmt":
				current.format, _ = xmlAttr(t, "val")
			case "lvlText":
				current.text, _ = xmlAttr(t, "val")
			case "rFonts":
				if lvl != "" {
					if v, ok := xmlAttr(t, "ascii"); ok {
						current.font = v
					}
				}
			case "num":
				numID, _ = xmlAttr(t, "numId")
			case "abstractNumId":
				if numID != "" {
					r.numToAbs[numID], _ = xmlAttr(t, "val")
				}
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "lvl":
				if levels := r.abstractLvls[abstractID]; levels != nil && lvl != "" {
					levels[lvl] = current
				}
				lvl = ""
			case "abstractNum":
				abstractID = ""
			case "num":
				numID = ""
			}
		}
	}
}

// symbolGlyph maps Symbol / Wingdings private-use bullets to what they draw.
func symbolGlyph(text, font string) string {
	runes := []rune(text)
	if len(runes) == 0 {
		return "•"
	}
	r := runes[0]
	code := r
	if r >= 0xF000 && r <= 0xF0FF {
		code = r - 0xF000
	}
	lower := strings.ToLower(font)
	switch {
	case strings.Contains(lower, "wingdings"):
		switch code {
		case 0xA7:
			return "▪"
		case 0xD8:
			return "➢"
		case 0xFC:
			return "✓"
		case 0x76:
			return "❖"
		case 0x71:
			return "❑"
		case 0x6E:
			return "■"
		case 0x6C:
			return "●"
		case 0xA8:
			return "◦"
		case 0xE0, 0xE8:
			return "➢"
		}
		return "•"
	case strings.Contains(lower, "symbol"):
		return "•"
	case strings.Contains(lower, "courier") && r == 'o':
		return "◦"
	}
	if r >= 0xE000 && r <= 0xF8FF {
		return "•"
	}
	return string(runes[0])
}

func (r *docxReader) bulletFor(numID, ilvl string) (docxBullet, bool) {
	if numID == "" || numID == "0" {
		return docxBullet{}, false
	}
	if ilvl == "" {
		ilvl = "0"
	}
	levels := r.abstractLvls[r.numToAbs[numID]]
	if levels == nil {
		return docxBullet{format: "bullet", text: "•"}, true
	}
	b, ok := levels[ilvl]
	if !ok {
		return docxBullet{format: "bullet", text: "•"}, true
	}
	return b, true
}

// styleChain lists a style and its basedOn ancestors, root first.
func (r *docxReader) styleChain(id string) []*docxStyleDef {
	var chain []*docxStyleDef
	seen := map[string]bool{}
	for id != "" && len(chain) < maxDOCXStyleChainHops && !seen[id] {
		seen[id] = true
		def := r.styles[id]
		if def == nil {
			break
		}
		chain = append([]*docxStyleDef{def}, chain...)
		id = def.basedOn
	}
	return chain
}

func (r *docxReader) themeFace(theme string) string {
	if strings.HasPrefix(strings.ToLower(theme), "major") {
		return r.majorFont
	}
	return r.minorFont
}
