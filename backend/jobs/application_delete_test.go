package jobs

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
)

type activeDeliveryDeleteStore struct{ *applicationMutationStore }

func (*activeDeliveryDeleteStore) DeleteApplication(context.Context, string, string) (bool, error) {
	return false, errApplicationDeliveryActive
}

func TestDeleteApplicationReportsActiveDeliveryConflict(t *testing.T) {
	h := newTestHandler(&activeDeliveryDeleteStore{}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	req := httptest.NewRequest("DELETE", "/applications/"+testAppID, nil)
	req.SetPathValue("id", testAppID)
	rec := httptest.NewRecorder()
	h.handleDeleteApplication(rec, req)
	if rec.Code != 409 || !strings.Contains(rec.Body.String(), "pending email delivery") {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
}
