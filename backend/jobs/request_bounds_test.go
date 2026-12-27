package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
)

func TestDecodeJSONBodyDropsWhatPostgresRefuses(t *testing.T) {
	var body struct{ Notes string }
	rec := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"notes":"a\u0000b\ud800"}`))
	if !decodeJSONBody(rec, r, &body) {
		t.Fatalf("refused: %s", rec.Body)
	}
	if strings.ContainsRune(body.Notes, 0) || !strings.HasPrefix(body.Notes, "ab") {
		t.Fatalf("notes = %q", body.Notes)
	}
}

func TestFollowUpAfterKeepsALongReminder(t *testing.T) {
	now := time.Date(2026, 12, 26, 9, 0, 0, 0, time.UTC)
	if got := followUpAfter(now, 120, 0); got == nil || !got.Equal(now.AddDate(0, 0, 90)) {
		t.Fatalf("120 days = %v, want 90 days ahead", got)
	}
	if got := followUpAfter(now, 0, 0); got != nil {
		t.Fatalf("no reminder asked for, got %v", got)
	}
}

func TestPrepListsAreBounded(t *testing.T) {
	items := make([]PrepChecklistItem, 40)
	ids := make([]string, 40)
	for i := range items {
		id := strings.Repeat("x", i+1)
		items[i] = PrepChecklistItem{ID: id, Label: "Item " + id}
		ids[i] = id
	}
	if got := len(sanitizeChecklist(items)); got != maxPrepChecklistItems {
		t.Errorf("checklist = %d items", got)
	}
	if got := len(sanitizeProblemIDs(ids)); got != maxPrepProblemIDs {
		t.Errorf("problems = %d ids", got)
	}
}

func TestValidateOfferText(t *testing.T) {
	ok, blank, long := "Acme", "  ", strings.Repeat("é", maxShortFieldLen+1)
	for name, tc := range map[string]struct {
		company, role *string
		valid         bool
	}{
		"create":       {&ok, &ok, true},
		"patch omits":  {nil, nil, true},
		"patch blanks": {&blank, nil, false},
		"too long":     {&ok, &long, false},
	} {
		if msg := validateOfferText(tc.company, tc.role, nil, nil); (msg == "") != tc.valid {
			t.Errorf("%s: message = %q", name, msg)
		}
	}
}

func TestContactFieldsAreRefusedNotFailed(t *testing.T) {
	for name, body := range map[string]string{
		"company id": `{"fullName":"Ada","companyId":"acme"}`,
		"notes":      `{"fullName":"Ada","notes":"` + strings.Repeat("n", maxCoverLetterLen+1) + `"}`,
	} {
		store := &fakeContactStore{}
		h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}
		rec := httptest.NewRecorder()
		h.handleCreateContact(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/contacts", strings.NewReader(body)))
		if rec.Code != http.StatusBadRequest || store.created != 0 {
			t.Errorf("%s: status = %d, created = %d", name, rec.Code, store.created)
		}
	}
}

// closingTabStore records whether the sent mail was stored with a live context.
type closingTabStore struct {
	*sendMailStore
	visible bool
	stored  bool
	ctxErr  error
}

func (s *closingTabStore) JobVisibleTo(context.Context, string, string) (bool, error) {
	return s.visible, nil
}

func (s *closingTabStore) AppendEmailMessage(ctx context.Context, _ string, _, _ *string, _, _, _, _, _ string, _ []string, _, _ string, _ json.RawMessage) (EmailThread, EmailMessage, error) {
	s.stored, s.ctxErr = true, ctx.Err()
	return s.thread, s.msg, nil
}

type cancelOnSend struct {
	testMailDeliverer
	cancel context.CancelFunc
}

func (d *cancelOnSend) SendFrom(ctx context.Context, from, to, subject, htmlBody, textBody, replyTo, key, unsubscribe string, attachments []mail.Attachment) (string, error) {
	defer d.cancel()
	return d.testMailDeliverer.SendFrom(ctx, from, to, subject, htmlBody, textBody, replyTo, key, unsubscribe, attachments)
}

func TestSentMailIsKeptWhenTheTabClosesAndItsJobIsChecked(t *testing.T) {
	const jobID = "00000000-0000-0000-0000-0000000000aa"
	for _, visible := range []bool{true, false} {
		p := &profile.Profile{ID: "00000000-0000-0000-0000-000000000001", Email: "candidate@example.com", IsAdmin: true}
		store := &closingTabStore{visible: visible, sendMailStore: &sendMailStore{profile: ApplicantProfile{
			ProfileID: p.ID, ApplyInboxAddress: "u_abc123@careers.linearbits.com", ApplyInboxEnabled: true,
		}}}
		ctx, cancel := context.WithCancel(context.Background())
		deliverer := &cancelOnSend{cancel: cancel}
		h := NewHandler(store, fakeAuth{p: p}, nil, nil, nil, mail.NewService(deliverer, mail.Config{
			From: "LinearBits <noreply@linearbits.com>", ApplyMailDomain: "careers.linearbits.com", ResendWebhookSecret: "test-secret",
		}))
		h.applyInboxMXHealthy = func(context.Context, string) bool { return true }
		body := `{"to":"recruiter@company.example","subject":"Hi","body":"Hello","jobId":"` + jobID + `"}`
		rec := httptest.NewRecorder()
		h.handleSendMail(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/mail/send", strings.NewReader(body)).WithContext(ctx))
		cancel()
		if visible && (rec.Code != http.StatusOK || !store.stored || store.ctxErr != nil) {
			t.Errorf("status = %d stored = %v ctx = %v", rec.Code, store.stored, store.ctxErr)
		}
		if !visible && (rec.Code != http.StatusNotFound || len(deliverer.sentFrom) != 0) {
			t.Errorf("another member's job: status = %d sends = %d", rec.Code, len(deliverer.sentFrom))
		}
	}
}

type brokenTelegramStore struct {
	*featureTestStore
	telegramStore
}

func (brokenTelegramStore) ProfileForTelegramChat(context.Context, int64) (string, bool, error) {
	return "", false, errors.New("connection reset")
}

func (brokenTelegramStore) UnlinkTelegramChat(context.Context, int64) error {
	return errors.New("connection reset")
}

func TestTelegramSaysWhenItCouldNotLookUpTheChat(t *testing.T) {
	store := brokenTelegramStore{featureTestStore: &featureTestStore{}}
	h := NewHandler(store, nil, nil, nil, nil, nil)
	var replies []string
	bot := telegramReplies(&replies)
	h.telegramMessage(context.Background(), bot, store, 1, "private", "/stop")
	h.telegramMessage(context.Background(), bot, store, 1, "private", "/summary")
	if len(replies) != 2 || !strings.Contains(replies[0], "could not be unlinked") || !strings.Contains(replies[1], telegramRetryLater) {
		t.Fatalf("replies = %q", replies)
	}
}

func TestPlanTimezoneRefusesTheServersOwnZone(t *testing.T) {
	for query, want := range map[string]string{"Local": "UTC", "": "UTC", "Europe/Paris": "Europe/Paris"} {
		if got := planTimezone(httptest.NewRequest(http.MethodGet, "/?tz="+query, nil)); got != want {
			t.Errorf("tz %q = %q, want %q", query, got, want)
		}
	}
}

func telegramReplies(replies *[]string) *telegramBot {
	return &telegramBot{base: "https://telegram.test", token: "t", client: &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			raw, _ := io.ReadAll(r.Body)
			*replies = append(*replies, string(raw))
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"ok":true}`))}, nil
		}),
	}}
}
