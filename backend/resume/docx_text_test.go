package resume

import (
	"archive/zip"
	"bytes"
	"os"
	"strings"
	"testing"
)

func buildDOCX(t *testing.T, parts map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range parts {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func readFixture(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile("testdata/docx_golden/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// TestDOCXGolden covers runs split mid-word by formatting, proofing and
// revision marks, tab stops versus tab characters, line breaks, deleted
// text, field codes, text-box fallbacks, table cells and contact details
// that live only in the page header.
func TestDOCXGolden(t *testing.T) {
	data := buildDOCX(t, map[string]string{
		"word/document.xml": readFixture(t, "document.xml"),
		"word/header1.xml":  readFixture(t, "header1.xml"),
		"word/header2.xml":  readFixture(t, "header2.xml"),
	})
	got, err := ExtractResumeText("resume.docx", docxContentType, data)
	if err != nil {
		t.Fatal(err)
	}
	want := strings.TrimSpace(readFixture(t, "expected.txt"))
	if got != want {
		t.Fatalf("DOCX text:\n%s\n\nwant:\n%s", got, want)
	}
}

func TestDOCXHeaderLinesAlreadyInBodyAreNotRepeated(t *testing.T) {
	data := buildDOCX(t, map[string]string{
		"word/document.xml": `<w:document><w:body><w:p><w:r><w:t>Jane Doe</w:t></w:r></w:p><w:p><w:r><w:t>EXPERIENCE</w:t></w:r></w:p></w:body></w:document>`,
		"word/header1.xml":  `<w:hdr><w:p><w:r><w:t>Jane Doe</w:t></w:r></w:p></w:hdr>`,
	})
	got, err := ExtractResumeText("resume.docx", docxContentType, data)
	if err != nil {
		t.Fatal(err)
	}
	if got != "Jane Doe\nEXPERIENCE" {
		t.Fatalf("got %q", got)
	}
}

func TestStripXMLTextFallsBackForMarkupWithoutTextElements(t *testing.T) {
	if got := stripXMLText(`<root><a>One</a><b>Two</b></root>`); got != "One Two" {
		t.Fatalf("got %q", got)
	}
}
