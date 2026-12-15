package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/mail"
)

// withdrawStore has one application with mail on record.
type withdrawStore struct {
	*commercialTestStore
	contacts   []withdrawalContact
	applyEmail string
	threads    map[string]*EmailThread
	stored     []string
	finished   []string
}

func (s *withdrawStore) WithdrawalContacts(context.Context, string, string) ([]withdrawalContact, error) {
	return s.contacts, nil
}
func (s *withdrawStore) GetJobApplyEmail(context.Context, string) (string, string, error) {
	return s.applyEmail, "", nil
}
func (s *withdrawStore) GetEmailThread(_ context.Context, id, _ string) (*EmailThread, error) {
	return s.threads[id], nil
}
func (s *withdrawStore) AppendEmailMessageToThread(_ context.Context, threadID, _, subject, direction, _, _ string, to []string, _, _ string, _ json.RawMessage) (EmailMessage, error) {
	s.stored = append(s.stored, threadID+"|"+subject+"|"+direction+"|"+strings.Join(to, ","))
	return EmailMessage{ID: 7, Subject: subject}, nil
}
func (s *withdrawStore) AppendEmailMessage(_ context.Context, _ string, _, _ *string, _, subject, direction, _, _ string, to []string, _, _ string, _ json.RawMessage) (EmailThread, EmailMessage, error) {
	s.stored = append(s.stored, "new|"+subject+"|"+direction+"|"+strings.Join(to, ","))
	return EmailThread{}, EmailMessage{ID: 8, Subject: subject}, nil
}
func (s *withdrawStore) FinishAIApplyRun(_ context.Context, _, id, status, reason, _ string, _ bool, _ []string, _ string) (*AIApplyRun, error) {
	s.finished = append(s.finished, id+" "+status+" "+reason)
	return &AIApplyRun{ID: id, Status: status}, nil
}

func newWithdrawStore(contacts ...withdrawalContact) *withdrawStore {
	return &withdrawStore{
		commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{appByID: &Application{ID: testAppID, JobID: "job-1", Status: "applied", JobTitle: "Staff Engineer", JobCompany: "Acme"}},
			applicantProfile: &ApplicantProfile{ProfileID: testProfileID, FullName: "Jane Doe", ApplyInboxAddress: "u_abc123@careers.linearbits.com", ApplyInboxEnabled: true},
		},
		contacts: contacts,
		threads:  map[string]*EmailThread{"thread-1": {ID: "thread-1", Subject: "Your application to Acme"}},
	}
}

func postWithdraw(t *testing.T, store Store, body string) (*httptest.ResponseRecorder, *testMailDeliverer) {
	t.Helper()
	return withdrawRequest(t, store, http.MethodPost, "", body)
}

func withdrawRequest(t *testing.T, store Store, method, query, body string) (*httptest.ResponseRecorder, *testMailDeliverer) {
	t.Helper()
	p := proProfile()
	deliverer := &testMailDeliverer{}
	svc := mail.NewService(deliverer, mail.Config{ApplyMailDomain: "careers.linearbits.com", ResendWebhookSecret: "test-secret"})
	h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, svc)
	h.applyInboxMXHealthy = func(context.Context, string) bool { return true }
	mux := http.NewServeMux()
	h.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(method, "/api/jobs/applications/"+testAppID+"/withdraw-email"+query, strings.NewReader(body)))
	return rec, deliverer
}

// The web shows who a withdrawal goes to before it is sent.
func TestWithdrawByEmailPreviewSendsNothing(t *testing.T) {
	for _, tc := range []struct{ name, method, query, body, wantBody string }{
		{"GET", http.MethodGet, "", "", "withdraw my application"},
		{"dry run", http.MethodPost, "?dryRun=1", `{"message":"I accepted another offer."}`, "I accepted another offer."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newWithdrawStore(withdrawalContact{ThreadID: "thread-1", Address: "jobs@acme.example", ReplyTo: json.RawMessage(`"recruiter@acme.example"`)})
			store.openRun = &AIApplyRun{ID: "open-run"}
			rec, sent := withdrawRequest(t, store, tc.method, tc.query, tc.body)
			var out map[string]string
			if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
				t.Fatalf("preview = %d (%s)", rec.Code, rec.Body.String())
			}
			if out["to"] != "recruiter@acme.example" || out["subject"] != "Re: Your application to Acme" || out["threadId"] != "thread-1" ||
				out["from"] != "u_abc123@careers.linearbits.com" || !strings.Contains(out["body"], tc.wantBody) || len(out) != 5 {
				t.Fatalf("preview = %v", out)
			}
			if len(sent.sentFrom) != 0 || len(store.stored) != 0 || len(store.finished) != 0 || len(store.insertedEvents) != 0 || store.appByID.Status == "withdrawn" {
				t.Fatalf("preview had effects: sends=%d stored=%v finished=%v events=%v", len(sent.sentFrom), store.stored, store.finished, store.insertedEvents)
			}
		})
	}
	store := newWithdrawStore()
	if rec, _ := withdrawRequest(t, store, http.MethodGet, "", ""); rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "no_employer_address") {
		t.Fatalf("preview with no one to write to = %d (%s)", rec.Code, rec.Body.String())
	}
}

func TestWithdrawByEmailRepliesToTheEmployerAndWithdraws(t *testing.T) {
	store := newWithdrawStore(
		withdrawalContact{ThreadID: "thread-1", Address: "no-reply@acme.example"},
		withdrawalContact{ThreadID: "thread-1", Address: "jobs@acme.example", ReplyTo: json.RawMessage(`"recruiter@acme.example"`)},
	)
	store.openRun = &AIApplyRun{ID: "open-run"}
	rec, sent := postWithdraw(t, store, ``)
	if rec.Code != http.StatusOK || len(sent.sentFrom) != 1 {
		t.Fatalf("withdraw = %d (%s) sends=%d", rec.Code, rec.Body.String(), len(sent.sentFrom))
	}
	msg := sent.sentFrom[0]
	if msg.To != "recruiter@acme.example" || msg.Subject != "Re: Your application to Acme" || msg.ReplyTo != "u_abc123@careers.linearbits.com" ||
		!strings.Contains(msg.Text, "withdraw my application") || !strings.Contains(msg.Text, "the Staff Engineer role at Acme") || !strings.HasSuffix(msg.Text, "Jane Doe") {
		t.Fatalf("sent = %+v", msg)
	}
	if len(store.stored) != 1 || store.stored[0] != "thread-1|Re: Your application to Acme|outbound|recruiter@acme.example" {
		t.Fatalf("stored = %v", store.stored)
	}
	if len(store.finished) != 1 || store.finished[0] != "open-run canceled application withdrawn" {
		t.Fatalf("open run = %v, want canceled", store.finished)
	}
	var out struct {
		Application Application `json:"application"`
		To          string      `json:"to"`
	}
	if json.Unmarshal(rec.Body.Bytes(), &out) != nil || out.Application.Status != "withdrawn" || out.To != "recruiter@acme.example" {
		t.Fatalf("response = %s", rec.Body.String())
	}
	if len(store.insertedEvents) != 1 || store.insertedEvents[0].ToStatus != "withdrawn" {
		t.Fatalf("timeline = %+v", store.insertedEvents)
	}
}

func TestWithdrawByEmailUsesTheCandidatesMessageAndTheApplyAddress(t *testing.T) {
	store := newWithdrawStore()
	store.applyEmail = "careers@acme.example"
	rec, sent := postWithdraw(t, store, `{"message":"I accepted another offer. Thank you."}`)
	if rec.Code != http.StatusOK || len(sent.sentFrom) != 1 {
		t.Fatalf("withdraw = %d (%s)", rec.Code, rec.Body.String())
	}
	if msg := sent.sentFrom[0]; msg.To != "careers@acme.example" || msg.Text != "I accepted another offer. Thank you." ||
		msg.Subject != "Withdrawing my application: Staff Engineer" {
		t.Fatalf("sent = %+v", msg)
	}
	if len(store.stored) != 1 || !strings.HasPrefix(store.stored[0], "new|") {
		t.Fatalf("stored = %v", store.stored)
	}
}

func TestWithdrawByEmailRefusals(t *testing.T) {
	cases := []struct {
		name     string
		store    func() *withdrawStore
		body     string
		want     int
		wantCode string
	}{
		{name: "no employer address", store: func() *withdrawStore {
			return newWithdrawStore(withdrawalContact{Address: "noreply@acme.example"}, withdrawalContact{Address: "u_abc123@careers.linearbits.com"})
		}, want: http.StatusConflict, wantCode: "no_employer_address"},
		{name: "already withdrawn", store: func() *withdrawStore {
			s := newWithdrawStore(withdrawalContact{Address: "jobs@acme.example"})
			s.appByID.Status = "withdrawn"
			return s
		}, want: http.StatusConflict, wantCode: "already_withdrawn"},
		{name: "a placeholder in the message", store: func() *withdrawStore {
			return newWithdrawStore(withdrawalContact{Address: "jobs@acme.example"})
		}, body: `{"message":"Dear {{name}}"}`, want: http.StatusBadRequest},
		{name: "only the candidate's own address", store: func() *withdrawStore {
			return newWithdrawStore(withdrawalContact{Address: "account@example.com"})
		}, want: http.StatusConflict, wantCode: "no_employer_address"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := tc.store()
			rec, sent := postWithdraw(t, store, tc.body)
			if rec.Code != tc.want || !strings.Contains(rec.Body.String(), tc.wantCode) || len(sent.sentFrom) != 0 || len(store.stored) != 0 {
				t.Fatalf("withdraw = %d (%s) sends=%d, want %d %s", rec.Code, rec.Body.String(), len(sent.sentFrom), tc.want, tc.wantCode)
			}
		})
	}
}
