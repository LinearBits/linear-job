package jobs

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type fakeExtensionResumeUploader struct {
	called    bool
	profileID string
}

func (f *fakeExtensionResumeUploader) ExtensionUploadResume(w http.ResponseWriter, _ *http.Request, profileID string) {
	f.called = true
	f.profileID = profileID
	w.WriteHeader(http.StatusCreated)
	_, _ = w.Write([]byte(`{"id":"res-1"}`))
}

func TestHandleExtensionUploadResume(t *testing.T) {
	profileID := "11111111-1111-4111-8111-111111111111"
	token := "ljx_resume_upload_token"

	t.Run("missing vault:read returns 403 insufficient_scope", func(t *testing.T) {
		store := newPortalMailTestStore(profileID, token, []string{scopeApplicationsRead, scopeApplicationsWrite})
		uploader := &fakeExtensionResumeUploader{}
		h := NewHandler(store, nil, nil, nil, nil, nil)
		h.SetResumeUploader(uploader)
		mux := http.NewServeMux()
		h.Register(mux)

		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/resumes", strings.NewReader("--boundary--"))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if body, refused := decodeInsufficientScope(rec); !refused || body.Fields.Scope != scopeVaultRead {
			t.Fatalf("expected 403 insufficient_scope for vault:read, got %d %s", rec.Code, rec.Body.String())
		}
		if uploader.called {
			t.Fatal("uploader must not be called when vault:read is missing")
		}
	})

	t.Run("missing uploader returns 503", func(t *testing.T) {
		store := newPortalMailTestStore(profileID, token, baseExtensionScopes)
		h := NewHandler(store, nil, nil, nil, nil, nil)
		mux := http.NewServeMux()
		h.Register(mux)

		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/resumes", strings.NewReader("--boundary--"))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("expected 503 without uploader, got %d %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("delegates to uploader with authenticated profileID", func(t *testing.T) {
		store := newPortalMailTestStore(profileID, token, baseExtensionScopes)
		uploader := &fakeExtensionResumeUploader{}
		h := NewHandler(store, nil, nil, nil, nil, nil)
		h.SetResumeUploader(uploader)
		mux := http.NewServeMux()
		h.Register(mux)

		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/resumes", strings.NewReader("--boundary--"))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated || !uploader.called || uploader.profileID != profileID {
			t.Fatalf("expected 201 delegation to %s, got code=%d called=%v profile=%q body=%s",
				profileID, rec.Code, uploader.called, uploader.profileID, rec.Body.String())
		}
	})
}
