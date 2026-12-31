package resume

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type budgetedUploadFake struct {
	*originalFileFakeStore
	failure       error
	calls         int
	releaseCalls  int
	releasedOwner string
	releasedSize  int64
	size          int64
	owner         string
	accept        bool
}

func (s *budgetedUploadFake) ReserveUploadProcessing(_ context.Context, owner string, size int64) (bool, error) {
	s.calls++
	s.owner = owner
	s.size = size
	return s.accept, s.failure
}

func (s *budgetedUploadFake) ReleaseUploadProcessing(_ context.Context, owner string, size int64) error {
	s.releaseCalls++
	s.releasedOwner = owner
	s.releasedSize = size
	return nil
}

func TestUploadBudgetRejectsBeforeProcessing(t *testing.T) {
	for _, route := range []string{"/api/resumes", "/api/resumes/preview"} {
		for _, unavailable := range []bool{false, true} {
			t.Run(route+map[bool]string{false: "/limit", true: "/unavailable"}[unavailable], func(t *testing.T) {
				repo := &budgetedUploadFake{originalFileFakeStore: newOriginalFileFakeStore()}
				expected := http.StatusTooManyRequests
				if unavailable {
					repo.failure = errors.New("ledger unavailable")
					expected = http.StatusServiceUnavailable
				}
				h := newUploadHandler(t, repo)
				data := []byte("%PDF- invalid document that must not reach extraction")
				req := multipartResumeRequest(t, "cv.pdf", "application/pdf", data)
				req.URL.Path = route
				result := serve(t, h, req)
				if result.Code != expected {
					t.Fatalf("status %d: %s", result.Code, result.Body.String())
				}
				if repo.calls != 1 || repo.owner != ownerID || repo.size != int64(len(data)) {
					t.Fatalf("budget was not charged to the owner: %+v", repo)
				}
				if !unavailable && result.Header().Get("Retry-After") == "" {
					t.Fatal("daily limit omitted retry time")
				}
			})
		}
	}
}

type budgetedReprocessFake struct {
	*ingestionFakeStore
	calls int
}

func (s *budgetedReprocessFake) ReserveUploadProcessing(context.Context, string, int64) (bool, error) {
	s.calls++
	return false, nil
}
func TestUploadBudgetAlsoBoundsReprocessing(t *testing.T) {
	base := newIngestionFakeStore(&fakeStore{resume: &Resume{ID: "resume-1", OwnerProfileID: ownerID, FileSizeBytes: 100}})
	base.current = Resume{ID: "resume-1", OwnerProfileID: ownerID, FileSizeBytes: 100}
	repo := &budgetedReprocessFake{ingestionFakeStore: base}
	h := newUploadHandler(t, repo)
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/resume-1/process", nil)
	result := serve(t, h, req)
	if result.Code != http.StatusTooManyRequests || repo.calls != 1 || base.beginCalls != 0 {
		t.Fatalf("reprocessing bypassed budget: %d %s", result.Code, result.Body.String())
	}
}

// A retry refused for missing AI access used to reserve the daily budget
// first, so repeated clicks used up the member's upload attempts.
func TestReprocessingWithoutAIAccessSpendsNoBudget(t *testing.T) {
	base := newIngestionFakeStore(&fakeStore{resume: &Resume{ID: "resume-1", OwnerProfileID: ownerID, FileSizeBytes: 100}})
	base.current = Resume{ID: "resume-1", OwnerProfileID: ownerID, FileSizeBytes: 100}
	repo := &budgetedReprocessFake{ingestionFakeStore: base}
	for _, p := range []*profile.Profile{{ID: ownerID, PlanID: "free"}, paidProfile(ownerID)} {
		h := newTestHandler(repo, fakeProfiles{}, fakeAuth{p: p}, nil)
		result := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/resume-1/process", nil))
		if result.Code != http.StatusForbidden || repo.calls != 0 {
			t.Fatalf("status=%d budget calls=%d, want 403 with no reservation", result.Code, repo.calls)
		}
	}
}

func TestUploadBudgetReleasedOnExtractionError(t *testing.T) {
	repo := &budgetedUploadFake{originalFileFakeStore: newOriginalFileFakeStore(), accept: true}
	h := newUploadHandler(t, repo)
	data := []byte("%PDF- corrupt pdf that fails extraction")
	req := multipartResumeRequest(t, "cv.pdf", "application/pdf", data)
	req.URL.Path = "/api/resumes"
	result := serve(t, h, req)
	if result.Code < 400 {
		t.Fatalf("expected extraction failure, got %d: %s", result.Code, result.Body.String())
	}
	if repo.calls != 1 || repo.releaseCalls != 1 || repo.releasedOwner != ownerID || repo.releasedSize != int64(len(data)) {
		t.Fatalf("expected budget release on extraction error: %+v", repo)
	}
}
