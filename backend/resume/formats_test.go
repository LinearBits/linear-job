package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func handlerWithPython(t *testing.T, mux *http.ServeMux) *Handler {
	t.Helper()
	h := &Handler{}
	if mux != nil {
		h.python = newTestPythonClient(t, mux)
	}
	return h
}

func TestUploadCeilingTracksWhichExtractorWillRun(t *testing.T) {
	withPython := handlerWithPython(t, http.NewServeMux())
	if got := withPython.uploadCeiling(); got != maxResumeFileBytes {
		t.Fatalf("ceiling with the hardened extractor = %d, want %d", got, maxResumeFileBytes)
	}

	withoutPython := handlerWithPython(t, nil)
	if got := withoutPython.uploadCeiling(); got != maxGoExtractorFileBytes {
		t.Fatalf("ceiling on the Go fallback = %d, want the conservative %d", got, maxGoExtractorFileBytes)
	}
}

// Advertising a format the request layer will reject is worse than advertising
// fewer formats, so the fallback catalog must describe only what Go can read.
func TestFormatCatalogFallsBackToTheGoCatalogWhenPythonIsUnreachable(t *testing.T) {
	catalog := handlerWithPython(t, nil).formatCatalog(context.Background())

	if catalog.Available || catalog.Source != "fallback" {
		t.Fatalf("catalog = %+v, want an unavailable fallback", catalog)
	}
	if catalog.MaxUploadBytes != maxGoExtractorFileBytes {
		t.Fatalf("maxUploadBytes = %d, want the 2 MiB Go ceiling", catalog.MaxUploadBytes)
	}
	if len(catalog.Formats) != 4 {
		t.Fatalf("got %d formats, want exactly pdf/docx/txt/markdown", len(catalog.Formats))
	}
	for _, format := range catalog.Formats {
		if format.MaxBytes != maxGoExtractorFileBytes {
			t.Fatalf("%s advertises %d bytes, want the Go ceiling", format.ID, format.MaxBytes)
		}
	}
}

// The Go MaxBytesReader is authoritative; a service that advertises more than
// this build accepts must be clamped, not echoed.
func TestFormatCatalogClampsAdvertisedSizesToTheServiceCeiling(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/formats", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"formats": []map[string]any{
				{"id": "pdf", "label": "PDF", "extensions": []string{".pdf"}, "maxBytes": 999 << 20},
				{"id": "odt", "label": "ODT", "extensions": []string{".odt"}, "maxBytes": 1 << 20},
			},
			"maxUploadBytes": 999 << 20,
		})
	})

	catalog := handlerWithPython(t, mux).formatCatalog(context.Background())

	if !catalog.Available || catalog.Source != "python" {
		t.Fatalf("catalog = %+v, want the live python catalog", catalog)
	}
	if catalog.MaxUploadBytes != maxResumeFileBytes {
		t.Fatalf("maxUploadBytes = %d, want it clamped to %d", catalog.MaxUploadBytes, maxResumeFileBytes)
	}
	if catalog.Formats[0].MaxBytes != maxResumeFileBytes {
		t.Fatalf("oversized format advertised %d, want it clamped", catalog.Formats[0].MaxBytes)
	}
	// A format smaller than the ceiling keeps its own stricter limit.
	if catalog.Formats[1].MaxBytes != 1<<20 {
		t.Fatalf("stricter format = %d, want its own 1 MiB limit preserved", catalog.Formats[1].MaxBytes)
	}
}

func TestFormatCatalogFallsBackWhenTheServiceErrors(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/formats", func(w http.ResponseWriter, _ *http.Request) {
		writeServiceError(w, http.StatusInternalServerError, "internal_error", "boom")
	})

	catalog := handlerWithPython(t, mux).formatCatalog(context.Background())
	if catalog.Available || len(catalog.Formats) != 4 {
		t.Fatalf("catalog = %+v, want the Go fallback rather than an empty list", catalog)
	}
}

func TestListResumeFormatsRouteReturnsTheCatalog(t *testing.T) {
	recorder := httptest.NewRecorder()
	handlerWithPython(t, nil).handleListResumeFormats(
		recorder, httptest.NewRequest(http.MethodGet, "/api/resumes/formats", nil),
	)

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", recorder.Code)
	}
	var body ResumeFormatCatalog
	if err := json.NewDecoder(recorder.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if len(body.Formats) == 0 || body.MaxUploadBytes == 0 {
		t.Fatalf("body = %+v, want a usable catalog", body)
	}
}

// The wide formats have no Go extractor at all, so admitting them while the
// hardened service is down would guarantee a failed parse.
func TestNormalizeResumeUploadTypeOnlyWidensWhenPythonIsAvailable(t *testing.T) {
	odt := []byte("PK\x03\x04 not really an odt")

	if _, err := NormalizeResumeUploadType("cv.odt", "", odt, false); err == nil {
		t.Fatal(".odt must be rejected when only the Go extractors are available")
	}

	mediaType, err := NormalizeResumeUploadType("cv.odt", "", odt, true)
	if err != nil {
		t.Fatalf("with the hardened extractor available, .odt must be admitted: %v", err)
	}
	if mediaType != "application/vnd.oasis.opendocument.text" {
		t.Fatalf("mediaType = %q", mediaType)
	}
}

func TestNormalizeResumeUploadTypeStillVerifiesTheNarrowFormats(t *testing.T) {
	// A .pdf whose bytes are not a PDF must be rejected on both paths -- the
	// widened gate only bypasses verification for formats Go cannot check.
	for _, pythonAvailable := range []bool{false, true} {
		if _, err := NormalizeResumeUploadType("cv.pdf", "application/pdf", []byte("just text"), pythonAvailable); err == nil {
			t.Fatalf("pythonAvailable=%v: a spoofed PDF must still be rejected", pythonAvailable)
		}
	}
}

func TestExtractResumeTextPrefersPythonAndRecordsProvenance(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/extract", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"file":     map[string]any{"name": "cv.odt", "formatId": "odt", "mediaType": "application/vnd.oasis.opendocument.text", "sizeBytes": 9},
			"text":     "Maya Chen",
			"warnings": []string{},
			"metrics":  map[string]float64{"pageCount": 2},
		})
	})

	got, outcome := handlerWithPython(t, mux).extractResumeText(
		context.Background(), "cv.odt", "application/vnd.oasis.opendocument.text", []byte("bytes"),
	)

	if outcome != nil {
		t.Fatalf("unexpected failure: %+v", outcome)
	}
	if got.Text != "Maya Chen" {
		t.Fatalf("text = %q", got.Text)
	}
	if got.Extraction == nil || got.Extraction.Source != "python" || got.Extraction.FormatID != "odt" {
		t.Fatalf("extraction provenance = %+v, want the python source recorded", got.Extraction)
	}
	if got.Extraction.Metrics["pageCount"] != 2 {
		t.Fatalf("metrics lost: %+v", got.Extraction.Metrics)
	}
}

// Falling back here would run the file through the weaker Go gate, which cannot
// detect spoofing at all -- exactly the check that just rejected it.
func TestExtractResumeTextDoesNotFallBackOnADeterministicVerdict(t *testing.T) {
	var goPathReached bool
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/extract", func(w http.ResponseWriter, _ *http.Request) {
		goPathReached = true
		writeServiceError(w, http.StatusUnsupportedMediaType, "spoofed_format", "contents do not match")
	})

	// Valid TXT bytes: the Go extractor would happily read these, so if the
	// fallback ran, the call would succeed and this assertion would fail.
	_, outcome := handlerWithPython(t, mux).extractResumeText(
		context.Background(), "cv.txt", "text/plain", []byte("plain text resume"),
	)

	if !goPathReached {
		t.Fatal("the python extractor was never called")
	}
	if outcome == nil {
		t.Fatal("a spoofed file must be rejected, not silently read by the Go extractor")
	}
	if outcome.Code != "spoofed_format" || outcome.Status != http.StatusUnsupportedMediaType {
		t.Fatalf("outcome = %+v, want the spoofed_format verdict surfaced", outcome)
	}
}

// An unknown code means the service is misbehaving or absent, not that the file
// is bad; rejecting on it would refuse perfectly good resumes.
func TestExtractResumeTextFallsBackOnUnrecognizedServiceErrors(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/extract", func(w http.ResponseWriter, _ *http.Request) {
		// e.g. an older deployment with no /extract route at all.
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`<html>not found</html>`))
	})

	got, outcome := handlerWithPython(t, mux).extractResumeText(
		context.Background(), "cv.txt", "text/plain", []byte("plain text resume"),
	)

	if outcome != nil {
		t.Fatalf("expected a fallback to the Go extractor, got %+v", outcome)
	}
	if got.Text != "plain text resume" {
		t.Fatalf("text = %q, want the Go extractor's output", got.Text)
	}
	if got.Extraction == nil || got.Extraction.Source != "go" {
		t.Fatalf("extraction = %+v, want the go source recorded", got.Extraction)
	}
}

// The service holds a single process-wide extraction slot, so "busy" is the
// normal case under concurrency rather than an error worth showing a user.
func TestExtractResumeTextRetriesBusyThenFallsBack(t *testing.T) {
	var attempts int
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/extract", func(w http.ResponseWriter, _ *http.Request) {
		attempts++
		writeServiceError(w, http.StatusServiceUnavailable, "extraction_busy", "slot taken")
	})

	got, outcome := handlerWithPython(t, mux).extractResumeText(
		context.Background(), "cv.txt", "text/plain", []byte("plain text resume"),
	)

	if attempts != len(extractionBusyBackoff)+1 {
		t.Fatalf("made %d attempts, want %d before giving up", attempts, len(extractionBusyBackoff)+1)
	}
	if outcome != nil {
		t.Fatalf("a busy reader must degrade to the Go extractor, got %+v", outcome)
	}
	if got.Extraction.Source != "go" {
		t.Fatalf("extraction source = %q, want the go fallback", got.Extraction.Source)
	}
}

// Oversized uploads must not degrade into the Go extractor (which permanently
// rejects >2 MiB) — surface an availability failure instead.
func TestExtractResumeTextDoesNotFallBackWhenOversizedAndPythonFails(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/extract", func(w http.ResponseWriter, _ *http.Request) {
		writeServiceError(w, http.StatusServiceUnavailable, "extraction_unavailable", "down")
	})

	oversized := make([]byte, maxGoExtractorFileBytes+1)
	_, outcome := handlerWithPython(t, mux).extractResumeText(
		context.Background(), "cv.pdf", "application/pdf", oversized,
	)

	if outcome == nil {
		t.Fatal("expected a failure for an oversized upload when python is down")
	}
	if outcome.Status != http.StatusServiceUnavailable || outcome.Code != "extraction_unavailable" {
		t.Fatalf("outcome = %+v, want a 503 availability error", outcome)
	}
}

// A format Go cannot read, with the service down, is genuinely unserviceable --
// and must say so as an outage rather than blaming the file.
func TestExtractResumeTextReportsUnavailableWhenNeitherPathCanRead(t *testing.T) {
	_, outcome := handlerWithPython(t, nil).extractResumeText(
		context.Background(), "cv.odt", "application/vnd.oasis.opendocument.text", []byte("bytes"),
	)

	if outcome == nil {
		t.Fatal("expected a failure when no extractor can read the file")
	}
	if outcome.Status != http.StatusServiceUnavailable || outcome.Code != "extraction_unavailable" {
		t.Fatalf("outcome = %+v, want a 503 availability error", outcome)
	}
}

func TestFormatFileSizeLimitRendersUserFacingCopy(t *testing.T) {
	if got := formatFileSizeLimit(maxResumeFileBytes); got != "25MB" {
		t.Fatalf("formatFileSizeLimit(25 MiB) = %q, want 25MB", got)
	}
	if got := formatFileSizeLimit(maxGoExtractorFileBytes); got != "2MB" {
		t.Fatalf("formatFileSizeLimit(2 MiB) = %q, want 2MB", got)
	}
}

func TestWriteResumeExtractionErrCarriesACodeAndRetryAfter(t *testing.T) {
	recorder := httptest.NewRecorder()
	writeResumeExtractionErr(recorder, extractionOutcome{
		Status: http.StatusServiceUnavailable, Code: "extraction_busy", Message: "busy",
	})

	if recorder.Header().Get("Retry-After") != "3" {
		t.Fatal("a 503 must advertise Retry-After so clients back off predictably")
	}
	var body struct {
		Error string `json:"error"`
		Code  string `json:"code"`
	}
	if err := json.NewDecoder(recorder.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	// The code is what lets the client pick copy without substring-matching prose.
	if body.Code != "extraction_busy" || !strings.Contains(body.Error, "busy") {
		t.Fatalf("body = %+v", body)
	}
}

// A PDF the Go reader opens but finds no words in (only a font program here)
// is a verdict about the file: say so, rather than blaming an outage or
// filling the résumé with font tables.
func TestExtractResumeTextReportsNoTextForAnUnreadablePDF(t *testing.T) {
	pdf := []byte("%PDF-1.7\n1 0 obj\n<< /Length1 40 >>\nstream\n\x00\x01hhea$hmtx^(loca)(maxp) (name#=post)\nendstream\nendobj\n%%EOF\n")

	_, outcome := handlerWithPython(t, nil).extractResumeText(
		context.Background(), "cv.pdf", "application/pdf", pdf,
	)

	if outcome == nil {
		t.Fatal("expected a failure for a PDF with no page text")
	}
	if outcome.Status != http.StatusUnprocessableEntity || outcome.Code != "no_text" {
		t.Fatalf("outcome = %+v, want a 422 no_text verdict", outcome)
	}
}
