package jobs

import (
	"context"
	"errors"
	"strings"
	"testing"
)

type deferredEmailRunStore struct {
	Store
	aiApplyStore
	reasons []string
	notes   []string
}

func (s *deferredEmailRunStore) GetAIApplySettings(context.Context, string) (AIApplySettings, error) {
	return AIApplySettings{Enabled: true}, nil
}

func (s *deferredEmailRunStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	return &Application{ID: id, Status: "saved"}, nil
}

func (s *deferredEmailRunStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return nil, errors.New(`ERROR: relation "linear_job.jobtrace_applicant_profile" does not exist (SQLSTATE 42P01)`)
}

func (s *deferredEmailRunStore) FinishAIApplyRun(_ context.Context, _, id, status, reason, _ string, _ bool, _ []string, _ string) (*AIApplyRun, error) {
	s.reasons = append(s.reasons, reason)
	return &AIApplyRun{ID: id, Status: status, Reason: reason, JobTitle: "Backend Engineer"}, nil
}

func (s *deferredEmailRunStore) CreateNotification(_ context.Context, _, _, _, body string, _, _ *string) (Notification, error) {
	s.notes = append(s.notes, body)
	return Notification{}, nil
}

// A deferred email run that fails stores its reason on the run and in the
// candidate's notification, so a database error must never be that reason.
func TestDeferredEmailRunFailureHidesInternalErrors(t *testing.T) {
	store := &deferredEmailRunStore{}
	h := newTestHandler(store, nil, nil, aiApplyProfiles{p: proProfile()}, nil, nil)
	configureHealthyApplyInbox(h)
	h.sendDeferredEmailRun(context.Background(), nil, store, dueEmailRun{
		ID: "run-1", ProfileID: proProfile().ID, ApplicationID: "app-1", Origin: "manual",
		SiteKey: "email:jobs@acme.test", ApplyURL: "mailto:jobs@acme.test",
	})
	if len(store.reasons) != 1 || store.reasons[0] != "email application could not be sent" {
		t.Fatalf("run reasons = %q", store.reasons)
	}
	for _, note := range store.notes {
		if strings.Contains(note, "SQLSTATE") || strings.Contains(note, "relation") {
			t.Fatalf("notification leaked the database error: %q", note)
		}
	}
	if len(store.notes) != 1 {
		t.Fatalf("notifications = %q", store.notes)
	}
}
