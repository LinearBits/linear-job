package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

// Send/receive hardening: forward hold and settle, outbound metering, the
// non-moving provider-id upsert, per-counterpart compose threads, reply
// targets, forwarded copies and the inbound flood cap.
func TestMailSendReceiveHardening(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID, otherID := uuid.NewString(), uuid.NewString()
	for i, id := range []string{profileID, otherID} {
		if _, err := pool.Exec(ctx, `insert into identity.users (id, email, email_verified_at, is_anonymous) values ($1::uuid, $2, now(), false)`, id, fmt.Sprintf("owner%d-%s@example.com", i, id[:8])); err != nil {
			t.Fatal(err)
		}
	}
	defer func() {
		for _, id := range []string{profileID, otherID} {
			_ = jobdb.CleanProfileJobsData(context.Background(), pool, id)
			_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, id)
		}
	}()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})
	inbound := func(counterpart, subject, provider string, raw string) (EmailThread, EmailMessage) {
		t.Helper()
		th, msg, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, counterpart, subject, "inbound", provider,
			counterpart, []string{"me@careers.test"}, "Hello", "", json.RawMessage(raw))
		if err != nil {
			t.Fatal(err)
		}
		return th, msg
	}

	// Inbound storage queues the copy for the verified account email, held for labeling;
	// settling releases or drops it, and never changes the recipient.
	_, kept := inbound("hr@acme.test", "Interview", uuid.NewString(), `{}`)
	_, dropped := inbound("news@acme.test", "Newsletter", uuid.NewString(), `{}`)
	var held bool
	var to string
	if err := pool.QueryRow(ctx, `select next_attempt_at > now(), to_address from jobs.jobtrace_email_forward_outbox where message_id = $1`, kept.ID).Scan(&held, &to); err != nil {
		t.Fatal(err)
	}
	if !held || to != fmt.Sprintf("owner0-%s@example.com", profileID[:8]) {
		t.Fatalf("queued copy held=%v to=%q", held, to)
	}
	if err := repo.SettleEmailForward(ctx, kept.ID, profileID, true); err != nil {
		t.Fatal(err)
	}
	if err := repo.SettleEmailForward(ctx, dropped.ID, profileID, false); err != nil {
		t.Fatal(err)
	}
	if err := repo.SettleEmailForward(ctx, kept.ID, otherID, false); err != nil {
		t.Fatal(err)
	}
	var due bool
	if err := pool.QueryRow(ctx, `select next_attempt_at <= now() from jobs.jobtrace_email_forward_outbox where message_id = $1`, kept.ID).Scan(&due); err != nil || !due {
		t.Fatalf("released copy due=%v err=%v", due, err)
	}
	var left int
	if err := pool.QueryRow(ctx, `select count(*)::int from jobs.jobtrace_email_forward_outbox where message_id = $1`, dropped.ID).Scan(&left); err != nil || left != 0 {
		t.Fatalf("dropped copy rows=%d err=%v", left, err)
	}

	// Outbound mail is metered in the usage ledger.
	since := time.Now().Add(-24 * time.Hour)
	for i, want := range []bool{true, true, false} {
		_, ok, err := repo.TakeUsage(ctx, profileID, usageOutboundMail.kind, 2, since)
		if err != nil || ok != want {
			t.Fatalf("take %d = %v, %v", i, ok, err)
		}
	}

	// A retry with a stored provider id stays in its thread; no empty thread
	// is left behind, and another profile can never claim the id.
	provider := uuid.NewString()
	first, firstMsg := inbound("a@acme.test", "Hello", provider, `{}`)
	var before int
	_ = pool.QueryRow(ctx, `select count(*)::int from jobs.jobtrace_email_threads where profile_id = $1`, profileID).Scan(&before)
	again, againMsg := inbound("b@other.test", "Different", provider, `{}`)
	var after int
	_ = pool.QueryRow(ctx, `select count(*)::int from jobs.jobtrace_email_threads where profile_id = $1`, profileID).Scan(&after)
	if again.ID != first.ID || againMsg.ID != firstMsg.ID || after != before {
		t.Fatalf("retry moved: thread %s→%s msg %d→%d threads %d→%d", first.ID, again.ID, firstMsg.ID, againMsg.ID, before, after)
	}
	if _, _, err := repo.AppendEmailMessage(ctx, otherID, nil, nil, "x@y.test", "Hi", "inbound", provider, "x@y.test", nil, "", "", nil); err == nil {
		t.Fatal("another profile reused the provider id")
	}

	// New mail to someone else on the same application starts its own thread.
	var appID string
	if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'applied', 'Engineer', 'Acme') returning id::text`, profileID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	toHR, _, err := repo.AppendEmailMessage(ctx, profileID, &appID, nil, "hr@acme.test", "Following up", "outbound", uuid.NewString(), "me@careers.test", []string{"hr@acme.test"}, "Hi", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	toLead, _, err := repo.AppendEmailMessage(ctx, profileID, &appID, nil, "lead@acme.test", "Hello", "outbound", uuid.NewString(), "me@careers.test", []string{"lead@acme.test"}, "Hi", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	againHR, _, err := repo.AppendEmailMessage(ctx, profileID, &appID, nil, "HR@acme.test", "Again", "outbound", uuid.NewString(), "me@careers.test", []string{"hr@acme.test"}, "Hi", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if toLead.ID == toHR.ID || againHR.ID != toHR.ID {
		t.Fatalf("application threads hr=%s lead=%s hr-again=%s", toHR.ID, toLead.ID, againHR.ID)
	}

	// The reply target is the newest inbound Reply-To, then its sender.
	ats, _ := inbound("no-reply@ats.test", "Interview invitation", uuid.NewString(), `{"reply_to":["Recruiter <rec@acme.test>"]}`)
	targets, err := repo.EmailThreadReplyTarget(ctx, profileID, ats.ID)
	if err != nil || len(targets) != 2 || targets[0] != "Recruiter <rec@acme.test>" || targets[1] != "no-reply@ats.test" {
		t.Fatalf("reply targets = %q, %v", targets, err)
	}
	if other, _ := repo.EmailThreadReplyTarget(ctx, otherID, ats.ID); len(other) != 0 {
		t.Fatalf("another profile read reply targets %q", other)
	}

	// A forwarded copy does not bump the thread.
	var lastBefore, lastAfter time.Time
	_ = pool.QueryRow(ctx, `select last_message_at from jobs.jobtrace_email_threads where id = $1::uuid`, ats.ID).Scan(&lastBefore)
	if _, err := repo.AppendEmailMessageToThread(ctx, ats.ID, profileID, "Fwd: Interview invitation", "outbound", uuid.NewString(),
		"me@careers.test", []string{"owner@example.com"}, "fwd", "", json.RawMessage(`{"forwardOf":1}`)); err != nil {
		t.Fatal(err)
	}
	_ = pool.QueryRow(ctx, `select last_message_at from jobs.jobtrace_email_threads where id = $1::uuid`, ats.ID).Scan(&lastAfter)
	if !lastAfter.Equal(lastBefore) {
		t.Fatalf("forwarded copy bumped the thread: %v → %v", lastBefore, lastAfter)
	}

	// Past the hourly cap, new mail counts as a flood.
	if repo.InboundMailFlood(ctx, profileID) {
		t.Fatal("flood before the cap")
	}
	if _, err := pool.Exec(ctx, `
insert into jobs.jobtrace_email_messages (thread_id, profile_id, direction, from_address, to_addresses, subject, body_text)
select $1::uuid, $2::uuid, 'inbound', 'spam@x.test', '{}', 'spam', 'spam' from generate_series(1, $3::int)`, ats.ID, profileID, inboundHourlyCap); err != nil {
		t.Fatal(err)
	}
	if !repo.InboundMailFlood(ctx, profileID) {
		t.Fatal("no flood past the cap")
	}
}
