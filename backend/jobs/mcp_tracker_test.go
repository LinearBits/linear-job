package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"
)

type mcpTrackerTestStore struct {
	extensionCompanionTestStore
	dupCapture *ExtensionCaptureRecord
	events     []ApplicationEventDTO
	finished   []string
	contactFU  []ContactTouchInput
}

func (s *mcpTrackerTestStore) FindExtensionCapture(context.Context, string, ExtensionCaptureLookup) (*ExtensionCaptureRecord, error) {
	return s.dupCapture, nil
}

func (s *mcpTrackerTestStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	for i := range s.apps {
		if s.apps[i].ID == id {
			cp := s.apps[i]
			return &cp, nil
		}
	}
	return nil, nil
}

func (s *mcpTrackerTestStore) CreateManualApplication(_ context.Context, profileID string, in ManualApplicationInput) (*Application, error) {
	now := time.Now().UTC()
	app := Application{
		ID:         "11111111-1111-1111-1111-111111111111",
		JobTitle:   in.Title,
		JobCompany: in.Company,
		Status:     in.Status,
		Notes:      in.Notes,
		Priority:   in.Priority,
		NextAction: in.NextAction,
		CreatedAt:  now,
		UpdatedAt:  now,
	}
	if in.Status == "applied" {
		t := now
		if in.AppliedAt != nil {
			t = *in.AppliedAt
		}
		app.AppliedAt = &t
	}
	s.apps = append(s.apps, app)
	return &app, nil
}

func (s *mcpTrackerTestStore) FinishApplicationFollowUp(_ context.Context, _, appID string, _ *time.Time, note string, _ bool, _ *time.Time) error {
	s.finished = append(s.finished, appID+":"+note)
	return nil
}

func (s *mcpTrackerTestStore) SnoozeApplicationFollowUp(ctx context.Context, profileID, appID string, until time.Time) (*Application, error) {
	app, err := s.GetApplication(ctx, appID, profileID)
	if app != nil {
		app.SnoozedUntil = &until
	}
	return app, err
}

func (s *mcpTrackerTestStore) UpdateContactFollowUp(_ context.Context, in ContactTouchInput, _ time.Time) error {
	s.contactFU = append(s.contactFU, in)
	return nil
}

func (s *mcpTrackerTestStore) InsertApplicationEvent(_ context.Context, appID, _, kind, fromStatus, toStatus, note string, dueAt *time.Time) (ApplicationEventDTO, error) {
	ev := ApplicationEventDTO{
		ID:            "22222222-2222-2222-2222-222222222222",
		ApplicationID: appID,
		Kind:          kind,
		FromStatus:    fromStatus,
		ToStatus:      toStatus,
		Note:          note,
		DueAt:         dueAt,
		CreatedAt:     time.Now().UTC(),
	}
	s.events = append(s.events, ev)
	return ev, nil
}

func (s *mcpTrackerTestStore) ListApplicationEvents(context.Context, string, string) ([]ApplicationEventDTO, error) {
	return s.events, nil
}

func (s *mcpTrackerTestStore) ListApplicationReminders(_ context.Context, appID, _ string) ([]ApplicationEventDTO, error) {
	out := []ApplicationEventDTO{}
	for _, ev := range s.events {
		if ev.ApplicationID == appID && ev.Kind == "reminder" {
			out = append(out, ev)
		}
	}
	return out, nil
}

func (s *mcpTrackerTestStore) CompleteApplicationReminder(context.Context, string, string) (bool, error) {
	return true, nil
}

func (s *mcpTrackerTestStore) ListDueApplicationReminders(context.Context, string) ([]DueReminderDTO, error) {
	return nil, nil
}

func (s *mcpTrackerTestStore) ListStaleApplications(context.Context, string) ([]StaleApplicationNudgeDTO, error) {
	return nil, nil
}

func (s *mcpTrackerTestStore) UpdateContact(_ context.Context, in ContactInput) (*Contact, error) {
	for i := range s.contacts {
		if s.contacts[i].ID == in.ID {
			s.contacts[i].FullName = in.FullName
			s.contacts[i].LeadStatus = in.LeadStatus
			cp := s.contacts[i]
			return &cp, nil
		}
	}
	return nil, nil
}

type mcpResumeWithPII struct{ stubResumeSource }

func (mcpResumeWithPII) ResumeMappingForOwner(context.Context, string, string) (json.RawMessage, bool, error) {
	return json.RawMessage(`{"headline":"Staff Engineer","contact":{"name":"Ada","email":"ada@example.test","phone":"555-0100","address":"123 Main St"}}`), true, nil
}

func TestMCPTrackerLifecycleAndResumePII(t *testing.T) {
	ctx := context.Background()
	store := &mcpTrackerTestStore{}
	resumes := &mcpResumeWithPII{}
	flags := jobcontract.StaticGate{
		jobcontract.FlagJobs:           true,
		jobcontract.FlagJobsConnectors: true,
		jobcontract.FlagJobsResumes:    true,
	}
	h := NewHandler(store, nil, resumes, nil, nil, nil)
	h.SetMCPFlags(flags)
	p := &jobcontract.Profile{ID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}

	call := func(scopes []string, tool, args string) string {
		t.Helper()
		contrib := h.MCPContribution(ctx, p)
		s := mcp.Server{Scopes: scopes, Tools: contrib.Tools}
		w := httptest.NewRecorder()
		body := `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"` + tool + `","arguments":` + args + `}}`
		s.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/mcp", strings.NewReader(body)))
		return w.Body.String()
	}

	// create_application works under jobs:write and is blocked under jobs:read
	blocked := call([]string{scopeRead}, "create_application", `{"title":"Backend Engineer","company":"Acme","status":"applied"}`)
	if !strings.Contains(blocked, `"isError":true`) || len(store.apps) != 0 {
		t.Fatalf("jobs:read must not create application: %s", blocked)
	}
	created := call([]string{scopeRead, scopeWrite}, "create_application", `{"title":"Backend Engineer","company":"Acme","status":"applied","workMode":"remote","notes":"Applied via company site"}`)
	if !strings.Contains(created, `"created":true`) || len(store.apps) != 1 {
		t.Fatalf("create_application failed: %s", created)
	}

	// Duplicate detection blocks second identical manual add unless separate=true
	store.dupCapture = &ExtensionCaptureRecord{ApplicationID: store.apps[0].ID, MatchedBy: matchedBySameJob}
	dup := call([]string{scopeRead, scopeWrite}, "create_application", `{"title":"Backend Engineer","company":"Acme"}`)
	if !strings.Contains(dup, `"duplicate":true`) {
		t.Fatalf("expected duplicate warning, got %s", dup)
	}
	sep := call([]string{scopeRead, scopeWrite}, "create_application", `{"title":"Backend Engineer","company":"Acme","separate":true}`)
	if !strings.Contains(sep, `"created":true`) {
		t.Fatalf("expected separate=true to allow distinct opening: %s", sep)
	}
	store.dupCapture = nil

	appID := store.apps[0].ID
	// update_application moves stage and updates metadata
	upd := call([]string{scopeRead, scopeWrite}, "update_application", `{"applicationId":"`+appID+`","status":"interviewing","priority":"high","nextAction":"Prep system design","nextFollowUpAt":"2026-12-28"}`)
	if !strings.Contains(upd, `"status":"interviewing"`) {
		t.Fatalf("update_application failed: %s", upd)
	}

	// log_follow_up records external outreach without sending email
	fu := call([]string{scopeRead, scopeWrite}, "log_follow_up", `{"action":"log_outreach","applicationId":"`+appID+`","channel":"email","note":"Sent follow-up thanking hiring manager","followUpDays":7}`)
	if !strings.Contains(fu, `"ok":true`) || len(store.finished) != 1 {
		t.Fatalf("log_follow_up failed: %s", fu)
	}

	// Timeline & reminders
	tl := call([]string{scopeRead, scopeWrite}, "create_application_timeline_event", `{"applicationId":"`+appID+`","kind":"call","note":"Recruiter screen went well"}`)
	if !strings.Contains(tl, "Recruiter screen went well") {
		t.Fatalf("create_application_timeline_event failed: %s", tl)
	}
	rem := call([]string{scopeRead, scopeWrite}, "create_application_reminder", `{"applicationId":"`+appID+`","note":"Check in after panel","dueAt":"2026-12-30"}`)
	if !strings.Contains(rem, "Check in after panel") {
		t.Fatalf("create_application_reminder failed: %s", rem)
	}
	if out := call([]string{scopeRead}, "list_application_timeline", `{"applicationId":"`+appID+`"}`); !strings.Contains(out, "Recruiter screen") {
		t.Fatalf("list_application_timeline failed: %s", out)
	}
	if out := call([]string{scopeRead}, "list_application_reminders", `{"applicationId":"`+appID+`"}`); !strings.Contains(out, "Check in after panel") {
		t.Fatalf("list_application_reminders failed: %s", out)
	}

	// Contacts + touch
	ct := call([]string{scopeRead, scopeWrite}, "create_contact", `{"fullName":"Grace Hopper","companyName":"Acme","role":"Hiring Manager","email":"grace@acme.test","relationship":"hiring_manager"}`)
	if !strings.Contains(ct, "Grace Hopper") || len(store.contacts) != 1 {
		t.Fatalf("create_contact failed: %s", ct)
	}
	cid := store.contacts[0].ID
	if out := call([]string{scopeRead}, "list_contacts", `{}`); !strings.Contains(out, "Grace Hopper") {
		t.Fatalf("list_contacts failed: %s", out)
	}
	if out := call([]string{scopeRead}, "get_contact", `{"contactId":"`+cid+`"}`); !strings.Contains(out, "grace@acme.test") {
		t.Fatalf("get_contact failed: %s", out)
	}
	if out := call([]string{scopeRead, scopeWrite}, "update_contact", `{"contactId":"`+cid+`","leadStatus":"replied"}`); !strings.Contains(out, "replied") {
		t.Fatalf("update_contact failed: %s", out)
	}
	if out := call([]string{scopeRead, scopeWrite}, "log_contact_touch", `{"contactId":"`+cid+`","applicationId":"`+appID+`","channel":"linkedin","direction":"outbound","summary":"Connected on LinkedIn"}`); !strings.Contains(out, "Connected on LinkedIn") {
		t.Fatalf("log_contact_touch failed: %s", out)
	}

	// compMin > compMax and invalid companyId return clean user errors
	if out := call([]string{scopeRead, scopeWrite}, "create_application", `{"title":"Bad Comp","company":"Acme","compMin":200000,"compMax":100000}`); !strings.Contains(out, `"isError":true`) {
		t.Fatalf("expected compMin > compMax rejection: %s", out)
	}
	if out := call([]string{scopeRead, scopeWrite}, "create_contact", `{"fullName":"Bad Co","companyId":"not-a-uuid"}`); !strings.Contains(out, `"isError":true`) {
		t.Fatalf("expected invalid companyId rejection: %s", out)
	}

	// get_resume redacts contact PII without profile:read and includes it with profile:read
	rid := "33333333-3333-3333-3333-333333333333"
	redacted := call([]string{scopeRead}, "get_resume", `{"resumeId":"`+rid+`"}`)
	if strings.Contains(redacted, "ada@example.test") || strings.Contains(redacted, "555-0100") || strings.Contains(redacted, "123 Main St") {
		t.Fatalf("get_resume leaked PII without profile:read: %s", redacted)
	}
	unredacted := call([]string{scopeRead, "profile:read"}, "get_resume", `{"resumeId":"`+rid+`"}`)
	if !strings.Contains(unredacted, "ada@example.test") || !strings.Contains(unredacted, "555-0100") || !strings.Contains(unredacted, "123 Main St") {
		t.Fatalf("get_resume should include contact PII when profile:read is granted: %s", unredacted)
	}
}
