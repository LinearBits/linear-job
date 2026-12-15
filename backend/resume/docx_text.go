package resume

import (
	"archive/zip"
	"html"
	"slices"
	"strings"
)

// stripXMLText reads the text of a WordprocessingML part (document, header,
// footer). Word splits one word across runs wherever formatting, spell-check
// or revision marks change ("Soft" "ware"), so the runs of a paragraph are
// joined as they are; paragraphs, rows and line breaks become new lines,
// tabs and table cells spaces. Field codes, deleted text and the duplicate
// fallback copy of a text box are skipped. Markup with no text elements at
// all is read tag by tag instead.
func stripXMLText(s string) string {
	if text := wordprocessingText(s); text != "" {
		return text
	}
	return collapseLines(tagStrippedText(s))
}

func wordprocessingText(s string) string {
	var text strings.Builder
	inText, inTabStops := false, false
	fallback := 0
	for i := 0; i < len(s); {
		if s[i] != '<' {
			next := strings.IndexByte(s[i:], '<')
			if next < 0 {
				next = len(s) - i
			}
			if inText && fallback == 0 {
				text.WriteString(s[i : i+next])
			}
			i += next
			continue
		}
		end := strings.IndexByte(s[i:], '>')
		if end < 0 {
			break
		}
		tag := s[i+1 : i+end]
		i += end + 1
		if tag == "" || tag[0] == '?' || tag[0] == '!' {
			continue
		}
		closing := tag[0] == '/'
		selfClosing := strings.HasSuffix(tag, "/")
		name := strings.TrimSuffix(strings.TrimPrefix(tag, "/"), "/")
		if j := strings.IndexAny(name, " \t\r\n"); j >= 0 {
			name = name[:j]
		}
		local := name[strings.LastIndexByte(name, ':')+1:]
		switch {
		case name == "mc:Fallback":
			if closing {
				fallback = max(0, fallback-1)
			} else if !selfClosing {
				fallback++
			}
		case fallback > 0:
		case local == "t":
			inText = !closing && !selfClosing
		case name == "w:tabs":
			inTabStops = !closing && !selfClosing
		case closing:
			switch name {
			case "w:p", "w:tr":
				text.WriteByte('\n')
			case "w:tc":
				text.WriteByte('\t')
			}
		case name == "w:tab" || name == "w:ptab":
			if !inTabStops {
				text.WriteByte('\t')
			}
		case name == "w:br" || name == "w:cr":
			text.WriteByte('\n')
		case name == "w:noBreakHyphen":
			text.WriteByte('-')
		}
	}
	return collapseLines(text.String())
}

// tagStrippedText treats every tag as a word boundary.
func tagStrippedText(s string) string {
	var text strings.Builder
	var tag strings.Builder
	inTag := false
	for _, r := range s {
		switch {
		case r == '<':
			inTag = true
			tag.Reset()
		case r == '>' && inTag:
			inTag = false
			name := strings.TrimSuffix(strings.TrimSpace(tag.String()), "/")
			if i := strings.IndexAny(name, " \t\r\n"); i >= 0 {
				name = name[:i]
			}
			switch strings.ToLower(name) {
			case "w:br", "/w:p", "/w:tr":
				text.WriteByte('\n')
			default:
				text.WriteByte(' ')
			}
		case inTag:
			tag.WriteRune(r)
		default:
			text.WriteRune(r)
		}
	}
	return text.String()
}

// collapseLines decodes XML entities and collapses whitespace, keeping one
// newline between non-empty lines.
func collapseLines(s string) string {
	var out strings.Builder
	for _, line := range strings.Split(html.UnescapeString(s), "\n") {
		line = strings.Join(strings.Fields(line), " ")
		if line == "" {
			continue
		}
		if out.Len() > 0 {
			out.WriteByte('\n')
		}
		out.WriteString(line)
	}
	return out.String()
}

// docxHeaderText reads the page headers, where many templates put the name
// and contact line. Bounded like the layout reader: a few parts, a little
// text from each; repeated first-page and odd/even copies are read once.
func docxHeaderText(zr *zip.Reader) []string {
	var names []string
	for _, f := range zr.File {
		if strings.HasPrefix(f.Name, "word/header") && strings.HasSuffix(f.Name, ".xml") {
			names = append(names, f.Name)
		}
	}
	slices.Sort(names)
	var lines []string
	seen := map[string]bool{}
	size := 0
	for i, name := range names {
		if i >= maxDOCXFurnitureParts || size >= maxDOCXHeaderText {
			break
		}
		part, err := readZipPart(zr, name, maxDOCXFurnitureBytes)
		if err != nil || len(part) == 0 {
			continue
		}
		for _, line := range strings.Split(stripXMLText(string(part)), "\n") {
			key := strings.ToLower(line)
			if line == "" || seen[key] || size+len(line) > maxDOCXHeaderText {
				continue
			}
			seen[key] = true
			size += len(line)
			lines = append(lines, line)
		}
	}
	return lines
}

// withHeaderLines puts header lines the body does not already contain above
// the body.
func withHeaderLines(header []string, body string) string {
	bodyLower := strings.ToLower(body)
	var lines []string
	for _, line := range header {
		if !strings.Contains(bodyLower, strings.ToLower(line)) {
			lines = append(lines, line)
		}
	}
	if len(lines) == 0 {
		return body
	}
	return strings.TrimSpace(strings.Join(lines, "\n") + "\n" + body)
}
