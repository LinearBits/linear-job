package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

// stubResumeSource records which lookups ran so a test can assert not just what
// was attached but that the "newest résumé" fallback stayed out of it.
type stubResumeSource struct {
	variantDoc   func() (string, string, []byte, bool, error)
	variantFile  func() (string, string, []byte, bool, error)
	ownerFile    func(resumeID string) (string, string, []byte, bool, error)
	latestID     string
	latestFound  bool
	latestCalled bool
}

func (s *stubResumeSource) ResumeMappingForOwner(context.Context, string, string) (json.RawMessage, bool, error) {
	return nil, false, nil
}

func (s *stubResumeSource) ResumeMappingForVariant(context.Context, string, string) (json.RawMessage, bool, error) {
	return nil, false, nil
}

func (s *stubResumeSource) ResumeVariantOwnedBy(context.Context, string, string) (bool, error) {
	return true, nil
}

func (s *stubResumeSource) LatestResumeIDForOwner(context.Context, string) (string, bool, error) {
	s.latestCalled = true
	return s.latestID, s.latestFound, nil
}

func (s *stubResumeSource) ResumeFileForOwner(_ context.Context, resumeID, _ string) (string, string, []byte, bool, error) {
	if s.ownerFile == nil {
		return "", "", nil, false, nil
	}
	return s.ownerFile(resumeID)
}

func (s *stubResumeSource) ResumeFileForVariant(context.Context, string, string) (string, string, []byte, bool, error) {
	if s.variantFile == nil {
		return "", "", nil, false, nil
	}
	return s.variantFile()
}

func (s *stubResumeSource) ResumeDocumentForVariant(context.Context, string, string, string) (string, string, []byte, bool, error) {
	if s.variantDoc == nil {
		return "", "", nil, false, nil
	}
	return s.variantDoc()
}

func strPtr(s string) *string { return &s }

func TestResolveResumeAttachment(t *testing.T) {
	found := func(name string) func() (string, string, []byte, bool, error) {
		return func() (string, string, []byte, bool, error) {
			return name, "application/docx", []byte(name), true, nil
		}
	}
	foundByID := func(name string) func(string) (string, string, []byte, bool, error) {
		return func(string) (string, string, []byte, bool, error) {
			return name, "application/docx", []byte(name), true, nil
		}
	}

	t.Run("variant renders: attaches the tailored document", func(t *testing.T) {
		src := &stubResumeSource{variantDoc: found("tailored.docx"), latestID: "newest", latestFound: true}
		h := &Handler{resumes: src}
		att := h.resolveResumeAttachment(context.Background(), "p1", &Application{ResumeVariantID: strPtr("v1")})
		if att == nil || att.Filename != "tailored.docx" {
			t.Fatalf("want tailored.docx, got %+v", att)
		}
		if src.latestCalled {
			t.Fatal("latest-résumé fallback must not run when the variant rendered")
		}
	})

	// The defect: a deleted/unrenderable variant fell through to the profile's
	// NEWEST résumé, emailing an employer a document the user never chose.
	t.Run("variant render fails: blocks attachment without substituting parent or newest", func(t *testing.T) {
		src := &stubResumeSource{
			variantDoc:  func() (string, string, []byte, bool, error) { return "", "", nil, false, errors.New("render failed") },
			variantFile: found("parent.docx"),
			ownerFile:   foundByID("newest.docx"),
			latestID:    "newest",
			latestFound: true,
		}
		h := &Handler{resumes: src}
		att := h.resolveResumeAttachment(context.Background(), "p1", &Application{ResumeVariantID: strPtr("v1")})
		if att != nil {
			t.Fatalf("want no attachment after rendering failure, got %+v", att)
		}
		if src.latestCalled {
			t.Fatal("latest-résumé fallback must not run for an application with a variant")
		}
	})

	t.Run("no variant: honours the résumé linked to the application", func(t *testing.T) {
		src := &stubResumeSource{
			ownerFile: func(id string) (string, string, []byte, bool, error) {
				return id + ".docx", "application/docx", []byte(id), true, nil
			},
			latestID:    "newest",
			latestFound: true,
		}
		h := &Handler{resumes: src}
		att := h.resolveResumeAttachment(context.Background(), "p1", &Application{ResumeID: strPtr("linked")})
		if att == nil || att.Filename != "linked.docx" {
			t.Fatalf("want linked.docx, got %+v", att)
		}
		if src.latestCalled {
			t.Fatal("latest-résumé fallback must not override the linked résumé")
		}
	})

	t.Run("no selection at all: falls back to the newest résumé", func(t *testing.T) {
		src := &stubResumeSource{ownerFile: foundByID("newest.docx"), latestID: "newest", latestFound: true}
		h := &Handler{resumes: src}
		att := h.resolveResumeAttachment(context.Background(), "p1", &Application{})
		if att == nil || att.Filename != "newest.docx" {
			t.Fatalf("want newest.docx, got %+v", att)
		}
		if !src.latestCalled {
			t.Fatal("expected the latest-résumé fallback to run")
		}
	})

	t.Run("nothing resolvable: sends without an attachment", func(t *testing.T) {
		src := &stubResumeSource{}
		h := &Handler{resumes: src}
		if att := h.resolveResumeAttachment(context.Background(), "p1", &Application{}); att != nil {
			t.Fatalf("want nil attachment, got %+v", att)
		}
	})
}
