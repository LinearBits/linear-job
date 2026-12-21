package resume

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"
)

func TestExtractResumeText_txt(t *testing.T) {
	data := []byte("Hello resume world")
	got, err := ExtractResumeText("resume.txt", "text/plain", data)
	if err != nil {
		t.Fatal(err)
	}
	if got != "Hello resume world" {
		t.Fatalf("got %q", got)
	}
}

func TestExtractResumeText_docx(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	_, err = w.Write([]byte(`<w:document><w:body><w:p><w:r><w:t>Jane Doe</w:t></w:r></w:p></w:body></w:document>`))
	if err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}

	got, err := ExtractResumeText("resume.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buf.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if got != "Jane Doe" {
		t.Fatalf("got %q", got)
	}
}

func TestExtractResumeText_unsupported(t *testing.T) {
	_, err := ExtractResumeText("resume.xyz", "application/octet-stream", []byte("data"))
	if err == nil {
		t.Fatal("expected error for unsupported type")
	}
}

func TestExtractResumeText_empty(t *testing.T) {
	_, err := ExtractResumeText("resume.txt", "text/plain", nil)
	if err == nil {
		t.Fatal("expected error for empty file")
	}
}

func TestNormalizeResumeContentTypeRejectsSpoofedAndBinaryTextFiles(t *testing.T) {
	if _, err := NormalizeResumeContentType("resume.pdf", "application/pdf", []byte("not a pdf")); err == nil {
		t.Fatal("expected spoofed PDF to be rejected")
	}
	if _, err := NormalizeResumeContentType("resume.txt", "text/plain", []byte{'a', 0, 'b'}); err == nil {
		t.Fatal("expected binary TXT to be rejected")
	}
}

func TestExtractResumeText_rejectsMoreThanTwoMiB(t *testing.T) {
	data := bytes.Repeat([]byte{'a'}, maxResumeFileBytes+1)
	if _, err := ExtractResumeText("resume.txt", "text/plain", data); err == nil {
		t.Fatal("expected oversized resume to be rejected")
	}
}

func TestExtractResumeText_docxEmptyText(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	_, err = w.Write([]byte(`<w:document><w:body><w:p><w:r><w:t></w:t></w:r></w:p></w:body></w:document>`))
	if err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	_, err = ExtractResumeText("resume.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buf.Bytes())
	if err == nil {
		t.Fatal("expected error for docx with no extractable text")
	}
}

func TestNormalizeResumeUploadTypeValidatesWideSignatures(t *testing.T) {
	if _, err := NormalizeResumeUploadType("bad.odt", "", []byte("not a zip"), true); err == nil {
		t.Fatal("expected non-zip .odt upload to fail")
	}
	if _, err := NormalizeResumeUploadType("bad.rtf", "", []byte("not an rtf"), true); err == nil {
		t.Fatal("expected non-rtf .rtf upload to fail")
	}
	if _, err := NormalizeResumeUploadType("bad.html", "text/html", []byte{'<', 0, '>'}, true); err == nil {
		t.Fatal("expected null-byte .html upload to fail")
	}
}

func TestExtractResumeText_markdown(t *testing.T) {
	got, err := ExtractResumeText("resume.md", "text/markdown", []byte("# Jane Doe\n\n- Go"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got, "Jane Doe") {
		t.Fatalf("got %q", got)
	}
}
