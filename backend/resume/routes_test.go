package resume

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// /api/resumes/formats sits under the same prefix as /api/resumes/{id}. Go's
// ServeMux prefers the more specific literal, but that is easy to break by
// reordering or renaming, and the failure mode is silent: the catalog request
// would be served as "fetch the resume whose id is 'formats'" and 404 or leak.
func TestFormatsRouteIsNotCapturedByTheResumeIDPattern(t *testing.T) {
	handler := &Handler{}
	mux := http.NewServeMux()
	handler.Register(mux)

	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/resumes/formats", nil))

	// handleGetResume needs auth and would fail well before 200; the catalog
	// handler needs none and always answers with a usable body.
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 from the formats handler", recorder.Code)
	}
	body := recorder.Body.String()
	if !strings.Contains(body, `"formats"`) || !strings.Contains(body, `"maxUploadBytes"`) {
		t.Fatalf("body = %s, want the format catalog rather than a resume lookup", body)
	}
}
