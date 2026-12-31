package mailinbound

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	sharedmail "github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/internal/applymail"
)

// Resend's payload shape for the RFC threading headers is not contractual, so
// every shape we have seen is pinned here — a miss silently downgrades
// correlation to the counterpart heuristic, which attaches to the wrong thread.
func TestReferencedMessageIDs(t *testing.T) {
	cases := map[string]string{
		"flat in_reply_to":  `{"in_reply_to":"<abc-123@resend.dev>"}`,
		"references string": `{"references":"<root@x.io> <abc-123@resend.dev>"}`,
		"references array":  `{"references":["<root@x.io>","<abc-123@resend.dev>"]}`,
		"headers object":    `{"headers":{"In-Reply-To":"<abc-123@resend.dev>"}}`,
		"headers list":      `{"headers":[{"name":"In-Reply-To","value":"<abc-123@resend.dev>"}]}`,
		"no brackets":       `{"in_reply_to":"abc-123@resend.dev"}`,
	}
	for name, raw := range cases {
		got := referencedMessageIDs(json.RawMessage(raw))
		found := false
		for _, g := range got {
			if g == "abc-123" {
				found = true
			}
		}
		if !found {
			t.Errorf("%s: local-part 'abc-123' not extracted, got %v", name, got)
		}
	}
	if got := referencedMessageIDs(json.RawMessage(`{"subject":"hi"}`)); len(got) != 0 {
		t.Errorf("no headers should yield none, got %v", got)
	}
	if got := referencedMessageIDs(json.RawMessage(`not json`)); len(got) != 0 {
		t.Errorf("junk should yield none, got %v", got)
	}
}

func TestFirstLocalPartForDomain(t *testing.T) {
	addrs := []string{
		"attacker@apply.linearbits.com.evil.example",
		"Linear Jobs <u_abc123@apply.linearbits.com>",
	}
	if got := firstLocalPartForDomain(addrs, "apply.linearbits.com"); got != "u_abc123" {
		t.Fatalf("firstLocalPartForDomain() = %q, want u_abc123", got)
	}
	if got := firstLocalPartForDomain([]string{"u_abc@elsewhere.example"}, "apply.linearbits.com"); got != "" {
		t.Fatalf("wrong domain routed to %q", got)
	}
}

func TestDeterministicInterviewClassification(t *testing.T) {
	got := deterministicClassification(
		"Choose your interview time",
		"Read https://employer.example.com/privacy then select a time at https://scheduler.example.com/ada.",
	)
	if got.Label != "interview" || got.Confidence < 60 {
		t.Fatalf("classification = %+v", got)
	}
	if got.ActionURL != "https://scheduler.example.com/ada" {
		t.Fatalf("action URL = %q", got.ActionURL)
	}
	if insecure := deterministicClassification("Interview", "Choose a time at http://scheduler.example.com/ada"); insecure.ActionURL != "" {
		t.Fatalf("insecure action URL = %q", insecure.ActionURL)
	}
	if arbitrary := deterministicClassification("Interview", "Read https://employer.example.com/privacy"); arbitrary.ActionURL != "" {
		t.Fatalf("arbitrary action URL = %q", arbitrary.ActionURL)
	}
	if misleadingHost := deterministicClassification("Interview", "Read https://facebook.example.com/privacy"); misleadingHost.ActionURL != "" {
		t.Fatalf("non-scheduling host action URL = %q", misleadingHost.ActionURL)
	}
}

func TestSafeActionURLRequiresHTTPS(t *testing.T) {
	if got := safeActionURL("http://calendar.example.com/book"); got != "" {
		t.Fatalf("HTTP URL = %q", got)
	}
	if got := safeActionURL("https://calendar.example.com/book#slot"); got != "https://calendar.example.com/book" {
		t.Fatalf("HTTPS URL = %q", got)
	}
}

func TestClassificationTimesRequiresFutureRFC3339(t *testing.T) {
	now := time.Date(2026, 7, 21, 12, 0, 0, 0, time.UTC)
	start, end := classificationTimes(emailClassification{
		Label: "interview", Confidence: 90,
		StartsAt: "2026-07-22T14:00:00-05:00",
	}, now)
	if start == nil || end == nil {
		t.Fatal("expected a concrete interview slot")
	}
	if end.Sub(*start) != 30*time.Minute {
		t.Fatalf("default duration = %s", end.Sub(*start))
	}
	if badStart, _ := classificationTimes(emailClassification{
		Label: "interview", Confidence: 90, StartsAt: "tomorrow at two",
	}, now); badStart != nil {
		t.Fatal("ambiguous date must not create a slot")
	}
}

func TestFetchReceivedEmailFailureReturnsFiveHundredWithoutCommit(t *testing.T) {
	key := []byte("inbound-webhook-test-key")
	secret := "whsec_" + base64.StdEncoding.EncodeToString(key)
	mailSvc := sharedmail.NewService(nil, sharedmail.Config{
		ResendAPIKey:        "re_test",
		ResendWebhookSecret: secret,
		ApplyMailDomain:     "apply.linearbits.com",
	})
	h := NewHandler(mailSvc, nil, nil, nil)
	processedCalls := 0
	commitCalls := 0
	fetchCalls := 0
	h.eventProcessed = func(context.Context, string) (bool, error) {
		processedCalls++
		return false, nil
	}
	h.recordWebhookEvent = func(context.Context, string, string) (bool, error) {
		commitCalls++
		return true, nil
	}
	h.fetchReceived = func(context.Context, string) (*sharedmail.ReceivedEmail, error) {
		fetchCalls++
		return nil, errors.New("resend temporarily unavailable")
	}

	payload := []byte(`{"type":"email.received","data":{"email_id":"received-1","from":"recruiter@example.com","to":["candidate@apply.linearbits.com"]}}`)
	req := httptest.NewRequest(http.MethodPost, "/api/mail/inbound/webhook", bytes.NewReader(payload))
	timestamp := strconv.FormatInt(time.Now().Unix(), 10)
	messageID := "webhook-1"
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte(messageID + "." + timestamp + "." + string(payload)))
	req.Header.Set("svix-id", messageID)
	req.Header.Set("svix-timestamp", timestamp)
	req.Header.Set("svix-signature", "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
	recorder := httptest.NewRecorder()

	h.handleWebhook(recorder, req)

	if recorder.Code < 500 || recorder.Code >= 600 {
		t.Fatalf("status = %d, want retriable 5xx", recorder.Code)
	}
	if processedCalls != 1 || fetchCalls != 1 {
		t.Fatalf("processed calls = %d, fetch calls = %d", processedCalls, fetchCalls)
	}
	if commitCalls != 0 {
		t.Fatalf("webhook commits = %d, want 0", commitCalls)
	}
}

func TestWebhookNonReceivedDoesNotPoisonReceivedIdempotency(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	secret := "whsec_" + base64.StdEncoding.EncodeToString(key)
	mailSvc := sharedmail.NewService(nil, sharedmail.Config{
		ResendAPIKey:        "re_test",
		ResendWebhookSecret: secret,
		ApplyMailDomain:     "apply.linearbits.com",
	})
	seen := map[string]bool{}
	h := NewHandler(mailSvc, nil, nil, nil)
	h.eventProcessed = func(_ context.Context, id string) (bool, error) {
		return seen[id], nil
	}
	h.recordWebhookEvent = func(_ context.Context, id, _ string) (bool, error) {
		seen[id] = true
		return true, nil
	}
	fetched := 0
	h.fetchReceived = func(context.Context, string) (*sharedmail.ReceivedEmail, error) {
		fetched++
		return nil, errors.New("upstream")
	}

	signRequest := func(id string, payload []byte) *http.Request {
		req := httptest.NewRequest(http.MethodPost, "/api/mail/inbound/webhook", bytes.NewReader(payload))
		ts := strconv.FormatInt(time.Now().Unix(), 10)
		mac := hmac.New(sha256.New, key)
		_, _ = mac.Write([]byte(id + "." + ts + "." + string(payload)))
		req.Header.Set("svix-id", id)
		req.Header.Set("svix-timestamp", ts)
		req.Header.Set("svix-signature", "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
		return req
	}

	bounced := []byte(`{"type":"email.bounced","data":{"email_id":"email-xyz"}}`)
	rec1 := httptest.NewRecorder()
	h.handleWebhook(rec1, signRequest("svix-1", bounced))
	if rec1.Code != http.StatusOK {
		t.Fatalf("bounced status = %d", rec1.Code)
	}

	received := []byte(`{"type":"email.received","data":{"email_id":"email-xyz","from":"a@b.com","to":["u@apply.linearbits.com"]}}`)
	rec2 := httptest.NewRecorder()
	h.handleWebhook(rec2, signRequest("svix-2", received))
	if fetched != 1 {
		t.Fatalf("expected email.received to not be poisoned by email.bounced, fetched=%d", fetched)
	}
}

func TestStripTagsSkipsScriptStyleAndSeparatesBlocks(t *testing.T) {
	raw := `<style>.a{color:red}</style><script>alert(1)</script><p>Application</p><p>Received &mdash; thank you</p>`
	got := stripTags(raw)
	if strings.Contains(got, "color:red") || strings.Contains(got, "alert(1)") {
		t.Fatalf("script/style leaked into stripped text: %q", got)
	}
	if !strings.Contains(got, "Application Received") || !strings.Contains(got, "—") {
		t.Fatalf("unexpected stripped text: %q", got)
	}
}

func TestInboundBodyTextFallsBackFromABlankTextPart(t *testing.T) {
	got := inboundBodyText(&sharedmail.ReceivedEmail{Text: " \r\n\n", HTML: "<p>Can you talk Tuesday?</p>"})
	if strings.TrimSpace(got) != "Can you talk Tuesday?" {
		t.Fatalf("a blank text part hid the message: %q", got)
	}
	if got := inboundBodyText(&sharedmail.ReceivedEmail{Text: "Plain", HTML: "<p>Rich</p>"}); got != "Plain" {
		t.Fatalf("text part not used: %q", got)
	}
}

func TestHTMLOnlyForwardKeepsOriginalHeaders(t *testing.T) {
	raw := `<div>---------- Forwarded message ---------</div><div><b>From:</b> Jane &lt;jane@example.test&gt;</div><div><b>Subject:</b> Engineer at Example</div><div><b>Date:</b> 2026-11-17</div><p>Please reply.</p>`
	body := stripTags(mailTextBlockBreakRe.ReplaceAllString(raw, "\n"))
	candidate, ok := applymail.ParseForwardedApplication("Fwd: Reply", body)
	if !ok || candidate.Sender != "jane@example.test" || candidate.Title != "Engineer" {
		t.Fatalf("candidate %+v ok=%v text=%q", candidate, ok, body)
	}
}

func TestTooLargeStubIsStorableInPostgres(t *testing.T) {
	raw := json.RawMessage(`{"email_id":"big\u0000-1","from":"hr\u0000@x.test","to":["a\u0000@apply.linearbits.com"],"subject":"Offer \ud83d letter"}`)
	var data struct {
		EmailID string   `json:"email_id"`
		From    string   `json:"from"`
		To      []string `json:"to"`
		Subject string   `json:"subject"`
	}
	if err := json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	stub := tooLargeReceivedStub(data.EmailID, data.From, data.Subject, data.To, raw)
	for _, field := range append([]string{stub.ID, stub.From, stub.Subject}, stub.To...) {
		if strings.ContainsRune(field, 0) {
			t.Fatalf("stub field %q keeps a NUL", field)
		}
	}
	if s := string(stub.RawJSON); strings.Contains(s, `\u0000`) || strings.Contains(s, `\ud83d`) || !json.Valid(stub.RawJSON) {
		t.Fatalf("stub raw payload is not jsonb-safe: %s", s)
	}
	if stub.ID != "big-1" || stub.From != "hr@x.test" {
		t.Fatalf("stub = %+v", stub)
	}
}

// firstLocalPartForDomain is the first apply alias among addrs, or "".
func firstLocalPartForDomain(addrs []string, domain string) string {
	if locals := localPartsForDomain(addrs, domain); len(locals) > 0 {
		return locals[0]
	}
	return ""
}

type deliveryTelemetryCall struct {
	providerID string
	status     string
	reason     string
	recipients []string
}

type telemetryWebhookStore struct {
	InboundStore
	seen      map[string]bool
	calls     []deliveryTelemetryCall
	recordErr error
}

func (s *telemetryWebhookStore) ResendWebhookEventProcessed(_ context.Context, eventID string) (bool, error) {
	return s.seen[eventID], nil
}

func (s *telemetryWebhookStore) TryRecordResendWebhookEvent(_ context.Context, eventID, _ string) (bool, error) {
	if s.seen[eventID] {
		return false, nil
	}
	s.seen[eventID] = true
	return true, nil
}

func (s *telemetryWebhookStore) RecordOutboundEmailDeliveryStatus(_ context.Context, providerEmailID, status, reason string, recipients []string) error {
	if s.recordErr != nil {
		return s.recordErr
	}
	s.calls = append(s.calls, deliveryTelemetryCall{
		providerID: providerEmailID,
		status:     status,
		reason:     reason,
		recipients: append([]string(nil), recipients...),
	})
	return nil
}

func TestWebhookRecordsOutboundDeliveryTelemetry(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	secret := "whsec_" + base64.StdEncoding.EncodeToString(key)
	mailSvc := sharedmail.NewService(nil, sharedmail.Config{
		ResendAPIKey:        "re_test",
		ResendWebhookSecret: secret,
		ApplyMailDomain:     "apply.linearbits.com",
	})
	store := &telemetryWebhookStore{seen: map[string]bool{}}
	h := NewHandler(mailSvc, store, nil, nil)

	send := func(msgID string, payload string) int {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/mail/inbound/webhook", strings.NewReader(payload))
		ts := strconv.FormatInt(time.Now().Unix(), 10)
		mac := hmac.New(sha256.New, key)
		_, _ = mac.Write([]byte(msgID + "." + ts + "." + payload))
		req.Header.Set("svix-id", msgID)
		req.Header.Set("svix-timestamp", ts)
		req.Header.Set("svix-signature", "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
		rec := httptest.NewRecorder()
		h.handleWebhook(rec, req)
		return rec.Code
	}

	if code := send("svix-1", `{"type":"email.bounced","data":{"email_id":"re_out_1","to":["recruiter@bounced.test"],"bounce":{"message":"550 user unknown"}}}`); code != http.StatusOK {
		t.Fatalf("bounce status = %d, want 200", code)
	}
	if code := send("svix-2", `{"type":"email.complained","data":{"email_id":"re_out_1","to":["recruiter@bounced.test"]}}`); code != http.StatusOK {
		t.Fatalf("complaint status = %d, want 200", code)
	}
	if code := send("svix-3", `{"type":"email.delivery_delayed","data":{"email_id":"re_out_2","to":["hr@slow.test"],"reason":"greylisted"}}`); code != http.StatusOK {
		t.Fatalf("delay status = %d, want 200", code)
	}
	// Duplicate bounce is ignored idempotently while same email_id still records distinct complained event.
	if code := send("svix-1-dup", `{"type":"email.bounced","data":{"email_id":"re_out_1","to":["recruiter@bounced.test"]}}`); code != http.StatusOK {
		t.Fatalf("dup bounce status = %d, want 200", code)
	}

	if len(store.calls) != 3 {
		t.Fatalf("recorded calls = %d, want 3: %+v", len(store.calls), store.calls)
	}

	// A status that could not be stored must be redelivered.
	const lost = `{"type":"email.bounced","data":{"email_id":"re_out_3","to":["hr@down.test"]}}`
	store.recordErr = errors.New("database unavailable")
	if code := send("svix-4", lost); code != http.StatusInternalServerError || store.seen["svix-4"] {
		t.Fatalf("failed record status = %d, marked done = %v; want 500 and not done", code, store.seen["svix-4"])
	}
	store.recordErr = nil
	if code := send("svix-4", lost); code != http.StatusOK || len(store.calls) != 4 || store.calls[3].providerID != "re_out_3" {
		t.Fatalf("redelivery status = %d, calls = %+v", code, store.calls)
	}
	if store.calls[0].status != "bounced" || store.calls[0].reason != "550 user unknown" || store.calls[0].providerID != "re_out_1" {
		t.Fatalf("unexpected bounce call: %+v", store.calls[0])
	}
	if store.calls[1].status != "complained" || !strings.Contains(store.calls[1].reason, "suppressed") {
		t.Fatalf("unexpected complaint call: %+v", store.calls[1])
	}
	if store.calls[2].status != "delayed" || store.calls[2].reason != "greylisted" {
		t.Fatalf("unexpected delayed call: %+v", store.calls[2])
	}
}

type routeCaptureStore struct {
	InboundStore
	seen    map[string]bool
	lookups []string
}

func (s *routeCaptureStore) ResendWebhookEventProcessed(_ context.Context, id string) (bool, error) {
	return s.seen[id], nil
}
func (s *routeCaptureStore) TryRecordResendWebhookEvent(_ context.Context, id, _ string) (bool, error) {
	if s.seen[id] {
		return false, nil
	}
	s.seen[id] = true
	return true, nil
}
func (s *routeCaptureStore) LookupInboxProfile(_ context.Context, local string) (*applymail.InboxProfile, error) {
	s.lookups = append(s.lookups, local)
	return nil, nil
}
func (s *routeCaptureStore) HeldInboxProfile(context.Context, string) (*applymail.InboxProfile, error) {
	return nil, nil
}

func TestHandleWebhookRoutesExclusivelyOnReceivedForAndCapsFanOut(t *testing.T) {
	key := []byte("inbound-webhook-route-key")
	secret := "whsec_" + base64.StdEncoding.EncodeToString(key)
	mailSvc := sharedmail.NewService(nil, sharedmail.Config{
		ApplyMailDomain:     "careers.example.test",
		ResendWebhookSecret: secret,
	})
	store := &routeCaptureStore{seen: map[string]bool{}}
	h := NewHandler(mailSvc, store, nil, nil)
	h.fetchReceived = func(context.Context, string) (*sharedmail.ReceivedEmail, error) {
		return &sharedmail.ReceivedEmail{
			ID: "re_1",
			To: []string{"victim@careers.example.test"},
		}, nil
	}

	send := func(msgID, payload string) int {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/mail/inbound/webhook", strings.NewReader(payload))
		ts := strconv.FormatInt(time.Now().Unix(), 10)
		mac := hmac.New(sha256.New, key)
		_, _ = mac.Write([]byte(msgID + "." + ts + "." + payload))
		req.Header.Set("svix-id", msgID)
		req.Header.Set("svix-timestamp", ts)
		req.Header.Set("svix-signature", "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
		rec := httptest.NewRecorder()
		h.handleWebhook(rec, req)
		return rec.Code
	}

	// ReceivedFor present -> victim only in MIME To MUST NOT be looked up or delivered.
	if code := send("svix-rf-1", `{"type":"email.received","data":{"email_id":"re_1","received_for":["attacker@careers.example.test"],"to":["victim@careers.example.test"]}}`); code != http.StatusOK {
		t.Fatalf("status = %d, want 200", code)
	}
	if len(store.lookups) != 1 || store.lookups[0] != "attacker" {
		t.Fatalf("lookups = %v, want [attacker] only", store.lookups)
	}

	// Duplicate local-parts collapse before checking the fan-out cap.
	store.lookups = nil
	dups := make([]string, maxInboundWebhookRecipients+5)
	for i := range dups {
		dups[i] = "same@careers.example.test"
	}
	dupPayload, _ := json.Marshal(map[string]any{
		"type": "email.received",
		"data": map[string]any{"email_id": "re_dup", "received_for": dups},
	})
	if code := send("svix-rf-dup", string(dupPayload)); code != http.StatusOK {
		t.Fatalf("duplicate recipients status = %d, want 200", code)
	}
	if len(store.lookups) != 1 || store.lookups[0] != "same" {
		t.Fatalf("deduplicated lookups = %v, want [same]", store.lookups)
	}

	// Excessive distinct recipients in ReceivedFor are refused with 503 rather
	// than silently truncated and acknowledged with 200.
	store.lookups = nil
	many := make([]string, maxInboundWebhookRecipients+10)
	for i := range many {
		many[i] = "u" + strconv.Itoa(i) + "@careers.example.test"
	}
	payload, _ := json.Marshal(map[string]any{
		"type": "email.received",
		"data": map[string]any{"email_id": "re_2", "received_for": many},
	})
	if code := send("svix-rf-2", string(payload)); code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", code)
	}
	if len(store.lookups) != 0 {
		t.Fatalf("lookups = %d, want 0 when refusing excess fan-out", len(store.lookups))
	}
}

type stageRetryStore struct {
	InboundStore
	seen        map[string]bool
	labelCalls  int
	advanceErr  error
	advanceCall int
}

func (s *stageRetryStore) ResendWebhookEventProcessed(_ context.Context, id string) (bool, error) {
	return s.seen[id], nil
}
func (s *stageRetryStore) TryRecordResendWebhookEvent(_ context.Context, id, _ string) (bool, error) {
	if s.seen[id] {
		return false, nil
	}
	s.seen[id] = true
	return true, nil
}
func (s *stageRetryStore) LookupInboxProfile(_ context.Context, _ string) (*applymail.InboxProfile, error) {
	return &applymail.InboxProfile{ProfileID: "prof-1", ApplyInboxEnabled: true}, nil
}
func (s *stageRetryStore) HeldInboxProfile(context.Context, string) (*applymail.InboxProfile, error) {
	return nil, nil
}
func (s *stageRetryStore) GetEmailMessageByProviderID(context.Context, string, string) (*applymail.EmailMessage, error) {
	return nil, nil
}
func (s *stageRetryStore) OutboundThreadByMessageIDs(context.Context, string, []string) (*applymail.EmailThread, error) {
	return &applymail.EmailThread{ID: "thread-1", ApplicationID: "app-1"}, nil
}
func (s *stageRetryStore) QuotesOutboundMessage(context.Context, string, string, []string) (bool, error) {
	return true, nil
}
func (s *stageRetryStore) AppendEmailMessageToThread(context.Context, string, string, string, string, string, string, []string, string, string, json.RawMessage) (applymail.EmailMessage, error) {
	return applymail.EmailMessage{ID: 1, ReceivedAt: time.Now().UTC()}, nil
}
func (s *stageRetryStore) MarkEmailMessageSenderVerified(context.Context, int64, string) error {
	return nil
}
func (s *stageRetryStore) ReviveEmailThread(context.Context, string, string) error { return nil }
func (s *stageRetryStore) InboundMailFlood(context.Context, string) bool           { return false }
func (s *stageRetryStore) RecordRecruiterActivity(context.Context, string, string, string, time.Time) error {
	return nil
}
func (s *stageRetryStore) AdvanceApplicationStatusFromMail(context.Context, string, string, string, time.Time) error {
	s.advanceCall++
	return s.advanceErr
}
func (s *stageRetryStore) SetEmailMessageLabel(context.Context, int64, string, string) (bool, error) {
	s.labelCalls++
	return true, nil
}

func TestInboundMailStageTransitionFailureReturns500BeforeLabeling(t *testing.T) {
	key := []byte("inbound-webhook-retry-key")
	secret := "whsec_" + base64.StdEncoding.EncodeToString(key)
	mailSvc := sharedmail.NewService(nil, sharedmail.Config{
		ApplyMailDomain:     "careers.example.test",
		ResendWebhookSecret: secret,
	})
	store := &stageRetryStore{
		seen:       map[string]bool{},
		advanceErr: errors.New("transient db failure"),
	}
	h := NewHandler(mailSvc, store, nil, nil)
	var published []string
	h.SetApplicationChangeHook(func(_ context.Context, profileID, applicationID string) {
		published = append(published, profileID+":"+applicationID)
	})
	h.fetchReceived = func(context.Context, string) (*sharedmail.ReceivedEmail, error) {
		return &sharedmail.ReceivedEmail{
			ID:      "re_stage_1",
			From:    "recruiter@employer.example",
			To:      []string{"ada@careers.example.test"},
			Subject: "Re: Your application",
			Text:    "Please choose a time for your interview at https://scheduler.example.com/ada.",
			RawJSON: json.RawMessage(`{"in_reply_to":"<sent-1@careers.example.test>"}`),
		}, nil
	}

	payload := `{"type":"email.received","data":{"email_id":"re_stage_1","received_for":["ada@careers.example.test"]}}`
	req := httptest.NewRequest(http.MethodPost, "/api/mail/inbound/webhook", strings.NewReader(payload))
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	msgID := "svix-stage-1"
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte(msgID + "." + ts + "." + payload))
	req.Header.Set("svix-id", msgID)
	req.Header.Set("svix-timestamp", ts)
	req.Header.Set("svix-signature", "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
	rec := httptest.NewRecorder()
	h.handleWebhook(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if store.advanceCall != 1 {
		t.Fatalf("advance calls = %d, want 1", store.advanceCall)
	}
	if store.labelCalls != 0 {
		t.Fatalf("label calls = %d, want 0 (must not label before stage transition succeeds)", store.labelCalls)
	}
	if store.seen[msgID] {
		t.Fatal("webhook event must not be committed when stage transition fails")
	}
	if len(published) != 0 {
		t.Fatal("a failed transition must not publish a live change")
	}
}
