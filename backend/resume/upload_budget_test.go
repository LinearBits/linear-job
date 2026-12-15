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
	failure error
	calls   int
	size    int64
	owner   string
}

func (s *budgetedUploadFake) ReserveUploadProcessing(_ context.Context, owner string, size int64) (bool, error) {
	s.calls++
	s.owner = owner
	s.size = size
	return false, s.failure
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
				h := newTestHandler(repo, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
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
	h := newTestHandler(repo, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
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
	free := &profile.Profile{ID: ownerID, PlanID: "free", SubscriptionStatus: "none"}
	h := newTestHandler(repo, fakeProfiles{}, fakeAuth{p: free}, nil)
	result := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/resume-1/process", nil))
	if result.Code != http.StatusForbidden || repo.calls != 0 {
		t.Fatalf("status=%d budget calls=%d, want 403 with no reservation", result.Code, repo.calls)
	}
}
