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
	bus := &recordingEventBus{}
	h.SetApplicationEventBus(bus)
	req := httptest.NewRequest("DELETE", "/applications/"+testAppID, nil)
	req.SetPathValue("id", testAppID)
	rec := httptest.NewRecorder()
	h.handleDeleteApplication(rec, req)
	if len(bus.changes()) != 0 {
		t.Fatal("rejected deletion published a change")
	}
	if rec.Code != 409 || !strings.Contains(rec.Body.String(), "pending email delivery") {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
}

type successfulDeleteStore struct{ *applicationMutationStore }

func (*successfulDeleteStore) DeleteApplication(context.Context, string, string) (bool, error) {
	return true, nil
}

func TestDeleteApplicationPublishesRemovalForOwner(t *testing.T) {
	h := newTestHandler(&successfulDeleteStore{}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	bus := &recordingEventBus{}
	h.SetApplicationEventBus(bus)
	req := httptest.NewRequest("DELETE", "/applications/"+testAppID, nil)
	req.SetPathValue("id", testAppID)
	h.handleDeleteApplication(httptest.NewRecorder(), req)
	changes := bus.changes()
	if len(changes) != 1 || bus.profiles[0] != proProfile().ID || changes[0].ApplicationID != testAppID || changes[0].Status != "" || changes[0].UpdatedAt.IsZero() {
		t.Fatalf("removal event = %+v", changes)
	}
}
