package resume

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type docxParaBuild struct {
	props     docxParaProps
	runs      []docxRunBuild
	cur       *docxRunBuild
	tableCell int
	inTable   bool
}

type docxRunBuild struct {
	props docxRunProps
	text  strings.Builder
}

func readDOCXLayoutDoc(data []byte) (*layoutDoc, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("docx zip: %w", err)
	}
	documentXML, err := readZipPart(zr, "word/document.xml", maxDOCXDocumentXMLBytes)
	if err != nil {
		return nil, err
	}
	if len(documentXML) == 0 {
		return nil, errDOCXNoDocument
	}
	r := &docxReader{styles: map[string]*docxStyleDef{}, numToAbs: map[string]string{}, abstractLvls: map[string]map[string]docxBullet{}, defaultsPara: newDocxParaProps()}
	if styles, err := readZipPart(zr, "word/styles.xml", maxDOCXStylesBytes); err == nil {
		r.readStyles(styles)
	}
	if theme, err := readZipPart(zr, "word/theme/theme1.xml", maxDOCXSidePartBytes); err == nil {
		r.readTheme(theme)
	}
	if numbering, err := readZipPart(zr, "word/numbering.xml", maxDOCXSidePartBytes); err == nil {
		r.readNumbering(numbering)
	}

	doc := &layoutDoc{format: "docx", pageCount: 1}
	page := &layoutPage{width: 612, height: 792, flow: true, columns: 1}
	doc.pages = []*layoutPage{page}
	marginL, marginR := 1440, 1440

	dec := xml.NewDecoder(bytes.NewReader(documentXML)) //nolint:gosec // G709: size-capped OOXML part from validated zip archive.
	var stack []*docxParaBuild
	tableDepth, cellIndex, rowCells, cellParas := 0, 0, 0, 0
	paras := 0
	inSectPr := false
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		top := func() *docxParaBuild {
			if len(stack) == 0 {
				return nil
			}
			return stack[len(stack)-1]
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "Fallback", "del", "moveFrom", "instrText":
				_ = dec.Skip()
			case "txbxContent":
				doc.textBoxes = true
			case "blip", "imagedata":
				doc.images++
			case "tbl":
				tableDepth++
				doc.tables = true
			case "tr":
				rowCells = 0
			case "tc":
				cellIndex = rowCells
				rowCells++
				cellParas = 0
			case "p":
				p := &docxParaBuild{props: newDocxParaProps(), inTable: tableDepth > 0, tableCell: cellIndex}
				stack = append(stack, p)
			case "pPr":
				if p := top(); p != nil && p.cur == nil {
					p.props = parseParaProps(dec)
				} else {
					_ = dec.Skip()
				}
			case "r":
				if p := top(); p != nil {
					p.runs = append(p.runs, docxRunBuild{})
					p.cur = &p.runs[len(p.runs)-1]
				}
			case "rPr":
				if p := top(); p != nil && p.cur != nil {
					p.cur.props = parseRunProps(dec)
				} else {
					_ = dec.Skip()
				}
			case "t":
				if p := top(); p != nil && p.cur != nil {
					var text string
					if err := dec.DecodeElement(&text, &t); err == nil && p.cur.text.Len() < 20_000 {
						p.cur.text.WriteString(text)
					}
				}
			case "tab":
				if p := top(); p != nil && p.cur != nil {
					p.cur.text.WriteString("\t")
				}
			case "br", "cr":
				if p := top(); p != nil && p.cur != nil {
					p.cur.text.WriteString(" ")
				}
			case "noBreakHyphen":
				if p := top(); p != nil && p.cur != nil {
					p.cur.text.WriteString("-")
				}
			case "sym":
				if p := top(); p != nil && p.cur != nil {
					char, _ := xmlAttr(t, "char")
					font, _ := xmlAttr(t, "font")
					if code, err := strconv.ParseUint(char, 16, 32); err == nil {
						if r, ok := database.RuneFromUint64(code); ok {
							p.cur.text.WriteString(symbolGlyph(string(r), font))
						}
					}
				}
			case "sectPr":
				inSectPr = true
			case "pgSz":
				if inSectPr {
					if w := docxInt(t, "w"); w > 2000 {
						page.width = float64(w) / 20
					}
					if h := docxInt(t, "h"); h > 2000 {
						page.height = float64(h) / 20
					}
				}
			case "pgMar":
				if inSectPr {
					if v := docxInt(t, "left"); v >= 0 {
						marginL = v
					}
					if v := docxInt(t, "right"); v >= 0 {
						marginR = v
					}
				}
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "tbl":
				tableDepth--
			case "tc":
				if cellParas > doc.maxCellParas {
					doc.maxCellParas = cellParas
				}
			case "tr":
				if rowCells > doc.tableColumns {
					doc.tableColumns = rowCells
				}
			case "r":
				if p := top(); p != nil {
					p.cur = nil
				}
			case "sectPr":
				inSectPr = false
			case "p":
				p := top()
				if p == nil {
					continue
				}
				stack = stack[:len(stack)-1]
				if paras >= maxDOCXLayoutParas {
					doc.truncated = true
					continue
				}
				paras++
				if p.inTable {
					cellParas++
				}
				if line := r.lineFromParagraph(p); line != nil {
					if isRuleOnlyText(line.text) {
						if n := len(page.lines); n > 0 {
							page.lines[n-1].ruleBelow = true
						}
						continue
					}
					page.lines = append(page.lines, line)
				} else if len(page.lines) > 0 && p.props.borderBottom != nil && *p.props.borderBottom {
					// An empty paragraph carrying a bottom border is a divider.
					page.lines[len(page.lines)-1].ruleBelow = true
				}
			}
		}
	}
	doc.marginInches = float64(marginL+marginR) / 2 / 1440
	if app, err := readZipPart(zr, "docProps/app.xml", maxDOCXSidePartBytes); err == nil && len(app) > 0 {
		if pages := xmlElementText(app, "Pages"); pages != "" {
			if n, err := strconv.Atoi(pages); err == nil && n > 0 && n < 500 {
				doc.pageCount = n
			}
		}
	}
	// Headers and footers: a few parts at most, a little text from each, so a
	// file stuffed with header parts costs no more than a normal one.
	var headerText strings.Builder
	headers, footers := 0, 0
	for _, f := range zr.File {
		switch {
		case strings.HasPrefix(f.Name, "word/footer") && strings.HasSuffix(f.Name, ".xml"):
			if footers >= maxDOCXFurnitureParts || doc.pageNumbers {
				continue
			}
			footers++
			if part, err := readZipPart(zr, f.Name, maxDOCXFurnitureBytes); err == nil && bytes.Contains(part, []byte("PAGE")) {
				doc.pageNumbers = true
			}
		case strings.HasPrefix(f.Name, "word/header") && strings.HasSuffix(f.Name, ".xml"):
			if headers >= maxDOCXFurnitureParts || headerText.Len() >= maxDOCXHeaderText {
				continue
			}
			headers++
			if part, err := readZipPart(zr, f.Name, maxDOCXFurnitureBytes); err == nil {
				text := strings.TrimSpace(stripXMLText(string(part)))
				if room := maxDOCXHeaderText - headerText.Len(); len(text) > room {
					for room > 0 && !utf8.RuneStart(text[room]) {
						room--
					}
					text = text[:room]
				}
				headerText.WriteString(" " + text)
			}
		}
	}
	doc.headerText = headerText.String()
	if len(page.lines) == 0 {
		return nil, fmt.Errorf("no text in this document")
	}
	if len(page.lines) > 0 {
		first := page.lines[0]
		if header := strings.ToLower(strings.TrimSpace(doc.headerText)); header != "" && strings.Contains(header, strings.ToLower(first.text)) {
			doc.runningHeader = true
		}
	}
	return doc, nil
}

func xmlElementText(data []byte, local string) string {
	dec := xml.NewDecoder(bytes.NewReader(data)) //nolint:gosec // G709: size-capped OOXML part from validated zip archive.
	for {
		tok, err := dec.Token()
		if err != nil {
			return ""
		}
		if t, ok := tok.(xml.StartElement); ok && t.Name.Local == local {
			var text string
			if dec.DecodeElement(&text, &t) == nil {
				return strings.TrimSpace(text)
			}
			return ""
		}
	}
}

func isRuleOnlyText(text string) bool {
	text = strings.TrimSpace(text)
	if len([]rune(text)) < 10 {
		return false
	}
	return strings.Trim(text, "_-—–=─━ ") == ""
}

func (r *docxReader) lineFromParagraph(p *docxParaBuild) *layoutLine {
	// Effective paragraph properties: defaults → style chain → direct.
	styleID := p.props.style
	if styleID == "" {
		styleID = r.defaultPara
	}
	chain := r.styleChain(styleID)
	para := r.defaultsPara
	run := r.defaultsRun
	headingStyled, titleStyled := false, false
	for _, def := range chain {
		para.merge(def.para)
		run.merge(def.run)
		name := strings.ToLower(def.name + " " + def.id)
		if strings.Contains(name, "heading") {
			headingStyled = true
		}
		if strings.Contains(name, "title") && !strings.Contains(name, "subtitle") {
			titleStyled = true
		}
	}
	para.merge(p.props)
	if para.outline != nil && *para.outline <= 2 {
		headingStyled = true
	}

	line := &layoutLine{page: 0, headingStyled: headingStyled, titleStyled: titleStyled, inTable: p.inTable}
	var plain strings.Builder
	for _, rb := range p.runs {
		props := run
		if rb.props.style != "" {
			for _, def := range r.styleChain(rb.props.style) {
				props.merge(def.run)
			}
		}
		props.merge(rb.props)
		text := rb.text.String()
		if text == "" {
			continue
		}
		if props.caps != nil && *props.caps {
			text = strings.ToUpper(text)
		}
		font := props.font
		if font == "" && props.themeFont != "" {
			font = r.themeFace(props.themeFont)
		}
		if font == "" {
			font = "Times New Roman"
		}
		halfPt := props.halfPt
		if halfPt <= 0 {
			halfPt = 20
		}
		color := ""
		if c := strings.TrimPrefix(strings.TrimSpace(props.color), "#"); len(c) == 6 {
			color = "#" + strings.ToLower(c)
			if _, ok := normalizedResumeColor(color); !ok {
				color = ""
			}
		}
		if color == "" {
			color = "#000000"
		}
		clean := cleanFontName(font)
		line.runs = append(line.runs, layoutRun{
			text: text, size: float64(halfPt) / 2, font: clean, family: fontFamilyClass(clean, false, false),
			bold: props.bold != nil && *props.bold, italic: props.italic != nil && *props.italic, color: color,
		})
		plain.WriteString(text)
	}
	if strings.TrimSpace(plain.String()) == "" {
		return nil
	}
	fillLineFromRuns(line)
	raw := plain.String()
	if bullet, ok := r.bulletFor(para.numID, para.ilvl); ok {
		line.numbered = true
		if bullet.format == "bullet" || bullet.format == "" {
			line.glyph = symbolGlyph(bullet.text, bullet.font)
		} else {
			line.glyph = "1."
		}
	}
	if tab := strings.LastIndex(raw, "\t"); tab > 0 && strings.TrimSpace(raw[:tab]) != "" {
		after := raw[tab+1:]
		if looksLikeDateText(after) && ((para.rightTab != nil && *para.rightTab) || strings.Count(raw, "\t") >= 2) {
			line.dateRight = true
		}
	}
	switch strings.ToLower(para.jc) {
	case "center":
		line.align = "center"
	case "right", "end":
		line.align = "right"
	default:
		line.align = "left"
	}
	if !line.dateRight && looksLikeDateText(raw) && ((p.inTable && p.tableCell > 0) || line.align == "right") {
		line.dateFlush = true
	}
	line.ruleBelow = para.borderBottom != nil && *para.borderBottom
	line.ruleAbove = para.borderTop != nil && *para.borderTop
	if para.before >= 0 {
		line.spaceBefore = float64(para.before) / 20
	}
	if para.line > 0 {
		switch strings.ToLower(para.lineRule) {
		case "exact", "atleast":
			if line.size > 0 {
				line.lineSpacing = math.Round(float64(para.line)/20/line.size*100) / 100
			}
		default:
			// "auto": 240 is single spacing, about 1.15× the font size.
			line.lineSpacing = math.Round(float64(para.line)/240*1.15*100) / 100
		}
	}
	return line
}
