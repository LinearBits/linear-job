package resume

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	learnresume "github.com/LinearBits/linear-bits/shared/resumekit"
	"github.com/LinearBits/linear-bits/shared/safe"
)

// ResumeFileFormat is one accepted intake format as advertised to clients. It
// mirrors the Python service's FileFormatDescriptor so the two catalogs are
// interchangeable on the wire.
type ResumeFileFormat struct {
	ID          string   `json:"id"`
	Label       string   `json:"label"`
	Extensions  []string `json:"extensions"`
	MimeTypes   []string `json:"mimeTypes"`
	MaxBytes    int64    `json:"maxBytes"`
	Description string   `json:"description"`
	Limitations []string `json:"limitations"`
}

// ResumeFormatCatalog is the intake surface a client should honour. Available
// distinguishes the hardened multi-format catalog from the narrow Go fallback,
// so the UI can explain why fewer formats are on offer.
type ResumeFormatCatalog struct {
	Available      bool               `json:"available"`
	Source         string             `json:"source"` // "python" | "fallback"
	MaxUploadBytes int64              `json:"maxUploadBytes"`
	Formats        []ResumeFileFormat `json:"formats"`
}

// goFallbackFormatCatalog is what the Go extractors can actually read, at the
// conservative ceiling. Advertising the wide catalog while Python is down would
// let a user pick a format the request will then reject.
func goFallbackFormatCatalog() ResumeFormatCatalog {
	return ResumeFormatCatalog{
		Available:      false,
		Source:         "fallback",
		MaxUploadBytes: maxGoExtractorFileBytes,
		Formats: []ResumeFileFormat{
			{
				ID: "pdf", Label: "PDF", Extensions: []string{".pdf"},
				MimeTypes: []string{"application/pdf"}, MaxBytes: maxGoExtractorFileBytes,
				Description: "Text-based PDF resumes.",
				Limitations: []string{"Scanned or image-only PDFs cannot be read."},
			},
			{
				ID: "docx", Label: "Word document", Extensions: []string{".docx"},
				MimeTypes: []string{docxContentType}, MaxBytes: maxGoExtractorFileBytes,
				Description: "Modern Word documents.",
				Limitations: []string{"Legacy .doc files are not supported."},
			},
			{
				ID: "txt", Label: "Plain text", Extensions: []string{".txt"},
				MimeTypes: []string{"text/plain"}, MaxBytes: maxGoExtractorFileBytes,
				Description: "UTF-8 plain text.",
			},
			{
				ID: "markdown", Label: "Markdown", Extensions: []string{".md", ".markdown"},
				MimeTypes: []string{"text/markdown"}, MaxBytes: maxGoExtractorFileBytes,
				Description: "UTF-8 Markdown.",
			},
		},
	}
}

// uploadCeiling is the single source of truth for how large an upload may be.
// It tracks which extractor is configured to run. formatCatalog still probes
// reachability for the advertised catalog; create/extract refuse to persist
// oversized sources when the hardened reader is actually down.
func (h *Handler) uploadCeiling() int64 {
	if h.python != nil && h.python.Available() {
		return maxResumeFileBytes
	}
	return maxGoExtractorFileBytes
}

// formatCatalog resolves the intake surface, degrading to the Go catalog rather
// than failing: an unreachable parser service must not block uploads entirely.
func (h *Handler) formatCatalog(ctx context.Context) ResumeFormatCatalog {
	if h.python == nil || !h.python.Available() {
		return goFallbackFormatCatalog()
	}
	remote, err := h.python.ListFormats(ctx)
	if err != nil || len(remote.Formats) == 0 {
		return goFallbackFormatCatalog()
	}

	ceiling := h.uploadCeiling()
	catalog := ResumeFormatCatalog{
		Available:      true,
		Source:         "python",
		MaxUploadBytes: clampBytes(remote.MaxUploadBytes, ceiling),
		Formats:        make([]ResumeFileFormat, 0, len(remote.Formats)),
	}
	for _, format := range remote.Formats {
		catalog.Formats = append(catalog.Formats, ResumeFileFormat{
			ID:          format.ID,
			Label:       format.Label,
			Extensions:  format.Extensions,
			MimeTypes:   format.MimeTypes,
			MaxBytes:    clampBytes(format.MaxBytes, ceiling),
			Description: format.Description,
			Limitations: format.Limitations,
		})
	}
	return catalog
}

// clampBytes keeps the advertised size at or under what this service will
// accept. The Go MaxBytesReader is authoritative; the catalog must never
// promise a size the request layer would reject.
func clampBytes(value, ceiling int64) int64 {
	if value <= 0 || value > ceiling {
		return ceiling
	}
	return value
}

func (h *Handler) handleListResumeFormats(w http.ResponseWriter, r *http.Request) {
	httputil.WriteJSON(w, http.StatusOK, h.formatCatalog(r.Context()))
}

// extractedResume is the text plus provenance for one intake.
type extractedResume struct {
	Text       string
	Extraction *ExtractionInfo
}

// extractionOutcome describes how an extraction attempt should be reported.
type extractionOutcome struct {
	Status  int
	Code    string
	Message string
}

// deterministicExtractionVerdicts are the codes that describe the FILE rather
// than the service. Only these may be shown to the user and must never fall
// back to the Go extractors, which cannot detect most of them.
//
// The allowlist is deliberate: an unrecognized code (an older deployment
// without /extract returning 404, a proxy error page, a future code this build
// has not seen) is an availability problem, and treating it as a verdict would
// reject a perfectly good resume.
var deterministicExtractionVerdicts = map[string]struct{}{
	"unsupported_format": {}, "spoofed_format": {}, "encrypted_file": {},
	"corrupt_file": {}, "no_text": {}, "invalid_encoding": {},
	"file_too_large": {}, "text_too_large": {}, "extracted_text_too_large": {},
	"multiple_files": {}, "missing_file": {}, "invalid_multipart": {}, "content_type": {},
}

func isDeterministicExtractionVerdict(err *PythonServiceError) bool {
	_, ok := deterministicExtractionVerdicts[err.Code]
	return ok
}

// pythonExtractionErrorOutcome maps the service's error codes onto HTTP so the
// client can render per-family guidance instead of parsing prose.
func pythonExtractionErrorOutcome(err *PythonServiceError) extractionOutcome {
	switch err.Code {
	case "unsupported_format":
		return extractionOutcome{http.StatusUnsupportedMediaType, "unsupported_format",
			"That file type is not supported. Choose one of the listed formats."}
	case "spoofed_format":
		return extractionOutcome{http.StatusUnsupportedMediaType, "spoofed_format",
			"The file contents do not match its extension. Re-export it and try again."}
	case "encrypted_file":
		return extractionOutcome{http.StatusUnprocessableEntity, "encrypted_file",
			"This file is password protected. Remove the password and upload it again."}
	case "corrupt_file":
		return extractionOutcome{http.StatusUnprocessableEntity, "corrupt_file",
			"This file could not be opened. Re-export it and try again."}
	case "no_text":
		return extractionOutcome{http.StatusUnprocessableEntity, "no_text",
			"No readable text was found. If this is a scanned document, export a version with selectable text."}
	case "invalid_encoding":
		return extractionOutcome{http.StatusUnprocessableEntity, "invalid_encoding",
			"The text could not be decoded. Save it as UTF-8 and try again."}
	case "file_too_large":
		return extractionOutcome{http.StatusRequestEntityTooLarge, "file_too_large",
			"This file is too large."}
	case "text_too_large", "extracted_text_too_large":
		return extractionOutcome{http.StatusRequestEntityTooLarge, "extracted_text_too_large",
			"This document holds more text than the parser can read."}
	case "extraction_timeout", "upload_timeout", "timeout":
		return extractionOutcome{http.StatusRequestTimeout, "extraction_timeout",
			"Reading this file took too long. Try again."}
	case "extraction_busy":
		return extractionOutcome{http.StatusServiceUnavailable, "extraction_busy",
			"The document reader is busy. Try again in a moment."}
	case "multiple_files", "missing_file", "invalid_multipart", "content_type":
		return extractionOutcome{http.StatusBadRequest, "invalid_upload",
			"The upload was malformed. Choose the file again."}
	}
	return extractionOutcome{http.StatusServiceUnavailable, "extraction_unavailable",
		"The document reader is unavailable. Try again shortly."}
}

// extractionBusyBackoff are the waits between retries when the Python service
// reports its single global extraction slot is taken. Under any real
// concurrency "busy" is the normal case rather than an exception, so a short
// retry is far better than surfacing a 503.
var extractionBusyBackoff = []time.Duration{250 * time.Millisecond, 750 * time.Millisecond}

// extractResumeText reads an upload, preferring the hardened Python extractor.
//
// A deterministic verdict from that service (spoofed, encrypted, corrupt, no
// text) is returned to the caller as-is and never retried against the Go
// extractors: falling back would admit a file the stronger checker refused.
// Only availability failures degrade.
func (h *Handler) extractResumeText(
	ctx context.Context, filename, contentType string, data []byte,
) (extractedResume, *extractionOutcome) {
	if h.python != nil && h.python.Available() {
		for attempt := 0; ; attempt++ {
			result, err := h.python.Extract(ctx, filename, contentType, data)
			if err == nil {
				return extractedResume{
					Text: result.Text,
					Extraction: &ExtractionInfo{
						Source:    "python",
						FormatID:  result.FormatID,
						MediaType: result.MediaType,
						SizeBytes: result.SizeBytes,
						Warnings:  result.Warnings,
						Metrics:   result.Metrics,
					},
				}, nil
			}

			var serviceErr *PythonServiceError
			if !errors.As(err, &serviceErr) {
				break // transport failure: fall back
			}
			if isDeterministicExtractionVerdict(serviceErr) {
				outcome := pythonExtractionErrorOutcome(serviceErr)
				return extractedResume{}, &outcome
			}
			if serviceErr.Code != "extraction_busy" || attempt >= len(extractionBusyBackoff) {
				break // availability problem: degrade to the Go extractors
			}
			if err := safe.SleepContext(ctx, extractionBusyBackoff[attempt]); err != nil {
				outcome := pythonExtractionErrorOutcome(serviceErr)
				return extractedResume{}, &outcome
			}
		}
	}

	// Go extractors permanently reject anything over 2 MiB. Do not degrade an
	// oversized upload into a "file too large" / empty-source path that the
	// create handler might persist as a failed resume slot.
	if int64(len(data)) > maxGoExtractorFileBytes {
		return extractedResume{}, &extractionOutcome{
			Status:  http.StatusServiceUnavailable,
			Code:    "extraction_unavailable",
			Message: "The document reader is unavailable. Try again shortly.",
		}
	}

	text, err := ExtractResumeText(filename, contentType, data)
	if err != nil {
		// A file the Go reader opened but found no usable text in is a verdict
		// about the file, the same one the Python service gives.
		switch {
		case errors.Is(err, learnresume.ErrUnreadableDocument):
			outcome := pythonExtractionErrorOutcome(&PythonServiceError{Code: "no_text"})
			return extractedResume{}, &outcome
		case errors.Is(err, learnresume.ErrEncryptedDocument):
			outcome := pythonExtractionErrorOutcome(&PythonServiceError{Code: "encrypted_file"})
			return extractedResume{}, &outcome
		}
		// Otherwise the Go extractors cannot read the format at all, so a failure
		// here after Python was unreachable is an availability problem, not a
		// verdict about the file.
		return extractedResume{}, &extractionOutcome{
			Status: http.StatusServiceUnavailable, Code: "extraction_unavailable",
			Message: "The document reader is unavailable. Try again shortly.",
		}
	}
	return extractedResume{
		Text:       text,
		Extraction: &ExtractionInfo{Source: "go", MediaType: contentType, SizeBytes: len(data)},
	}, nil
}

// formatFileSizeLimit renders a byte ceiling for user-facing copy, so the
// message always matches whichever extractor is actually in play.
func formatFileSizeLimit(limit int64) string {
	mib := limit / (1 << 20)
	if mib <= 0 {
		return "1MB"
	}
	return strconv.FormatInt(mib, 10) + "MB"
}

// writeResumeExtractionErr sends a stable machine-readable code alongside the
// message. httputil.WriteErr emits only {"error":...}, which forces clients to
// substring-match prose -- and mis-classify when the wording changes.
func writeResumeExtractionErr(w http.ResponseWriter, outcome extractionOutcome) {
	if outcome.Status == http.StatusServiceUnavailable {
		w.Header().Set("Retry-After", "3")
	}
	httputil.WriteJSON(w, outcome.Status, map[string]any{
		"error": outcome.Message,
		"code":  outcome.Code,
	})
}
