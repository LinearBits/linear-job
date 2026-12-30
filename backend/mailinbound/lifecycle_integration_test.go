package mailinbound

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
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

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs"
)

func TestInboundRepliesAdvanceApplicationThroughOffer(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	local := cfg.ConnConfig.Host == "127.0.0.1" || cfg.ConnConfig.Host == "localhost" || cfg.ConnConfig.Host == "::1"
	dbName := cfg.ConnConfig.Database
	testDB := strings.Contains(strings.ToLower(dbName), "test") || dbName == "linear_learn_audit_integration" || dbName == "linear_learn_audit"
	if !local || !testDB {
		t.Fatal("this test requires an approved disposable loopback audit database")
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
	owner, appID, outboundID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users (id, display_name) values ($1::uuid, 'Ada Lovelace')`, owner); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = database.CleanProfileJobsData(context.Background(), pool, owner)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id=$1::uuid`, owner)
	}()
	if _, err := pool.Exec(ctx, `insert into jobs.jobtrace_applications (id, profile_id, status, job_title, job_company) values ($1::uuid, $2::uuid, 'saved', 'Backend Engineer', 'Acme')`, appID, owner); err != nil {
		t.Fatal(err)
	}
	repo := jobs.NewRepository(database.NewDB(pool))
	repo.SetProfileLookup(dbProfileLookup{pool: pool})
	profile, err := repo.EnableApplyInbox(ctx, owner, "apply.example.test")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := repo.AppendEmailMessage(ctx, owner, &appID, nil, "recruiter@acme.test", "Your application", "outbound", outboundID, profile.ApplyInboxAddress, []string{"recruiter@acme.test"}, "Application", "", nil); err != nil {
		t.Fatal(err)
	}
	key := []byte("inbound-alias-test-signing-key")
	svc := sharedmail.NewService(nil, sharedmail.Config{ResendAPIKey: "re_test", ResendWebhookSecret: "whsec_" + base64.StdEncoding.EncodeToString(key), ApplyMailDomain: "apply.example.test"})
	h := NewHandler(svc, repo, nil, nil)
	oldLocal := "u_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	oldAddress := oldLocal + "@apply.example.test"
	if _, err := pool.Exec(ctx, `insert into jobs.jobtrace_apply_inbox_aliases(local_part,profile_id,address) values($1,$2,$3)`, oldLocal, owner, oldAddress); err != nil {
		t.Fatal(err)
	}
	receivedID := uuid.NewString()
	h.fetchReceived = func(context.Context, string) (*sharedmail.ReceivedEmail, error) {
		return &sharedmail.ReceivedEmail{ID: receivedID, From: "recruiter@acme.test", To: []string{oldAddress, profile.ApplyInboxAddress}, Subject: "Alias routing check", Text: "Hello Ada"}, nil
	}
	payload, _ := json.Marshal(map[string]any{"type": "email.received", "data": map[string]any{"email_id": receivedID, "to": []string{oldAddress, profile.ApplyInboxAddress}}})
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
		t.Fatalf("alias webhook status=%d body=%s", rec.Code, rec.Body.String())
	}
	var copies int
	if err := pool.QueryRow(ctx, `select count(*) from jobs.jobtrace_email_messages where profile_id=$1 and subject='Alias routing check'`, owner).Scan(&copies); err != nil || copies != 1 {
		t.Fatalf("alias copies=%d err=%v", copies, err)
	}

	raw, _ := json.Marshal(map[string]string{"in_reply_to": "<" + outboundID + "@resend.dev>"})
	// The first reply quotes nothing we sent, so its thread is matched by
	// sender and subject only and the stage stays put; the rest quote the
	// outbound message and move it.
	for i, tc := range []struct{ body, want string }{
		{"We received your application for Backend Engineer at Acme.", "saved"},
		{"Please choose a time for your interview.", "interviewing"},
		{"We are pleased to offer you the position.", "offer"},
		{"We received your application.", "offer"},
	} {
		messageRaw := raw
		if i == 0 {
			messageRaw = nil
		}
		code, message, err := h.deliverInbound(ctx, &applymail.InboxProfile{ProfileID: profile.ProfileID, ApplyInboxEnabled: profile.ApplyInboxEnabled}, &sharedmail.ReceivedEmail{
			From: "recruiter@acme.test", To: []string{profile.ApplyInboxAddress},
			Subject: "Your application", Text: tc.body, RawJSON: messageRaw,
		}, uuid.NewString(), "email.received")
		if err != nil || code != 0 {
			t.Fatalf("delivery failed: %d %s %v", code, message, err)
		}
		application, err := repo.GetApplication(ctx, appID, owner)
		if err != nil || application == nil || application.Status != tc.want {
			t.Fatalf("mail %q: application=%+v, error=%v, want %s", tc.body, application, err, tc.want)
		}
	}
}
