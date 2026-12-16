package employer

import (
	"bytes"
	"encoding/json"
	"errors"
	"testing"
)

const (
	resumeWithBody   = `{"contact":{"name":"Ada"},"summary":"Backend engineer.","skills":["Go"],"experience":[]}`
	resumeTitleOnly  = `{"contact":{"name":"Ada"},"summary":"","skills":[],"experience":[],"projects":[],"education":[]}`
	tailoredWithBody = `{"contact":{"name":"Ada"},"summary":"Tailored for Acme.","skills":[],"experience":[{"company":"Globex","role":"Engineer"}]}`
)

func uploadOf(mapping string, variant bool, parseStatus string) submissionResume {
	return submissionResume{
		resumeID: "r1", title: "Ada Lovelace — Backend", mapping: json.RawMessage(mapping),
		variant: variant, parseStatus: parseStatus,
		filename: "cv.docx", contentType: "application/msword", original: []byte("original"),
	}
}

func keptOriginal(t *testing.T, repo *Repository, in submissionResume) {
	t.Helper()
	name, contentType, data := repo.submissionResumeFile(in)
	if name != "cv.docx" || contentType != "application/msword" || string(data) != "original" {
		t.Fatalf("got %q %q %q, want the original upload", name, contentType, data)
	}
}

func TestSubmissionResumeFileRendersReadyResumeWithContent(t *testing.T) {
	var got json.RawMessage
	repo := &Repository{}
	repo.SetResumeRenderer(func(mapping json.RawMessage) ([]byte, error) {
		got = mapping
		return []byte("%PDF-edited"), nil
	})
	name, contentType, data := repo.submissionResumeFile(uploadOf(resumeWithBody, false, "ready"))
	if string(got) != resumeWithBody {
		t.Fatalf("renderer got %s, want the résumé's mapping", got)
	}
	if name != "Ada Lovelace — Backend.pdf" || contentType != "application/pdf" || string(data) != "%PDF-edited" {
		t.Fatalf("got %q %q %q, want the rendered PDF named after the title", name, contentType, data)
	}
}

func TestSubmissionResumeFileRendersPickedVariant(t *testing.T) {
	repo := &Repository{renderResume: func(json.RawMessage) ([]byte, error) { return []byte("%PDF-tailored"), nil }}
	// A variant carries its own content, whatever the base résumé's parse said.
	name, contentType, data := repo.submissionResumeFile(uploadOf(tailoredWithBody, true, "needs_review"))
	if name != "Ada Lovelace — Backend.pdf" || contentType != "application/pdf" || string(data) != "%PDF-tailored" {
		t.Fatalf("got %q %q %q, want the rendered variant", name, contentType, data)
	}
}

// The reader was down at upload: the résumé was saved "failed" with little
// more than its title. The real renderer happily draws a title-only PDF, so
// the parse status, not a render error, has to keep the upload.
func TestSubmissionResumeFileKeepsUploadWhenParseNotReady(t *testing.T) {
	permissiveRenderer := func(json.RawMessage) ([]byte, error) {
		return []byte("%PDF-1.4\nstub"), nil
	}
	repo := &Repository{}
	repo.SetResumeRenderer(permissiveRenderer)
	if pdf, err := permissiveRenderer(json.RawMessage(resumeTitleOnly)); err != nil || !bytes.HasPrefix(pdf, []byte("%PDF")) {
		t.Fatalf("precondition: permissive renderer still renders title-only (err=%v)", err)
	}
	for _, status := range []string{"failed", "needs_review", "processing", ""} {
		t.Run(status, func(t *testing.T) {
			keptOriginal(t, repo, uploadOf(resumeTitleOnly, false, status))
			keptOriginal(t, repo, uploadOf(resumeWithBody, false, status))
		})
	}
}

func TestSubmissionResumeFileFallsBackToOriginal(t *testing.T) {
	permissiveRenderer := func(json.RawMessage) ([]byte, error) {
		return []byte("%PDF-1.4\nstub"), nil
	}
	cases := map[string]struct {
		render  ResumeRenderer
		mapping string
		variant bool
	}{
		"no renderer":         {nil, resumeWithBody, false},
		"error":               {func(json.RawMessage) ([]byte, error) { return nil, errors.New("boom") }, resumeWithBody, false},
		"no bytes":            {func(json.RawMessage) ([]byte, error) { return nil, nil }, resumeWithBody, false},
		"panic":               {func(json.RawMessage) ([]byte, error) { panic("bad mapping") }, resumeWithBody, false},
		"empty ready résumé":  {permissiveRenderer, resumeTitleOnly, false},
		"empty variant":       {permissiveRenderer, resumeTitleOnly, true},
		"empty-entry variant": {permissiveRenderer, `{"summary":" ","skills":[""],"experience":[{}]}`, true},
		"unreadable mapping":  {permissiveRenderer, `not json`, true},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			repo := &Repository{renderResume: tc.render}
			keptOriginal(t, repo, uploadOf(tc.mapping, tc.variant, "ready"))
		})
	}
}

func TestSubmissionResumeFileRendersPDF(t *testing.T) {
	repo := &Repository{renderResume: func(json.RawMessage) ([]byte, error) { return []byte("%PDF-1.4\nok"), nil }}
	name, contentType, data := repo.submissionResumeFile(uploadOf(resumeWithBody, false, "ready"))
	if name != "Ada Lovelace — Backend.pdf" || contentType != "application/pdf" || !bytes.HasPrefix(data, []byte("%PDF")) {
		t.Fatalf("got %q %q (%d bytes), want a rendered PDF", name, contentType, len(data))
	}
}

func TestRenderedResumeFilename(t *testing.T) {
	cases := map[string]string{
		"":                       "resume.pdf",
		"  ../..  ":              "resume.pdf",
		`a/b\c:d*e?"f<g>h|i`:     "a-b-c-d-e--f-g-h-i.pdf",
		"Line\nbreak\ttitle":     "Line-break-title.pdf",
		"  Spaced    out title ": "Spaced out title.pdf",
		"Ada Lovelace.pdf":       "Ada Lovelace.pdf",
		"Ada Lovelace.DOCX":      "Ada Lovelace.pdf",
	}
	for in, want := range cases {
		if got := renderedResumeFilename(in); got != want {
			t.Errorf("renderedResumeFilename(%q) = %q, want %q", in, got, want)
		}
	}
}
