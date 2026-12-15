package jobs

import (
	"context"
	"strings"
)

type resumeDocumentSource interface {
	ResumeDocumentForOwner(ctx context.Context, resumeID, ownerID, format string) (string, string, []byte, bool, error)
}

type resumeDocumentMetaSource interface {
	ResumeDocumentMetaForOwner(ctx context.Context, resumeID, ownerID, format string) (filename, contentType string, ok bool, err error)
	ResumeDocumentMetaForVariant(ctx context.Context, variantID, ownerID, format string) (filename, contentType string, ok bool, err error)
}

func isResumePlaceholder(filename string) bool {
	switch strings.ToLower(strings.TrimSpace(filename)) {
	case "resume.txt", "seed.txt":
		return true
	default:
		return false
	}
}

func (h *Handler) resumeApplicationDocument(ctx context.Context, resumeID, ownerID, format string) (string, string, []byte, bool, error) {
	if source, ok := h.resumes.(resumeDocumentSource); ok {
		return source.ResumeDocumentForOwner(ctx, resumeID, ownerID, format)
	}
	filename, contentType, data, found, err := h.resumes.ResumeFileForOwner(ctx, resumeID, ownerID)
	if isResumePlaceholder(filename) {
		return "", "", nil, false, err
	}
	return filename, contentType, data, found, err
}
