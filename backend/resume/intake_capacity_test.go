package resume

import (
	"context"
	"io"
	"net/http/httptest"
	"testing"
)

func TestIntakeCapacityRefusesWithoutReadingAndRecovers(t *testing.T) {
	releases := make([]func(), 0, maxConcurrentResumeIntakes)
	for i := 0; i < maxConcurrentResumeIntakes; i++ {
		release, ok := beginResumeIntake(httptest.NewRecorder(), httptest.NewRequest("POST", "/api/resumes", nil))
		if !ok {
			t.Fatal("capacity refused too early")
		}
		releases = append(releases, release)
		defer release()
	}
	for _, route := range []string{"/api/resumes", "/api/resumes/preview"} {
		body := &intakeReadProbe{}
		request := httptest.NewRequest("POST", route, body)
		request.Header.Set("Content-Type", "multipart/form-data; boundary=example")
		h := newTestHandler(newOriginalFileFakeStore(), fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
		result := serve(t, h, request)
		if result.Code != 503 || body.reads != 0 {
			t.Fatalf("busy intake read the body: %d %d", result.Code, body.reads)
		}
	}
	response := httptest.NewRecorder()
	if _, ok := beginResumeIntake(response, httptest.NewRequest("POST", "/api/resumes", nil)); ok || response.Code != 503 || response.Header().Get("Retry-After") == "" {
		t.Fatalf("unbounded intake: %v %d", ok, response.Code)
	}
	releases[0]()
	releases[0]()
	release, ok := beginResumeIntake(httptest.NewRecorder(), httptest.NewRequest("POST", "/api/resumes", nil))
	if !ok {
		t.Fatal("capacity did not recover")
	}
	release()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, ok := beginResumeIntake(httptest.NewRecorder(), httptest.NewRequest("POST", "/api/resumes", nil).WithContext(ctx)); ok {
		t.Fatal("cancelled upload acquired capacity")
	}
}

type intakeReadProbe struct{ reads int }

func (r *intakeReadProbe) Read([]byte) (int, error) { r.reads++; return 0, io.EOF }
