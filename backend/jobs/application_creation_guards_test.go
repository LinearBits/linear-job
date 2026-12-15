package jobs

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCreateApplicationRejectsReservedAndUnknownStages(t *testing.T) {
	for _, status := range []string{"tentative", "not-a-stage"} {
		t.Run(status, func(t *testing.T) {
			h := newTestHandler(nil, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
			req := httptest.NewRequest("POST", "/applications", strings.NewReader(`{"jobId":"44444444-4444-4444-4444-444444444444","status":"`+status+`"}`))
			rec := httptest.NewRecorder()
			h.handleCreateApplication(rec, req)
			if rec.Code != 400 {
				t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
			}
			repo := &Repository{}
			app, created, err := repo.CreateApplication(context.Background(), "11111111-1111-4111-8111-111111111111", "44444444-4444-4444-4444-444444444444", status, "Role", "Company")
			if err == nil || app != nil || created {
				t.Fatalf("app=%+v created=%v err=%v", app, created, err)
			}
		})
	}
}
