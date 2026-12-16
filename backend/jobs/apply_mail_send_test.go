package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
)

type sendMailStore struct {
	Store
	profile ApplicantProfile
	thread  EmailThread
	msg     EmailMessage
}

func (s *sendMailStore) EnableApplyInbox(context.Context, string, string) (ApplicantProfile, error) {
	return s.profile, nil
}

func (s *sendMailStore) AppendEmailMessage(ctx context.Context, profileID string, appID, jobID *string, counterpart, subject, direction, providerID, from string, to []string, bodyText, bodyHTML string, raw json.RawMessage) (EmailThread, EmailMessage, error) {
	return s.thread, s.msg, nil
}

func TestHandleSendMailValidation(t *testing.T) {
	p := &profile.Profile{ID: "00000000-0000-0000-0000-000000000001", Email: "candidate@example.com", IsAdmin: true}
	auth := fakeAuth{p: p}
	store := &sendMailStore{
		profile: ApplicantProfile{
			ProfileID:         p.ID,
			ApplyInboxAddress: "u_abc123@careers.linearbits.com",
			ApplyInboxEnabled: true,
		},
	}
	handler := NewHandler(store, auth, nil, nil, nil, nil)

	// Missing to
	body, _ := json.Marshal(map[string]string{"subject": "Hello", "body": "World"})
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	handler.handleSendMail(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400 for missing to", rec.Code)
	}

	// Invalid email
	body, _ = json.Marshal(map[string]string{"to": "not-an-email", "subject": "Hello", "body": "World"})
	req = httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	handler.handleSendMail(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400 for invalid to", rec.Code)
	}

	// Missing subject
	body, _ = json.Marshal(map[string]string{"to": "recruiter@example.com", "body": "World"})
	req = httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	handler.handleSendMail(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400 for missing subject", rec.Code)
	}

	// Missing body
	body, _ = json.Marshal(map[string]string{"to": "recruiter@example.com", "subject": "Hi"})
	req = httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	handler.handleSendMail(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400 for missing body", rec.Code)
	}

	// Mail service unavailable
	body, _ = json.Marshal(map[string]string{"to": "recruiter@example.com", "subject": "Hi", "body": "There"})
	req = httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	handler.handleSendMail(rec, req)
	if rec.Code != http.StatusNotImplemented {
		t.Fatalf("status = %d, want 501 when mail is not configured", rec.Code)
	}
}

type testMailDeliverer struct {
	sentFrom []mail.SendParams
}

func (d *testMailDeliverer) Available() bool                              { return true }
func (d *testMailDeliverer) Send(_ context.Context, _, _, _ string) error { return nil }
func (d *testMailDeliverer) SendFrom(_ context.Context, from, to, subject, htmlBody, textBody, replyTo, idempotencyKey, listUnsubscribeURL string, attachments []mail.Attachment) (string, error) {
	d.sentFrom = append(d.sentFrom, mail.SendParams{
		From:    from,
		To:      to,
		Subject: subject,
		HTML:    htmlBody,
		Text:    textBody,
		ReplyTo: replyTo,
	})
	return "resend-msg-12345", nil
}

func TestHandleSendMailSuccess(t *testing.T) {
	p := &profile.Profile{ID: "00000000-0000-0000-0000-000000000001", Email: "candidate@example.com", IsAdmin: true}
	auth := fakeAuth{p: p}
	store := &sendMailStore{
		profile: ApplicantProfile{
			ProfileID:         p.ID,
			FullName:          "Jane Doe",
			ApplyInboxAddress: "u_abc123@careers.linearbits.com",
			ApplyInboxEnabled: true,
		},
		thread: EmailThread{ID: "00000000-0000-0000-0000-000000000010", Subject: "Introduction"},
		msg:    EmailMessage{ID: 101, Subject: "Introduction"},
	}
	deliverer := &testMailDeliverer{}
	cfg := mail.Config{
		From:                "LinearBits <noreply@linearbits.com>",
		ApplyMailDomain:     "careers.linearbits.com",
		ResendWebhookSecret: "test-secret",
	}
	mailSvc := mail.NewService(deliverer, cfg)
	handler := NewHandler(store, auth, nil, nil, nil, mailSvc)
	handler.applyInboxMXHealthy = func(context.Context, string) bool { return true }

	body, _ := json.Marshal(map[string]string{
		"to":      "recruiter@company.example",
		"subject": "Introduction",
		"body":    "Hello, I am interested in the role.",
	})
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	handler.handleSendMail(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200, body: %s", rec.Code, rec.Body.String())
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp["thread"] == nil || resp["message"] == nil {
		t.Fatalf("expected thread and message in response, got %v", resp)
	}
	// Mail to an employer reads as the candidate's own letter, not a
	// LinearBits service message.
	if len(deliverer.sentFrom) != 1 {
		t.Fatalf("sends = %d", len(deliverer.sentFrom))
	}
	sent := deliverer.sentFrom[0]
	if sent.From != `"Jane Doe" <u_abc123@careers.linearbits.com>` || sent.Text != "Hello, I am interested in the role." {
		t.Fatalf("sent = %+v", sent)
	}
	if strings.Contains(sent.HTML, "LinearBits") || !strings.Contains(sent.HTML, "Hello, I am interested in the role.") {
		t.Fatalf("html = %s", sent.HTML)
	}
}

// The sender refuses CR/LF in a header, so a pasted multi-line subject used to
// reach the provider, fail, and come back as a 502 "send failed".
func TestHandleSendMailFoldsSubjectToOneLine(t *testing.T) {
	p := &profile.Profile{ID: "00000000-0000-0000-0000-000000000001", Email: "candidate@example.com", IsAdmin: true}
	store := &sendMailStore{profile: ApplicantProfile{
		ProfileID: p.ID, ApplyInboxAddress: "u_abc123@careers.linearbits.com", ApplyInboxEnabled: true,
	}}
	deliverer := &testMailDeliverer{}
	mailSvc := mail.NewService(deliverer, mail.Config{From: "LinearBits <noreply@linearbits.com>", ApplyMailDomain: "careers.linearbits.com", ResendWebhookSecret: "test-secret"})
	handler := NewHandler(store, fakeAuth{p: p}, nil, nil, nil, mailSvc)
	handler.applyInboxMXHealthy = func(context.Context, string) bool { return true }

	body, _ := json.Marshal(map[string]string{
		"to": "recruiter@company.example", "subject": "Following up\r\non the role", "body": "Hello.",
	})
	rec := httptest.NewRecorder()
	handler.handleSendMail(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", bytes.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200, body: %s", rec.Code, rec.Body.String())
	}
	if len(deliverer.sentFrom) != 1 || deliverer.sentFrom[0].Subject != "Following up on the role" {
		t.Fatalf("sent = %+v", deliverer.sentFrom)
	}
}

// Compose asks for replies at the apply address, so like reply and forward it
// must refuse while inbound delivery is down rather than send and lose them.
func TestHandleSendMailRefusesWhileInboxIsDegraded(t *testing.T) {
	p := &profile.Profile{ID: "00000000-0000-0000-0000-000000000001", Email: "candidate@example.com", IsAdmin: true}
	store := &sendMailStore{profile: ApplicantProfile{
		ProfileID: p.ID, ApplyInboxAddress: "u_abc123@careers.linearbits.com", ApplyInboxEnabled: true,
	}}
	deliverer := &testMailDeliverer{}
	mailSvc := mail.NewService(deliverer, mail.Config{From: "LinearBits <noreply@linearbits.com>", ApplyMailDomain: "careers.linearbits.com", ResendWebhookSecret: "test-secret"})
	handler := NewHandler(store, fakeAuth{p: p}, nil, nil, nil, mailSvc)
	handler.applyInboxMXHealthy = func(context.Context, string) bool { return false }

	body, _ := json.Marshal(map[string]string{"to": "recruiter@company.example", "subject": "Hi", "body": "Hello."})
	rec := httptest.NewRecorder()
	handler.handleSendMail(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", bytes.NewReader(body)))
	if rec.Code != http.StatusServiceUnavailable || len(deliverer.sentFrom) != 0 {
		t.Fatalf("status = %d sends = %d, want 503 and no send", rec.Code, len(deliverer.sentFrom))
	}
}

func TestSenderName(t *testing.T) {
	cases := map[string]string{
		`Priya Shah <priya@acme.test>`:        "Priya Shah",
		`"Shah, Priya" <priya@acme.test>`:     "Shah, Priya",
		`priya@acme.test`:                     "",
		`"priya@acme.test" <priya@acme.test>`: "",
		`not an address`:                      "",
	}
	for from, want := range cases {
		if got := senderName(from); got != want {
			t.Errorf("senderName(%q) = %q, want %q", from, got, want)
		}
	}
	if got := rawPayloadFrom([]byte(`{"from":"A <a@x.test>"}`)); got != "A <a@x.test>" {
		t.Fatalf("rawPayloadFrom = %q", got)
	}
	// A forwarded copy says what it copies, so the thread view can tell it from a reply.
	if got := rawPayloadForwardOf([]byte(`{"providerId":"p","to":"me@x.test","forwardOf":41}`)); got != 41 {
		t.Fatalf("rawPayloadForwardOf = %d", got)
	}
	if got := rawPayloadForwardOf([]byte(`{"providerId":"p"}`)); got != 0 {
		t.Fatalf("rawPayloadForwardOf(no forward) = %d", got)
	}
	if got := rawPayloadForwardOf(nil); got != 0 {
		t.Fatalf("rawPayloadForwardOf(nil) = %d", got)
	}
}

type bounceSuppressedStore struct {
	*sendMailStore
	suppressedAddr string
}

func (s *bounceSuppressedStore) IsSuppressedBounceRecipient(_ context.Context, _ string, addr string) (bool, error) {
	return strings.EqualFold(strings.TrimSpace(addr), s.suppressedAddr), nil
}

func TestHandleSendMailRejectsSuppressedBounceRecipient(t *testing.T) {
	p := &profile.Profile{ID: "00000000-0000-0000-0000-000000000001", Email: "candidate@example.com", IsAdmin: true}
	store := &bounceSuppressedStore{
		sendMailStore: &sendMailStore{
			profile: ApplicantProfile{
				ProfileID:         p.ID,
				ApplyInboxAddress: "u_abc123@careers.linearbits.com",
				ApplyInboxEnabled: true,
			},
		},
		suppressedAddr: "bounced@company.example",
	}
	deliverer := &testMailDeliverer{}
	mailSvc := mail.NewService(deliverer, mail.Config{
		From:                "LinearBits <noreply@linearbits.com>",
		ApplyMailDomain:     "careers.linearbits.com",
		ResendWebhookSecret: "test-secret",
	})
	handler := NewHandler(store, fakeAuth{p: p}, nil, nil, nil, mailSvc)
	handler.applyInboxMXHealthy = func(context.Context, string) bool { return true }

	body, _ := json.Marshal(map[string]string{
		"to":      "bounced@company.example",
		"subject": "Follow up",
		"body":    "Checking in.",
	})
	rec := httptest.NewRecorder()
	handler.handleSendMail(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", bytes.NewReader(body)))
	if rec.Code != http.StatusConflict || len(deliverer.sentFrom) != 0 {
		t.Fatalf("status = %d sends = %d, want 409 Conflict and 0 sends", rec.Code, len(deliverer.sentFrom))
	}
}
