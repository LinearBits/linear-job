package resume

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type storageExportStore struct {
	*fakeStore
	variant *ResumeVariantExport
}

func (s *storageExportStore) GetResumeForOwner(ctx context.Context, id, ownerID string) (*Resume, error) {
	resume, err := s.fakeStore.GetResume(ctx, id)
	if err != nil || resume == nil || resume.OwnerProfileID != ownerID {
		return nil, err
	}
	return resume, nil
}

func (s *storageExportStore) GetResumeVariantExport(_ context.Context, variantID, requestOwnerID string) (*ResumeVariantExport, error) {
	if s.variant == nil || s.variant.ID != variantID || requestOwnerID != ownerID {
		return nil, nil
	}
	copy := *s.variant
	return &copy, nil
}

type storageExportProfiles struct {
	result      profile.StorageUploadResult
	err         error
	calls       int
	profileID   string
	filename    string
	contentType string
	data        []byte
}

func (p *storageExportProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (p *storageExportProfiles) UploadToActiveStorage(_ context.Context, profileID, filename, contentType string, data []byte) (profile.StorageUploadResult, error) {
	p.calls++
	p.profileID = profileID
	p.filename = filename
	p.contentType = contentType
	p.data = append([]byte(nil), data...)
	return p.result, p.err
}

func TestResumeExportToStorageRendersPDFForOwner(t *testing.T) {
	store := &storageExportStore{fakeStore: &fakeStore{resume: newPublicResume(fullMapping(t))}}
	profiles := &storageExportProfiles{result: profile.StorageUploadResult{
		Provider: "google_drive", Filename: "Jane_Resume_fixed.pdf", ContentType: "application/pdf",
		Size: 12, RemoteID: "file-1", Path: "Jane_Resume_fixed.pdf", UploadedAt: time.Now().UTC(),
	}}
	handler := newTestHandler(store, profiles, fakeAuth{p: paidProfile(ownerID)}, nil)
	request := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/export-to-storage", strings.NewReader(`{"format":"pdf"}`))
	response := serve(t, handler, request)
	if response.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	if profiles.calls != 1 || profiles.profileID != ownerID || profiles.filename != "Jane_Resume.pdf" || profiles.contentType != "application/pdf" || !strings.HasPrefix(string(profiles.data), "%PDF-") {
		t.Fatalf("calls=%d profile=%q filename=%q contentType=%q dataPrefix=%q", profiles.calls, profiles.profileID, profiles.filename, profiles.contentType, string(profiles.data[:min(len(profiles.data), 5)]))
	}
	if response.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("cache-control=%q", response.Header().Get("Cache-Control"))
	}
	var result profile.StorageUploadResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil || result.RemoteID != "file-1" {
		t.Fatalf("result=%+v err=%v", result, err)
	}
}

func TestResumeExportToStorageNeverUsesPublicReadAsWriteAuthority(t *testing.T) {
	resume := newPublicResume(fullMapping(t))
	store := &storageExportStore{fakeStore: &fakeStore{resume: resume}}
	profiles := &storageExportProfiles{}
	handler := newTestHandler(store, profiles, fakeAuth{p: paidProfile(otherID)}, nil)
	response := serve(t, handler, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/export-to-storage", strings.NewReader(`{"format":"pdf"}`)))
	if response.Code != http.StatusNotFound || profiles.calls != 0 {
		t.Fatalf("status=%d calls=%d body=%s", response.Code, profiles.calls, response.Body.String())
	}
}

func TestVariantExportToStorageRendersOwnedDOCX(t *testing.T) {
	variant := &ResumeVariantExport{
		ID: "v1", ResumeID: "r1", Label: "Backend", Mapping: fullMapping(t), ResumeTitle: "Jane Resume",
	}
	store := &storageExportStore{fakeStore: &fakeStore{}, variant: variant}
	profiles := &storageExportProfiles{result: profile.StorageUploadResult{Provider: "s3", Filename: "Jane_Resume_Backend_fixed.docx", RemoteID: "etag"}}
	handler := newTestHandler(store, profiles, fakeAuth{p: paidProfile(ownerID)}, nil)
	response := serve(t, handler, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/variants/v1/export-to-storage", strings.NewReader(`{"format":"docx"}`)))
	if response.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	if profiles.calls != 1 || profiles.profileID != ownerID || profiles.filename != "Jane_Resume_Backend.docx" || profiles.contentType != "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || !strings.HasPrefix(string(profiles.data), "PK") {
		t.Fatalf("calls=%d profile=%q filename=%q contentType=%q dataPrefix=%q", profiles.calls, profiles.profileID, profiles.filename, profiles.contentType, string(profiles.data[:min(len(profiles.data), 2)]))
	}
}

func TestStorageExportRoutesArePostOnlyAndMapMissingConnection(t *testing.T) {
	store := &storageExportStore{fakeStore: &fakeStore{resume: newPublicResume(fullMapping(t))}}
	profiles := &storageExportProfiles{err: profile.ErrStorageNotConfigured}
	handler := newTestHandler(store, profiles, fakeAuth{p: paidProfile(ownerID)}, nil)
	getResponse := serve(t, handler, httptest.NewRequest(http.MethodGet, "/api/resumes/r1/export-to-storage", nil))
	if getResponse.Code != http.StatusMethodNotAllowed || profiles.calls != 0 {
		t.Fatalf("GET status=%d calls=%d", getResponse.Code, profiles.calls)
	}
	postResponse := serve(t, handler, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/export-to-storage", strings.NewReader(`{"format":"docx"}`)))
	if postResponse.Code != http.StatusConflict || profiles.calls != 1 || !strings.Contains(postResponse.Body.String(), "active storage connection required") {
		t.Fatalf("POST status=%d calls=%d body=%s", postResponse.Code, profiles.calls, postResponse.Body.String())
	}
}

func TestStorageExportRejectsUnknownJSONBeforeUpload(t *testing.T) {
	store := &storageExportStore{fakeStore: &fakeStore{resume: newPublicResume(fullMapping(t))}}
	profiles := &storageExportProfiles{}
	handler := newTestHandler(store, profiles, fakeAuth{p: paidProfile(ownerID)}, nil)
	response := serve(t, handler, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/export-to-storage", strings.NewReader(`{"format":"pdf","filename":"unsafe"}`)))
	if response.Code != http.StatusBadRequest || profiles.calls != 0 {
		t.Fatalf("status=%d calls=%d body=%s", response.Code, profiles.calls, response.Body.String())
	}
}

func TestStorageExportMapsAuthorizationAndTransientFailures(t *testing.T) {
	for _, test := range []struct {
		name   string
		err    error
		status int
	}{
		{name: "authorization", err: profile.ErrStorageAuthorizationRequired, status: http.StatusConflict},
		{name: "transient", err: profile.ErrStorageProviderUnavailable, status: http.StatusServiceUnavailable},
		{name: "timeout", err: context.DeadlineExceeded, status: http.StatusGatewayTimeout},
		{name: "upload", err: profile.ErrStorageUploadFailed, status: http.StatusBadGateway},
		{name: "unexpected", err: errors.New("database failed"), status: http.StatusInternalServerError},
	} {
		t.Run(test.name, func(t *testing.T) {
			store := &storageExportStore{fakeStore: &fakeStore{resume: newPublicResume(fullMapping(t))}}
			profiles := &storageExportProfiles{err: test.err}
			handler := newTestHandler(store, profiles, fakeAuth{p: paidProfile(ownerID)}, nil)
			response := serve(t, handler, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/export-to-storage", strings.NewReader(`{"format":"pdf"}`)))
			if response.Code != test.status {
				t.Fatalf("status=%d want=%d body=%s", response.Code, test.status, response.Body.String())
			}
		})
	}
}

func TestResumeExportSupportsRedactQueryAndStorageRedactOption(t *testing.T) {
	store := &storageExportStore{fakeStore: &fakeStore{resume: newPublicResume(fullMapping(t))}}
	profiles := &storageExportProfiles{result: profile.StorageUploadResult{
		Provider: "google_drive", Filename: "Jane_Resume.docx", ContentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		Size: 20, RemoteID: "file-2", Path: "Jane_Resume.docx", UploadedAt: time.Now().UTC(),
	}}
	handler := newTestHandler(store, profiles, fakeAuth{p: paidProfile(ownerID)}, nil)

	dl := serve(t, handler, httptest.NewRequest(http.MethodGet, "/api/resumes/r1/export?format=docx&redact=1", nil))
	if dl.Code != http.StatusOK || len(dl.Body.Bytes()) == 0 {
		t.Fatalf("redacted docx status=%d body=%s", dl.Code, dl.Body.String())
	}

	post := serve(t, handler, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/export-to-storage", strings.NewReader(`{"format":"docx","redactContact":true}`)))
	if post.Code != http.StatusCreated || profiles.calls != 1 {
		t.Fatalf("redacted storage status=%d calls=%d body=%s", post.Code, profiles.calls, post.Body.String())
	}
}
