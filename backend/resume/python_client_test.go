package resume

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
)

func newTestPythonClient(t *testing.T, mux *http.ServeMux) *PythonParserClient {
	t.Helper()
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	return newPythonParserClient(server.URL+"/api", server.Client())
}

func writeServiceError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error": map[string]string{"code": code, "message": message},
	})
}

// A deterministic verdict about the file must arrive with its code intact, so
// the upload handler can render the right guidance instead of guessing from
// prose. Retryable() must say "do not fall back" for these.
func TestExtractSurfacesDeterministicServiceErrorsWithTheirCode(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/extract", func(w http.ResponseWriter, _ *http.Request) {
		writeServiceError(w, http.StatusUnprocessableEntity, "encrypted_file", "This PDF is password protected.")
	})

	_, err := newTestPythonClient(t, mux).Extract(context.Background(), "cv.pdf", "application/pdf", []byte("%PDF-"))

	var serviceErr *PythonServiceError
	if !errors.As(err, &serviceErr) {
		t.Fatalf("err = %v, want a *PythonServiceError", err)
	}
	if serviceErr.Code != "encrypted_file" || serviceErr.Status != http.StatusUnprocessableEntity {
		t.Fatalf("error = %+v, want the service's own code and status", serviceErr)
	}
	if serviceErr.Retryable() {
		t.Fatal("an encrypted file is a verdict, not an outage: it must never fall back to the Go extractor")
	}
}

func TestExtractTreatsBusyAndServerFailuresAsRetryable(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		code   string
	}{
		{"busy", http.StatusServiceUnavailable, "extraction_busy"},
		{"timeout", http.StatusRequestTimeout, "extraction_timeout"},
		{"unknown 5xx", http.StatusBadGateway, "weird_upstream"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mux := http.NewServeMux()
			mux.HandleFunc("POST /api/extract", func(w http.ResponseWriter, _ *http.Request) {
				writeServiceError(w, tc.status, tc.code, "try again")
			})

			_, err := newTestPythonClient(t, mux).Extract(context.Background(), "cv.pdf", "application/pdf", []byte("x"))

			var serviceErr *PythonServiceError
			if !errors.As(err, &serviceErr) {
				t.Fatalf("err = %v, want a *PythonServiceError", err)
			}
			if !serviceErr.Retryable() {
				t.Fatalf("%+v should be retryable so extraction degrades to the Go path", serviceErr)
			}
		})
	}
}

// The service reads exactly one part named "file" and rejects anything else.
func TestExtractPostsASingleFilePartWithTheDeclaredContentType(t *testing.T) {
	var gotField, gotFilename, gotPartType string
	var gotBody []byte
	var partCount int

	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/extract", func(w http.ResponseWriter, r *http.Request) {
		_, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil {
			t.Fatal(err)
		}
		reader := multipart.NewReader(r.Body, params["boundary"])
		for {
			part, err := reader.NextPart()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				t.Fatal(err)
			}
			partCount++
			gotField, gotFilename = part.FormName(), part.FileName()
			gotPartType = part.Header.Get("Content-Type")
			gotBody, _ = io.ReadAll(part)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"file":     map[string]any{"name": "cv.odt", "formatId": "odt", "mediaType": "application/vnd.oasis.opendocument.text", "sizeBytes": 5},
			"text":     "Maya Chen\nStaff Engineer",
			"warnings": []string{"styles ignored"},
			"metrics":  map[string]float64{"characterCount": 24},
		})
	})

	// A path is passed deliberately: only the base name may reach the service.
	got, err := newTestPythonClient(t, mux).Extract(
		context.Background(), "/tmp/uploads/cv.odt", "application/vnd.oasis.opendocument.text", []byte("bytes"),
	)
	if err != nil {
		t.Fatal(err)
	}

	if partCount != 1 || gotField != "file" {
		t.Fatalf("sent %d part(s) with field %q, want exactly one named \"file\"", partCount, gotField)
	}
	if gotFilename != "cv.odt" {
		t.Fatalf("filename = %q, want the base name only", gotFilename)
	}
	if gotPartType != "application/vnd.oasis.opendocument.text" {
		t.Fatalf("part Content-Type = %q, want the declared type", gotPartType)
	}
	if string(gotBody) != "bytes" {
		t.Fatalf("body = %q", gotBody)
	}
	if got.FormatID != "odt" || got.Text != "Maya Chen\nStaff Engineer" || len(got.Warnings) != 1 {
		t.Fatalf("result = %+v", got)
	}
}

func TestListFormatsReturnsTheServiceCatalog(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/formats", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"formats": []map[string]any{
				{"id": "pdf", "label": "PDF", "extensions": []string{".pdf"}, "mimeTypes": []string{"application/pdf"}, "maxBytes": 26214400},
				{"id": "odt", "label": "OpenDocument text", "extensions": []string{".odt"}, "mimeTypes": []string{"application/vnd.oasis.opendocument.text"}, "maxBytes": 26214400},
			},
			"maxUploadBytes": 26214400,
		})
	})

	catalog, err := newTestPythonClient(t, mux).ListFormats(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Formats) != 2 || catalog.MaxUploadBytes != 26214400 {
		t.Fatalf("catalog = %+v", catalog)
	}
	if catalog.Formats[1].ID != "odt" || len(catalog.Formats[1].Extensions) != 1 {
		t.Fatalf("odt descriptor = %+v", catalog.Formats[1])
	}
}
