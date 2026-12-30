package mailinbound

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs"
)

func TestTooLargeMailWithHostileTextIsStoredOnce(t *testing.T) {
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
	if _, err := pool.Exec(ctx, `insert into identity.users (id, display_name) values ($1::uuid, 'Grace Hopper')`, owner); err != nil {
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
	key := []byte("too-large-inbound-test-signing-key")
	svc := sharedmail.NewService(nil, sharedmail.Config{ResendAPIKey: "re_test", ResendWebhookSecret: "whsec_" + base64.StdEncoding.EncodeToString(key), ApplyMailDomain: "apply.example.test"})
	h := NewHandler(svc, repo, nil, nil)
	h.fetchReceived = func(context.Context, string) (*sharedmail.ReceivedEmail, error) {
		return nil, sharedmail.ErrReceivedEmailTooLarge
	}
	emailID := uuid.NewString()
	payload := []byte(`{"type":"email.received","data":{"email_id":"` + emailID + `","from":"hr\u0000@acme.test",` +
		`"to":["` + profile.ApplyInboxAddress + `"],"subject":"Huge \ud83d attachment\u0000"}}`)
	for attempt := 0; attempt < 2; attempt++ {
		req := httptest.NewRequest(http.MethodPost, "/api/mail/inbound/webhook", bytes.NewReader(payload))
		timestamp := strconv.FormatInt(time.Now().Unix(), 10)
		eventID := uuid.NewString()
		mac := hmac.New(sha256.New, key)
		_, _ = mac.Write([]byte(eventID + "." + timestamp + "." + string(payload)))
		req.Header.Set("svix-id", eventID)
		req.Header.Set("svix-timestamp", timestamp)
		req.Header.Set("svix-signature", "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
		rec := httptest.NewRecorder()
		h.handleWebhook(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("attempt %d: status=%d body=%s", attempt, rec.Code, rec.Body.String())
		}
	}
	var stored int
	var from string
	if err := pool.QueryRow(ctx, `select count(*), max(from_address) from jobs.jobtrace_email_messages where profile_id=$1::uuid`, owner).Scan(&stored, &from); err != nil {
		t.Fatal(err)
	}
	if stored != 1 || from != "hr@acme.test" {
		t.Fatalf("stored=%d from=%q, want the one stub", stored, from)
	}
}
