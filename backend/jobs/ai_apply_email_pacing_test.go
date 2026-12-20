package jobs

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type deferredEmailRunStore struct {
	Store
	aiApplyStore
	reasons     []string
	notes       []string
	holds       []AIApplyHold
	settingsErr error
}

func (s *deferredEmailRunStore) GetAIApplySettings(context.Context, string) (AIApplySettings, error) {
	return AIApplySettings{Enabled: true}, s.settingsErr
}

func (s *deferredEmailRunStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	return &Application{ID: id, Status: "saved"}, nil
}

func (s *deferredEmailRunStore) GetAIApplyRun(context.Context, string, string) (*AIApplyRun, error) {
	return nil, nil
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

type deferredEmailPacer struct {
	aiApplyEmailPacingStore
	store *deferredEmailRunStore
}

func (p deferredEmailPacer) SetAIApplyRunHold(_ context.Context, _, _ string, hold AIApplyHold) error {
	p.store.holds = append(p.store.holds, hold)
	return nil
}

type lookupProfiles struct {
	aiApplyProfiles
	err error
}

func (p lookupProfiles) ProfileByID(context.Context, string) (*profile.Profile, error) {
	return p.p, p.err
}

func TestDeferredEmailRunWaitsOutAFailedRead(t *testing.T) {
	down := errors.New("database unavailable")
	for _, tc := range []struct {
		name     string
		store    *deferredEmailRunStore
		profiles lookupProfiles
		finished string
	}{
		{name: "settings unreadable", store: &deferredEmailRunStore{settingsErr: down}, profiles: lookupProfiles{aiApplyProfiles: aiApplyProfiles{p: proProfile()}}},
		{name: "profile unreadable", store: &deferredEmailRunStore{}, profiles: lookupProfiles{err: down}},
		{name: "profile gone", store: &deferredEmailRunStore{}, finished: "profile unavailable"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newTestHandler(tc.store, nil, nil, tc.profiles, nil, nil)
			configureHealthyApplyInbox(h)
			h.sendDeferredEmailRun(context.Background(), deferredEmailPacer{store: tc.store}, tc.store, dueEmailRun{
				ID: "run-1", ProfileID: proProfile().ID, ApplicationID: "app-1", Origin: "manual",
				SiteKey: "email:jobs@acme.test", ApplyURL: "mailto:jobs@acme.test",
			})
			if tc.finished != "" {
				if len(tc.store.holds) != 0 || len(tc.store.reasons) != 1 || tc.store.reasons[0] != tc.finished {
					t.Fatalf("holds = %v, reasons = %q; want it finished as %q", tc.store.holds, tc.store.reasons, tc.finished)
				}
				return
			}
			if len(tc.store.reasons) != 0 || len(tc.store.holds) != 1 || !tc.store.holds[0].Until.After(time.Now()) {
				t.Fatalf("holds = %v, reasons = %q; want the run held for a retry", tc.store.holds, tc.store.reasons)
			}
		})
	}
}

type unreadableSettingsPacer struct {
	*deferredEmailRunStore
	aiApplyEmailPacingStore
	aiApplyPacingStore
	taken int
}

func (s *unreadableSettingsPacer) LoadAIApplyPacing(context.Context) (AIApplyPacingConfig, error) {
	return defaultAIApplyPacing(), nil
}

func (s *unreadableSettingsPacer) TakeAIApplySlot(context.Context, string, string, string, *aiApplyClaimPacing) (*AIApplyHold, error) {
	s.taken++
	return nil, nil
}

func TestEmailSlotNeedsThePersonalLimit(t *testing.T) {
	invalidateAIApplyPacing()
	t.Cleanup(invalidateAIApplyPacing)
	store := &unreadableSettingsPacer{deferredEmailRunStore: &deferredEmailRunStore{settingsErr: errors.New("database unavailable")}}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	if _, _, err := h.takeEmailSlot(context.Background(), proProfile().ID, "manual", "email:jobs@acme.test"); err == nil || store.taken != 0 {
		t.Fatalf("err = %v, slots taken = %d; want no slot without the candidate's daily limit", err, store.taken)
	}
}
