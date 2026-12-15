package jobs

import (
	"context"
	"errors"
	"testing"
)

type renderedResumeSource struct {
	stubResumeSource
	err                           error
	seenID, seenOwner, seenFormat string
}

func (s *renderedResumeSource) ResumeDocumentForOwner(_ context.Context, id, owner, format string) (string, string, []byte, bool, error) {
	s.seenID, s.seenOwner, s.seenFormat = id, owner, format
	if s.err != nil {
		return "", "", nil, false, s.err
	}
	return "current." + format, "application/octet-stream", []byte("complete current resume"), true, nil
}

func TestApplicationDocumentUsesCurrentMapping(t *testing.T) {
	for _, format := range []string{"pdf", "docx"} {
		source := &renderedResumeSource{}
		source.ownerFile = func(string) (string, string, []byte, bool, error) {
			t.Fatal("must not read stale original or seed bytes")
			return "", "", nil, false, nil
		}
		h := &Handler{resumes: source}
		filename, _, data, found, err := h.resumeApplicationDocument(context.Background(), "selected", "owner", format)
		if err != nil || !found || filename != "current."+format || string(data) != "complete current resume" || source.seenID != "selected" || source.seenOwner != "owner" || source.seenFormat != format {
			t.Fatalf("wrong rendered document: %q %q %v %v %+v", filename, data, found, err, source)
		}
		source.err = errors.New("render failed")
		att := h.resolveResumeAttachment(context.Background(), "owner", &Application{ResumeID: strPtr("selected")})
		if att != nil {
			t.Fatal("render failure must not send the original")
		}
	}
}

func TestApplicationAttachmentRejectsPlaceholders(t *testing.T) {
	for _, filename := range []string{"resume.txt", "seed.txt", " SEED.TXT "} {
		source := &stubResumeSource{
			ownerFile: func(string) (string, string, []byte, bool, error) {
				return filename, "text/plain", []byte("Name only"), true, nil
			},
			variantFile: func() (string, string, []byte, bool, error) {
				return filename, "text/plain", []byte("Name only"), true, nil
			},
		}
		h := &Handler{resumes: source}
		for _, app := range []*Application{{ResumeID: strPtr("selected")}, {ResumeVariantID: strPtr("variant")}} {
			if h.resolveResumeAttachment(context.Background(), "owner", app) != nil {
				t.Fatalf("attached placeholder %q", filename)
			}
		}
	}
}
