package resume

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

const resumeTypstTimeout = 15 * time.Second

// TypstAvailable reports whether the Typst binary is available on PATH.
func TypstAvailable() bool {
	_, err := exec.LookPath("typst")
	return err == nil
}

// containsNonWinAnsi checks whether the mapping contains Unicode letters outside
// Latin-1 / WinAnsi punctuation that base-14 Helvetica cannot draw natively.
func containsNonWinAnsi(raw []byte) bool {
	for _, r := range string(raw) {
		if r > 0xFF && !isKnownASCIIFoldRune(r) {
			return true
		}
	}
	return false
}

func isKnownASCIIFoldRune(r rune) bool {
	switch r {
	case '—', '–', '‑', '“', '”', '„', '‘', '’', '•', '·', '…', '\u2028', '\u2029':
		return true
	default:
		return false
	}
}

type typstResumePayload struct {
	Mapping        Mapping           `json:"mapping"`
	AccentColor    string            `json:"accentColor"`
	TextColor      string            `json:"textColor"`
	MetaColor      string            `json:"metaColor"`
	BodyFontClass  string            `json:"bodyFontClass"`
	MarginPt       float64           `json:"marginPt"`
	FontSizePt     float64           `json:"fontSizePt"`
	HeadingSizePt  float64           `json:"headingSizePt"`
	NameSizePt     float64           `json:"nameSizePt"`
	HeaderAlign    string            `json:"headerAlign"`
	SectionOrder   []string          `json:"sectionOrder"`
	HiddenSections map[string]bool   `json:"hiddenSections"`
	SectionTitles  map[string]string `json:"sectionTitles"`
	PageNumbers    bool              `json:"pageNumbers"`
}

func buildTypstResumePayload(m Mapping) typstResumePayload {
	layout := templateHandSet(&m)
	hidden := map[string]bool{}
	order := []string{"summary", "skills", "experience", "projects", "education", "certifications", "awards", "publications", "languages"}
	titles := map[string]string{
		"summary":        "Summary",
		"skills":         "Skills",
		"experience":     "Experience",
		"projects":       "Projects",
		"education":      "Education",
		"certifications": "Certifications",
		"awards":         "Awards",
		"publications":   "Publications",
		"languages":      "Languages",
	}
	headerAlign := "left"
	fontClass := fontFamilyClass(layout.style.fontName, false, false)
	if m.Presentation != nil {
		for _, id := range m.Presentation.HiddenSections {
			hidden[id] = true
		}
		if len(m.Presentation.SectionOrder) > 0 {
			order = m.Presentation.SectionOrder
		}
		for k, v := range m.Presentation.SectionTitles {
			if strings.TrimSpace(v) != "" {
				titles[k] = v
			}
		}
		if m.Presentation.HeaderAlignment == "center" || m.Presentation.HeaderAlignment == "right" {
			headerAlign = m.Presentation.HeaderAlignment
		}
	}
	marginPt := float64(layout.style.marginTwips) / 20.0
	if layout.spec.marginTwips > 0 {
		marginPt = float64(layout.spec.marginTwips) / 20.0
	}
	scale := layout.style.fontScale
	if scale <= 0 {
		scale = 1
	}
	accent := "#" + strings.TrimPrefix(firstNonEmpty(layout.spec.accentColor, layout.spec.headingColor, "111827"), "#")
	textClr := "#" + strings.TrimPrefix(firstNonEmpty(layout.textColor, "111111"), "#")
	metaClr := "#" + strings.TrimPrefix(firstNonEmpty(layout.spec.metaColor, "555555"), "#")

	return typstResumePayload{
		Mapping:        m,
		AccentColor:    accent,
		TextColor:      textClr,
		MetaColor:      metaClr,
		BodyFontClass:  fontClass,
		MarginPt:       maxFloat(marginPt, 24),
		FontSizePt:     10.0 * scale,
		HeadingSizePt:  11.5 * scale,
		NameSizePt:     20.0 * scale,
		HeaderAlign:    headerAlign,
		SectionOrder:   order,
		HiddenSections: hidden,
		SectionTitles:  titles,
		PageNumbers:    layout.spec.pageNumbers,
	}
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func maxFloat(a, b float64) float64 {
	if a > b {
		return a
	}
	return b
}

// TypstSource generates the sandboxed Typst source for a résumé mapping.
func TypstSource(mapping json.RawMessage) (string, error) {
	var m Mapping
	if err := json.Unmarshal(mapping, &m); err != nil {
		return "", err
	}
	payload, err := json.Marshal(buildTypstResumePayload(m))
	if err != nil {
		return "", fmt.Errorf("marshal typst resume payload: %w", err)
	}
	escaped := strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(string(payload))
	return `#let cfg = json(bytes("` + escaped + `"))
#let nn(x, fb) = if x == none { fb } else { x }
#let arr(obj, k) = nn(obj.at(k, default: ()), ())
#let dict(obj, k) = nn(obj.at(k, default: (:)), (:))
#let txt(obj, k) = str(nn(obj.at(k, default: ""), ""))
#let m = dict(cfg, "mapping")
#let accent = rgb(txt(cfg, "accentColor"))
#let ink = rgb(txt(cfg, "textColor"))
#let muted = rgb(txt(cfg, "metaColor"))
#let hidden = dict(cfg, "hiddenSections")
#let titles = dict(cfg, "sectionTitles")

#set page(
  paper: "us-letter",
  margin: (x: cfg.marginPt * 1pt, y: cfg.marginPt * 1pt),
  footer: context {
    if nn(cfg.at("pageNumbers", default: false), false) [
      #set text(size: 8pt, fill: muted)
      #h(1fr)
      #counter(page).display("1 / 1", both: true)
    ]
  },
)
#set text(size: cfg.fontSizePt * 1pt, fill: ink)

#let sec-heading(title) = [
  #v(8pt)
  #text(size: cfg.headingSizePt * 1pt, weight: "bold", fill: accent)[#upper(title)]
  #v(-5pt)
  #line(length: 100%, stroke: 0.6pt + accent)
  #v(3pt)
]

#let header-align = if txt(cfg, "headerAlign") == "center" { center } else if txt(cfg, "headerAlign") == "right" { right } else { left }
#let c = dict(m, "contact")
#let meta-parts = ()
#if txt(c, "location") != "" { meta-parts.push(txt(c, "location")) }
#if txt(c, "email") != "" { meta-parts.push(txt(c, "email")) }
#if txt(c, "phone") != "" { meta-parts.push(txt(c, "phone")) }
#for l in arr(c, "links") {
  let ls = str(nn(l, ""))
  if ls != "" { meta-parts.push(ls) }
}

#align(header-align)[
  #if txt(c, "name") != "" [ #text(size: cfg.nameSizePt * 1pt, weight: "bold", fill: accent)[#txt(c, "name")] ]
  #if txt(c, "headline") != "" [ \ #text(size: (cfg.fontSizePt + 1) * 1pt, weight: "semibold")[#txt(c, "headline")] ]
  #if txt(c, "tagline") != "" [ \ #text(size: cfg.fontSizePt * 0.95 * 1pt, style: "italic", fill: muted)[#txt(c, "tagline")] ]
  #if meta-parts.len() > 0 [ \ #text(size: 8.5pt, fill: muted)[#meta-parts.join("  •  ")] ]
]

#for key in arr(cfg, "sectionOrder") {
  if nn(hidden.at(key, default: false), false) { continue }
  let heading = txt(titles, key)
  if heading == "" { heading = key }
  if key == "summary" {
    let summary = txt(m, "summary")
    if summary != "" {
      sec-heading(heading)
      text[#summary]
    }
  } else if key == "skills" {
    let skills = arr(m, "skills")
    if skills.len() > 0 {
      sec-heading(heading)
      let names = skills.map(s => txt(s, "name")).filter(s => s != "")
      if names.len() > 0 { text[#names.join("  •  ")] }
    }
  } else if key == "experience" {
    let items = arr(m, "experience")
    if items.len() > 0 {
      sec-heading(heading)
      for job in items [
        #grid(
          columns: (1fr, auto),
          [
            #text(weight: "bold")[#txt(job, "role")]
            #if txt(job, "company") != "" [ — #text[#txt(job, "company")] ]
            #if txt(job, "location") != "" [ · #text(fill: muted)[#txt(job, "location")] ]
          ],
          align(right, text(size: 8.5pt, fill: muted)[
            #let dates = (txt(job, "start"), txt(job, "end")).filter(d => d != "")
            #dates.join(" – ")
          ])
        )
        #for b in arr(job, "bullets") [
          #let bt = txt(b, "text")
          #if bt != "" [ - #bt ]
        ]
        #v(3pt)
      ]
    }
  } else if key == "projects" {
    let items = arr(m, "projects")
    if items.len() > 0 {
      sec-heading(heading)
      for p in items [
        #text(weight: "bold")[#txt(p, "name")]
        #if txt(p, "role") != "" [ · #text(fill: muted)[#txt(p, "role")] ]
        #for b in arr(p, "bullets") [
          #let bt = txt(b, "text")
          #if bt != "" [ - #bt ]
        ]
        #v(3pt)
      ]
    }
  } else if key == "education" {
    let items = arr(m, "education")
    if items.len() > 0 {
      sec-heading(heading)
      for ed in items [
        #grid(
          columns: (1fr, auto),
          [
            #text(weight: "bold")[#txt(ed, "degree")]
            #if txt(ed, "school") != "" [ — #text[#txt(ed, "school")] ]
          ],
          align(right, text(size: 8.5pt, fill: muted)[#txt(ed, "end")])
        )
        #if txt(ed, "details") != "" [ \ #text(size: 9pt)[#txt(ed, "details")] ]
        #v(2pt)
      ]
    }
  } else if key == "certifications" {
    let items = arr(m, "certifications")
    if items.len() > 0 {
      sec-heading(heading)
      for cert in items [
        #let parts = (txt(cert, "name"), txt(cert, "issuer"), txt(cert, "date")).filter(x => x != "")
        #if parts.len() > 0 [ - #parts.join(" · ") ]
      ]
    }
  } else if key == "awards" {
    let items = arr(m, "awards")
    if items.len() > 0 {
      sec-heading(heading)
      for item in items [
        #let s = str(nn(item, ""))
        #if s != "" [ - #s ]
      ]
    }
  } else if key == "publications" {
    let items = arr(m, "publications")
    if items.len() > 0 {
      sec-heading(heading)
      for item in items [
        #let s = str(nn(item, ""))
        #if s != "" [ - #s ]
      ]
    }
  } else if key == "languages" {
    let items = arr(m, "languages")
    if items.len() > 0 {
      sec-heading(heading)
      let strs = items.map(x => str(nn(x, ""))).filter(s => s != "")
      if strs.len() > 0 { text[#strs.join("  •  ")] }
    }
  }
}
`, nil
}

// BuildResumePDFTypst compiles a résumé mapping to PDF via Typst 0.15+, providing
// full Unicode/RTL typography when Typst is installed.
func BuildResumePDFTypst(mapping json.RawMessage) ([]byte, error) {
	if !TypstAvailable() {
		return nil, errors.New("resume: typst binary not available")
	}
	src, err := TypstSource(mapping)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), resumeTypstTimeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, "typst", "compile", "--format", "pdf", "-", "-")
	cmd.Stdin = strings.NewReader(src)
	var out, errBuf bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errBuf
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(errBuf.String())
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("typst compile: %s: %w", msg, err)
	}
	return out.Bytes(), nil
}
