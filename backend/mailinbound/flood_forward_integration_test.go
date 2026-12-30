package mailinbound

import (
	"context"
	"os"
	"strconv"
	"strings"
	"testing"

	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs"
)

// Past the hourly inbound cap a message is stored but neither classified nor
// announced. Its personal-email copy used to be released all the same (forward
// everything is the default), so a mail bomb at a public apply address was
// relayed from the platform's domain, message for message.
func TestFloodMailIsNotForwardedToThePersonalInbox(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(strings.ToLower(cfg.ConnConfig.Database), "test") {
		t.Fatalf("refusing to use non-test database %q", cfg.ConnConfig.Database)
	}
	ctx := context.Background()
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	owner := uuid.NewString()
	email := "flood-" + owner[:8] + "@personal.test"
	if _, err := pool.Exec(ctx, `insert into identity.users (id, display_name, email, email_verified_at, is_anonymous) values ($1::uuid, 'Grace Hopper', $2, now(), false)`, owner, email); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = database.CleanProfileJobsData(context.Background(), pool, owner)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id=$1::uuid`, owner)
	}()
	repo := jobs.NewRepository(database.NewDB(pool))
	repo.SetProfileLookup(dbProfileLookup{pool: pool})
	profile, err := repo.EnableApplyInbox(ctx, owner, "apply.example.test")
	if err != nil {
		t.Fatal(err)
	}
	h := NewHandler(sharedmail.NewService(nil, sharedmail.Config{ApplyMailDomain: "apply.example.test"}), repo, nil, nil)
	deliver := func(subject string) int64 {
		t.Helper()
		providerID := uuid.NewString()
		if code, msg, err := h.deliverInbound(ctx, &applymail.InboxProfile{ProfileID: profile.ProfileID, ApplyInboxEnabled: profile.ApplyInboxEnabled}, &sharedmail.ReceivedEmail{
			From: "sender@bulk.test", To: []string{profile.ApplyInboxAddress}, Subject: subject, Text: "Hello",
		}, providerID, "email.received"); err != nil || code != 0 {
			t.Fatalf("deliver %q: %d %s %v", subject, code, msg, err)
		}
		stored, err := repo.GetEmailMessageByProviderID(ctx, owner, providerID)
		if err != nil || stored == nil {
			t.Fatalf("stored %q: %+v %v", subject, stored, err)
		}
		return stored.ID
	}
	released := func(messageID int64) (exists, due bool) {
		t.Helper()
		err := pool.QueryRow(ctx, `select true, next_attempt_at <= now() from jobs.jobtrace_email_forward_outbox where message_id=$1`, messageID).Scan(&exists, &due)
		if database.IsNoRows(err) {
			return false, false
		}
		if err != nil {
			t.Fatal(err)
		}
		return exists, due
	}

	first := deliver("Before the flood")
	if exists, due := released(first); !exists || !due {
		t.Fatalf("a message under the cap was not forwarded: exists=%v due=%v", exists, due)
	}
	for i := 0; i < 60; i++ {
		deliver("Flood " + strconv.Itoa(i))
	}
	if exists, _ := released(deliver("Past the cap")); exists {
		t.Fatal("a message past the hourly cap was still queued for the personal inbox")
	}
}
