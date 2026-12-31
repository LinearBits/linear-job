package notify

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
	"github.com/jackc/pgx/v5/pgconn"
)

type fakeDeliveryStore struct {
	item          *delivery
	claimed       bool
	delivered     bool
	rescheduled   bool
	deadLettered  bool
	suppressed    bool
	deferred      bool
	disposition   deliveryDisposition
	deferredUntil time.Time
	nextAttempt   time.Time
}

func (s *fakeDeliveryStore) Claim(context.Context, time.Time) (*delivery, error) {
	if s.claimed {
		return nil, nil
	}
	s.claimed = true
	return s.item, nil
}

func (s *fakeDeliveryStore) Reevaluate(
	context.Context,
	delivery,
	time.Time,
) (deliveryDisposition, time.Time, error) {
	return s.disposition, s.deferredUntil, nil
}

func (s *fakeDeliveryStore) Defer(
	_ context.Context,
	_ delivery,
	next time.Time,
) (bool, error) {
	s.deferred = true
	s.nextAttempt = next
	return true, nil
}

func (s *fakeDeliveryStore) Suppress(context.Context, delivery) (bool, error) {
	s.suppressed = true
	return true, nil
}

func (s *fakeDeliveryStore) MarkDelivered(context.Context, delivery, string) (bool, error) {
	s.delivered = true
	return true, nil
}

func (s *fakeDeliveryStore) Reschedule(
	_ context.Context,
	item delivery,
	next time.Time,
	_ string,
) (bool, bool, error) {
	s.rescheduled = true
	s.deadLettered = item.Attempts >= maxAttempts
	s.nextAttempt = next
	return true, s.deadLettered, nil
}

type fakeSender struct {
	params sharedmail.SendParams
	err    error
}

func (s *fakeSender) SendFrom(
	_ context.Context,
	params sharedmail.SendParams,
) (*sharedmail.SendResult, error) {
	s.params = params
	if s.err != nil {
		return nil, s.err
	}
	return &sharedmail.SendResult{ProviderID: "provider-1"}, nil
}

func testDelivery() *delivery {
	return &delivery{
		ID:         42,
		ToAddress:  "person@example.com",
		Subject:    "Interview scheduled",
		Body:       "Your interview is Tuesday.",
		Attempts:   1,
		LeaseToken: "lease-1",
		Workspace:  "candidate",
		Event:      "interview",
	}
}

func TestRunDeliveryPassSendsWithStableProviderIdempotencyKey(t *testing.T) {
	store := &fakeDeliveryStore{item: testDelivery()}
	sender := &fakeSender{}
	now := time.Date(2026, time.July, 28, 12, 0, 0, 0, time.UTC)

	runDeliveryPass(t.Context(), store, sender, func() time.Time { return now })

	if !store.delivered || store.rescheduled {
		t.Fatalf("delivery state: delivered=%v rescheduled=%v", store.delivered, store.rescheduled)
	}
	if sender.params.IdempotencyKey != "linear-job-notification-email-42" {
		t.Fatalf("idempotency key = %q", sender.params.IdempotencyKey)
	}
	if sender.params.To != "person@example.com" || sender.params.Text == "" {
		t.Fatalf("send params = %+v", sender.params)
	}
}

func TestRunDeliveryPassRetriesWithExponentialBackoff(t *testing.T) {
	item := testDelivery()
	item.Attempts = 3
	store := &fakeDeliveryStore{item: item}
	sender := &fakeSender{err: errors.New("provider unavailable")}
	now := time.Date(2026, time.July, 28, 12, 0, 0, 0, time.UTC)

	runDeliveryPass(t.Context(), store, sender, func() time.Time { return now })

	if store.delivered || !store.rescheduled || store.deadLettered {
		t.Fatalf(
			"delivery state: delivered=%v rescheduled=%v dead=%v",
			store.delivered, store.rescheduled, store.deadLettered,
		)
	}
	if want := now.Add(4 * time.Minute); !store.nextAttempt.Equal(want) {
		t.Fatalf("next attempt = %s, want %s", store.nextAttempt, want)
	}
}

func TestRunDeliveryPassDeadLettersExhaustedDelivery(t *testing.T) {
	item := testDelivery()
	item.Attempts = maxAttempts
	store := &fakeDeliveryStore{item: item}
	sender := &fakeSender{err: errors.New("permanent failure")}

	runDeliveryPass(t.Context(), store, sender, time.Now)

	if !store.rescheduled || !store.deadLettered {
		t.Fatalf("delivery was not dead-lettered: %+v", store)
	}
}

func TestRunDeliveryPassHonorsPreferenceSuppressionAtDeliveryTime(t *testing.T) {
	store := &fakeDeliveryStore{
		item:        testDelivery(),
		disposition: suppressDelivery,
	}
	sender := &fakeSender{}

	runDeliveryPass(t.Context(), store, sender, time.Now)

	if !store.suppressed || store.delivered || sender.params.To != "" {
		t.Fatalf("suppressed delivery state = %+v, send = %+v", store, sender.params)
	}
	if suppressedEmployerMessageStatus != "received" {
		t.Fatalf("suppressed in-app message status = %q", suppressedEmployerMessageStatus)
	}
}

func TestRunDeliveryPassDefersNewQuietHoursWithoutSending(t *testing.T) {
	next := time.Date(2026, time.July, 29, 12, 0, 0, 0, time.UTC)
	store := &fakeDeliveryStore{
		item:          testDelivery(),
		disposition:   deferDelivery,
		deferredUntil: next,
	}
	sender := &fakeSender{}

	runDeliveryPass(t.Context(), store, sender, time.Now)

	if !store.deferred || !store.nextAttempt.Equal(next) || sender.params.To != "" {
		t.Fatalf("deferred delivery state = %+v, send = %+v", store, sender.params)
	}
}

func TestNotificationEmailsLinkToTheirPageAndPreferences(t *testing.T) {
	cases := []struct{ workspace, event, path string }{
		{"candidate", "reply", "/jobs/pipeline/inbox"},
		{"candidate", "interview", "/jobs/pipeline/interviews"},
		{"candidate", "stage_change", "/jobs/pipeline"},
		{"candidate", "job_match", "/jobs/search"},
		{"employer", "new_application", "/jobs/employer"},
	}
	for _, tc := range cases {
		got := WithLinks("Hello", "https://linearbits.com", tc.workspace, tc.event)
		want := "Hello\n\n--\nOpen in LinearBits: https://linearbits.com" + tc.path +
			"\nEmail preferences: https://linearbits.com/profile#notifications"
		if got != want {
			t.Errorf("%s/%s body = %q, want %q", tc.workspace, tc.event, got, want)
		}
	}
	if got := WithLinks("Hello", "", "candidate", "reply"); got != "Hello" {
		t.Fatalf("without a base URL = %q", got)
	}
}

type queuedDeliveryStore struct {
	items        []delivery
	errOnID      int64
	reevalErr    error
	deliveredIDs []int64
	deferredIDs  []int64
	deadLettered []int64
}

func (s *queuedDeliveryStore) Claim(context.Context, time.Time) (*delivery, error) {
	if len(s.items) == 0 {
		return nil, nil
	}
	next := s.items[0]
	s.items = s.items[1:]
	return &next, nil
}

func (s *queuedDeliveryStore) Reevaluate(_ context.Context, item delivery, _ time.Time) (deliveryDisposition, time.Time, error) {
	if item.ID == s.errOnID {
		if s.reevalErr != nil {
			return suppressDelivery, time.Time{}, s.reevalErr
		}
		return suppressDelivery, time.Time{}, errors.New("corrupt tz")
	}
	return deliverNow, time.Time{}, nil
}

func (s *queuedDeliveryStore) Defer(_ context.Context, item delivery, _ time.Time) (bool, error) {
	s.deferredIDs = append(s.deferredIDs, item.ID)
	return true, nil
}

func (s *queuedDeliveryStore) Suppress(context.Context, delivery) (bool, error) {
	return true, nil
}

func (s *queuedDeliveryStore) MarkDelivered(_ context.Context, item delivery, _ string) (bool, error) {
	s.deliveredIDs = append(s.deliveredIDs, item.ID)
	return true, nil
}

func (s *queuedDeliveryStore) Reschedule(_ context.Context, item delivery, _ time.Time, _ string) (bool, bool, error) {
	dead := item.Attempts >= maxAttempts
	if dead {
		s.deadLettered = append(s.deadLettered, item.ID)
	}
	return true, dead, nil
}

func TestRunDeliveryPassContinuesAndDeadLettersOnReevaluateError(t *testing.T) {
	store := &queuedDeliveryStore{
		errOnID: 1,
		items: []delivery{
			{ID: 1, ToAddress: "a@example.com", Subject: "s1", Body: "b1", Attempts: maxAttempts, Workspace: "candidate", Event: "reply"},
			{ID: 2, ToAddress: "b@example.com", Subject: "s2", Body: "b2", Attempts: 1, Workspace: "candidate", Event: "reply"},
		},
	}
	sender := &fakeSender{}
	runDeliveryPass(t.Context(), store, sender, time.Now)
	if len(store.deadLettered) != 1 || store.deadLettered[0] != 1 {
		t.Fatalf("expected item 1 to dead-letter on Reevaluate error, got %v", store.deadLettered)
	}
	if len(store.deliveredIDs) != 1 || store.deliveredIDs[0] != 2 {
		t.Fatalf("expected item 2 to still be delivered after item 1 error, got %v", store.deliveredIDs)
	}
}

func TestRunDeliveryPassDefersOnTransientReevaluateError(t *testing.T) {
	store := &queuedDeliveryStore{
		errOnID:   1,
		reevalErr: wrapTransientCoreError(errors.New("core connection refused")),
		items: []delivery{
			{ID: 1, ToAddress: "a@example.com", Subject: "s1", Body: "b1", Attempts: maxAttempts, Workspace: "candidate", Event: "reply"},
		},
	}
	sender := &fakeSender{}
	runDeliveryPass(t.Context(), store, sender, time.Now)
	if len(store.deferredIDs) != 1 || store.deferredIDs[0] != 1 {
		t.Fatalf("expected transient error to defer item 1, deferred=%v dead=%v", store.deferredIDs, store.deadLettered)
	}
	if len(store.deadLettered) != 0 {
		t.Fatalf("transient Core outage dead-lettered item: %v", store.deadLettered)
	}
	if isTransientReevaluateError(wrapTransientCoreError(&httpport.StatusError{Status: http.StatusBadRequest, Message: "bad request"})) {
		t.Fatal("400 status error must not be treated as transient")
	}
	if !isTransientReevaluateError(wrapTransientCoreError(&httpport.StatusError{Status: http.StatusServiceUnavailable, Message: "unavailable"})) {
		t.Fatal("503 status error must be treated as transient")
	}
	if isTransientReevaluateError(wrapTransientDBError(&pgconn.PgError{Code: "22P02"})) {
		t.Fatal("invalid input syntax DB error must not be treated as transient")
	}
	if !isTransientReevaluateError(wrapTransientDBError(&pgconn.PgError{Code: "08006"})) {
		t.Fatal("connection failure DB error must be treated as transient")
	}
}

type stubProfileLookup struct {
	summary *jobcontract.ProfileSummary
}

func (s stubProfileLookup) ProfileSummaryByID(context.Context, string) (*jobcontract.ProfileSummary, error) {
	return s.summary, nil
}
func (s stubProfileLookup) ProfileSummariesByIDs(context.Context, []string) (map[string]jobcontract.ProfileSummary, error) {
	return nil, nil
}
func (s stubProfileLookup) ProfileSummaryByVerifiedEmail(context.Context, string) (*jobcontract.ProfileSummary, error) {
	return nil, nil
}
func (s stubProfileLookup) ListProfileSummariesWithEmail(context.Context, string, int) ([]jobcontract.ProfileSummary, error) {
	return nil, nil
}
func (s stubProfileLookup) ListProfileIDsMatchingNameOrEmail(context.Context, string, int) ([]string, error) {
	return nil, nil
}
func (s stubProfileLookup) ListProfileIDsMatchingEmail(context.Context, string, int) ([]string, error) {
	return nil, nil
}

func TestEnqueueSkipsUnverifiedEmail(t *testing.T) {
	zero := time.Time{}
	for name, verifiedAt := range map[string]*time.Time{"nil": nil, "zero": &zero} {
		queued, err := Enqueue(t.Context(), nil, stubProfileLookup{
			summary: &jobcontract.ProfileSummary{
				ID:              "p1",
				Email:           "member@example.com",
				EmailVerifiedAt: verifiedAt,
			},
		}, Params{
			ProfileID: "p1",
			Workspace: WorkspaceCandidate,
			Event:     "reply",
			DedupeKey: "reply:1",
			Subject:   "Reply",
			Body:      "Body",
		})
		if err != nil || queued {
			t.Fatalf("%s: Enqueue = (%v, %v), want (false, nil)", name, queued, err)
		}
	}
}
