package mailinbound

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	sharedmail "github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/internal/applymail"
)

type fakeForwardStore struct {
	item        *applymail.EmailForward
	claimed     bool
	delivered   bool
	rescheduled bool
	next        time.Time
}

func (f *fakeForwardStore) ClaimEmailForward(context.Context) (*applymail.EmailForward, error) {
	if f.claimed {
		return nil, nil
	}
	f.claimed = true
	return f.item, nil
}

func (f *fakeForwardStore) MarkEmailForwardDelivered(context.Context, applymail.EmailForward, string) (bool, error) {
	f.delivered = true
	return true, nil
}

func (f *fakeForwardStore) RescheduleEmailForward(_ context.Context, _ applymail.EmailForward, next time.Time, _ string) (bool, error) {
	f.rescheduled = true
	f.next = next
	return true, nil
}

type fakeForwardSender struct {
	params sharedmail.SendParams
	err    error
}

func (f *fakeForwardSender) SendFrom(_ context.Context, params sharedmail.SendParams) (*sharedmail.SendResult, error) {
	f.params = params
	if f.err != nil {
		return nil, f.err
	}
	return &sharedmail.SendResult{ProviderID: "resend-forward-1"}, nil
}

func testForward() *applymail.EmailForward {
	return &applymail.EmailForward{
		MessageID:   42,
		ProfileID:   "profile-1",
		ToAddress:   "User@Example.com",
		Attempts:    1,
		LeaseToken:  "lease-1",
		ThreadID:    "thread-1",
		FromAddress: "Recruiter <recruiter@example.org>",
		Subject:     "Interview request",
		BodyText:    "Can we talk Tuesday?",
	}
}

func TestRunEmailForwardPassDeliversPlainCopy(t *testing.T) {
	store := &fakeForwardStore{item: testForward()}
	sender := &fakeForwardSender{}
	now := time.Date(2026, 7, 21, 12, 0, 0, 0, time.UTC)

	runEmailForwardPass(t.Context(), store, sender, func() time.Time { return now })

	if !store.delivered || store.rescheduled {
		t.Fatalf("delivery state: delivered=%v rescheduled=%v", store.delivered, store.rescheduled)
	}
	if sender.params.To != "user@example.com" {
		t.Fatalf("recipient = %q", sender.params.To)
	}
	if sender.params.HTML != "" || !strings.Contains(sender.params.Text, "Can we talk Tuesday?") {
		t.Fatalf("forward must be plain text, got %#v", sender.params)
	}
	if sender.params.IdempotencyKey != "linear-job-inbound-forward-42" {
		t.Fatalf("idempotency key = %q", sender.params.IdempotencyKey)
	}
}

func TestRunEmailForwardPassReschedulesFailure(t *testing.T) {
	item := testForward()
	item.Attempts = 3
	store := &fakeForwardStore{item: item}
	sender := &fakeForwardSender{err: errors.New("provider unavailable")}
	now := time.Date(2026, 7, 21, 12, 0, 0, 0, time.UTC)

	runEmailForwardPass(t.Context(), store, sender, func() time.Time { return now })

	if store.delivered || !store.rescheduled {
		t.Fatalf("delivery state: delivered=%v rescheduled=%v", store.delivered, store.rescheduled)
	}
	if want := now.Add(4 * time.Minute); !store.next.Equal(want) {
		t.Fatalf("next attempt = %s, want %s", store.next, want)
	}
}

type linkedForwardSender struct{ fakeForwardSender }

func (linkedForwardSender) AppBaseURL() string { return "https://linearbits.com/" }

func TestForwardCopyLinksToTheThreadAndItsSettings(t *testing.T) {
	store := &fakeForwardStore{item: testForward()}
	sender := &linkedForwardSender{}
	runEmailForwardPass(t.Context(), store, sender, time.Now)
	text := sender.params.Text
	if !strings.Contains(text, "Read the saved thread: https://linearbits.com/jobs/pipeline/inbox?thread=thread-1") ||
		!strings.Contains(text, "Career-address settings: https://linearbits.com/jobs/apply/profile") ||
		strings.Contains(text, "Linear Job ") {
		t.Fatalf("forward body = %q", text)
	}
	if sender.params.Subject != "[LinearBits Jobs] Interview request" {
		t.Fatalf("subject = %q", sender.params.Subject)
	}
}

func TestDeliverEmailForwardRejectsDisplayNameMismatch(t *testing.T) {
	item := *testForward()
	item.ToAddress = "Alice <bob@example.com>"
	if _, err := deliverEmailForward(t.Context(), &fakeForwardSender{}, item); err == nil {
		t.Fatal("expected display-name address to be rejected")
	}
}

func TestRunEmailForwardPassDeadLettersAtMaxAttempts(t *testing.T) {
	item := testForward()
	item.Attempts = maxForwardAttempts
	store := &fakeForwardStore{item: item}
	sender := &fakeForwardSender{err: errors.New("smtp down")}
	now := time.Date(2026, 7, 21, 12, 0, 0, 0, time.UTC)

	runEmailForwardPass(t.Context(), store, sender, func() time.Time { return now })

	if !store.rescheduled || store.next.Year() != 9999 {
		t.Fatalf("expected dead-letter sentinel schedule at max attempts, got %+v", store)
	}
}

// A personal copy that comes back through the candidate's own mail rule must
// not be copied out again, or the two inboxes loop until the flood cap.
func TestOwnPersonalCopyRecognisesReturningCopies(t *testing.T) {
	sent := sanitizeForwardSubject("Interview request")
	for subject, want := range map[string]bool{
		sent:                       true,
		"Fwd: " + sent:             true,
		"FW: RE: " + sent:          true,
		"Interview request":        false,
		"Re: Interview request":    false,
		"LinearBits Jobs question": false,
	} {
		if got := ownPersonalCopy(subject); got != want {
			t.Errorf("ownPersonalCopy(%q) = %v, want %v", subject, got, want)
		}
	}
}
