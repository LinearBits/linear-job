package resume

import (
	"archive/zip"
	"bytes"
	"fmt"
	"html"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"unicode/utf8"

	learnresume "github.com/LinearBits/linear-bits/shared/resumekit"
)

const (
	// maxResumeFileBytes is the ceiling when the hardened Python extractor is
	// reachable. It matches that service's own ABSOLUTE_MAX_UPLOAD_BYTES, so it
	// is the largest source the extraction path will ever accept.
	maxResumeFileBytes = 25 << 20 // 25 MiB

	// maxGoExtractorFileBytes is the ceiling for the Go fallback. The Go
	// extractors have none of the Python service's zip-bomb, page-count,
	// font-map, or encrypted-document hardening, so the fallback keeps the
	// original, more conservative limit rather than inheriting the raised one.
	maxGoExtractorFileBytes = 2 << 20 // 2 MiB

	// maxDOCXDocumentXMLBytes bounds the DECOMPRESSED word/document.xml. This is
	// the zip-bomb guard on the unhardened path and is deliberately decoupled
	// from the upload ceiling: raising it with the upload size would widen
	// decompression-bomb exposure five-fold.
	maxDOCXDocumentXMLBytes = 8 << 20
)

const docxContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

// wideUploadTypes are the formats only the Python extractor can read. They are
// accepted solely when that service is reachable; magic-byte, zip-bomb, and
// encryption checks are then its responsibility, which is a strict upgrade over
// the Go gate for exactly the window in which they are allowed.
var wideUploadTypes = map[string]string{
	".odt":      "application/vnd.oasis.opendocument.text",
	".rtf":      "application/rtf",
	".html":     "text/html",
	".htm":      "text/html",
	".md":       "text/markdown",
	".markdown": "text/markdown",
}

// NormalizeResumeUploadType is the intake gate. With the Python extractor
// available it admits the wider catalog and defers content verification to that
// service; otherwise it delegates to NormalizeResumeContentType, which is the
// only check the Go extractors have. The fallback path never widens.
func NormalizeResumeUploadType(filename, declared string, data []byte, pythonAvailable bool) (string, error) {
	if !pythonAvailable {
		return NormalizeResumeContentType(filename, declared, data)
	}
	if len(data) == 0 {
		return "", fmt.Errorf("empty file")
	}
	extension := strings.ToLower(filepath.Ext(filename))
	if mediaType, ok := wideUploadTypes[extension]; ok {
		switch extension {
		case ".odt":
			if !bytes.HasPrefix(data, []byte("PK\x03\x04")) {
				return "", fmt.Errorf("file content does not match ODT")
			}
		case ".rtf":
			if !bytes.HasPrefix(bytes.TrimLeft(data, " \t\r\n"), []byte("{\\rtf")) {
				return "", fmt.Errorf("file content does not match RTF")
			}
		case ".html", ".htm", ".md", ".markdown":
			if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
				return "", fmt.Errorf("text resume must be valid UTF-8")
			}
		}
		return mediaType, nil
	}
	return NormalizeResumeContentType(filename, declared, data)
}

// NormalizeResumeContentType verifies the file's extension, declared MIME, and
// signature agree before any bytes are stored or parsed.
func NormalizeResumeContentType(filename, declared string, data []byte) (string, error) {
	if len(data) == 0 {
		return "", fmt.Errorf("empty file")
	}
	extension := strings.ToLower(filepath.Ext(filename))
	declared = strings.ToLower(strings.TrimSpace(strings.Split(declared, ";")[0]))
	sniffed := strings.ToLower(strings.TrimSpace(strings.Split(http.DetectContentType(data), ";")[0]))

	switch extension {
	case ".pdf":
		if !bytes.HasPrefix(bytes.TrimSpace(data), []byte("%PDF-")) {
			return "", fmt.Errorf("file content does not match PDF")
		}
		return "application/pdf", nil
	case ".docx":
		zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return "", fmt.Errorf("file content does not match DOCX")
		}
		for _, file := range zr.File {
			if file.Name == "word/document.xml" {
				return docxContentType, nil
			}
		}
		return "", fmt.Errorf("file content does not match DOCX")
	case ".txt":
		if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
			return "", fmt.Errorf("text resume must be valid UTF-8")
		}
		return "text/plain", nil
	case "":
		switch {
		case declared == "application/pdf" && bytes.HasPrefix(bytes.TrimSpace(data), []byte("%PDF-")):
			return "application/pdf", nil
		case declared == "text/plain" || strings.HasPrefix(sniffed, "text/"):
			if utf8.Valid(data) && bytes.IndexByte(data, 0) < 0 {
				return "text/plain", nil
			}
		}
	}
	return "", fmt.Errorf("unsupported file type (use PDF, DOCX, or TXT)")
}

// ExtractResumeText reads plain text from a PDF or DOCX upload.
func ExtractResumeText(filename, contentType string, data []byte) (string, error) {
	if len(data) == 0 {
		return "", fmt.Errorf("empty file")
	}
	if len(data) > maxGoExtractorFileBytes {
		return "", fmt.Errorf("file too large (max 2MB)")
	}

	normalizedType, err := NormalizeResumeContentType(filename, contentType, data)
	if err != nil {
		return "", err
	}
	switch normalizedType {
	case "application/pdf":
		return extractPDFText(data)
	case docxContentType:
		return extractDOCXText(data)
	case "text/plain":
		return string(data), nil
	default:
		return "", fmt.Errorf("unsupported file type (use PDF, DOCX, or TXT)")
	}
}

// extractPDFText is the Go fallback for PDFs, used only when the Python
// extractor is unreachable. It shares Learn's dependency-free reader.
func extractPDFText(data []byte) (string, error) {
	text, err := learnresume.ExtractFallbackText("resume.pdf", data)
	if err != nil {
		return "", fmt.Errorf("pdf read: %w", err)
	}
	if text = strings.TrimSpace(text); text == "" {
		return "", fmt.Errorf("no text extracted from pdf")
	}
	return text, nil
}

func extractDOCXText(data []byte) (string, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", fmt.Errorf("docx zip: %w", err)
	}
	var docXML []byte
	for _, f := range zr.File {
		if f.Name == "word/document.xml" {
			rc, err := f.Open()
			if err != nil {
				return "", err
			}
			docXML, err = io.ReadAll(io.LimitReader(rc, maxDOCXDocumentXMLBytes))
			rc.Close()
			if err != nil {
				return "", err
			}
			break
		}
	}
	if len(docXML) == 0 {
		return "", fmt.Errorf("docx missing document.xml")
	}
	out := strings.TrimSpace(stripXMLText(string(docXML)))
	if out == "" {
		return "", fmt.Errorf("no text extracted from docx")
	}
	return out, nil
}

func stripXMLText(s string) string {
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
			// Every tag is a boundary between text runs, so emit whitespace to
			// keep adjacent <w:t> runs from gluing together; treat line, row,
			// and paragraph breaks as newlines and everything else as a space.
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
	// Decode XML entities (&amp;, &lt;, &#39;, ...) then collapse redundant
	// whitespace, preserving paragraph/line breaks as single newlines.
	var out strings.Builder
	for _, line := range strings.Split(html.UnescapeString(text.String()), "\n") {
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
