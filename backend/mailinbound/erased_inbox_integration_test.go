//go:build integration

package mailinbound

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs"
	"github.com/LinearBits/linear-job/privacy"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func openErasedInboxTestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	host := cfg.ConnConfig.Host
	if !strings.Contains(strings.ToLower(cfg.ConnConfig.Database), "test") || (host != "localhost" && !net.ParseIP(host).IsLoopback()) {
		t.Fatalf("refusing to use non-test database %q", cfg.ConnConfig.Database)
	}
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(context.Background(), pool); err != nil {
		t.Fatal(err)
	}
	return pool
}

// eraseLikeTheHost runs what account closure runs: the profiles scrub, then
// every Jobs erasure rule in order, in one transaction.
func eraseLikeTheHost(t *testing.T, pool *pgxpool.Pool, profileID string) {
	t.Helper()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `
update identity.users
set email = null, username = null, display_name = 'Deleted user', is_anonymous = true,
    email_verified_at = null, account_status = 'suspended', suspended_at = now(),
    suspension_reason = 'Self-service GDPR erasure', updated_at = now()
where id = $1`, profileID); err != nil {
		t.Fatal(err)
	}
	for _, rule := range privacy.Plan().ErasureRules {
		if rule.Optional {
			var present bool
			if err := tx.QueryRow(ctx, `select to_regclass($1) is not null`, rule.Table).Scan(&present); err != nil {
				t.Fatal(err)
			}
			if !present {
				continue
			}
		}
		stmt := rule.SQL
		switch {
		case stmt != "":
		case rule.Action == jobcontract.ErasureDelete:
			stmt = fmt.Sprintf("delete from %s where %s = $1", rule.Table, rule.Column)
		case rule.Action == jobcontract.ErasureScrub:
			stmt = fmt.Sprintf("update %s set %s = null where %s = $1", rule.Table, rule.Column, rule.Column)
		default:
			continue
		}
		if _, err := tx.Exec(ctx, stmt, profileID); err != nil {
			t.Fatalf("%s.%s: %v", rule.Table, rule.Column, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

func postSignedInbound(t *testing.T, h *Handler, key []byte, emailID string, to []string) {
	t.Helper()
	payload, _ := json.Marshal(map[string]any{"type": "email.received", "data": map[string]any{"email_id": emailID, "to": to}})
	req := httptest.NewRequest(http.MethodPost, "/api/mail/inbound/webhook", bytes.NewReader(payload))
	timestamp := strconv.FormatInt(time.Now().Unix(), 10)
	svixID := uuid.NewString()
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte(svixID + "." + timestamp + "." + string(payload)))
	req.Header.Set("svix-id", svixID)
	req.Header.Set("svix-timestamp", timestamp)
	req.Header.Set("svix-signature", "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
	rec := httptest.NewRecorder()
	h.handleWebhook(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("webhook status=%d body=%s", rec.Code, rec.Body.String())
	}
}

// An account that closed must stop receiving mail at every address it had:
// the preferred alias and earlier ones. A suspended account's mail is held:
// stored unlabeled, never announced or forwarded, so lifting the suspension
// loses nothing.
func TestMailToAnErasedOrSuspendedAccountsAliasIsNotDelivered(t *testing.T) {
	pool := openErasedInboxTestPool(t)
	ctx := context.Background()
	repo := jobs.NewRepository(database.NewDB(pool))
	repo.SetProfileLookup(dbProfileLookup{pool: pool})
	key := []byte("erased-inbox-test-signing-key")
	svc := sharedmail.NewService(nil, sharedmail.Config{
		ResendAPIKey: "re_test", ResendWebhookSecret: "whsec_" + base64.StdEncoding.EncodeToString(key),
		ApplyMailDomain: "apply.example.test",
	})

	for _, tc := range []struct {
		name  string
		leave func(t *testing.T, profileID string)
	}{
		{"erased", func(t *testing.T, profileID string) { eraseLikeTheHost(t, pool, profileID) }},
		{"suspended", func(t *testing.T, profileID string) {
			if _, err := pool.Exec(ctx, `update identity.users set account_status = 'suspended', suspended_at = now() where id = $1`, profileID); err != nil {
				t.Fatal(err)
			}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			owner := uuid.NewString()
			if _, err := pool.Exec(ctx, `insert into identity.users (id, display_name, email, is_anonymous) values ($1::uuid, 'Ada Lovelace', $2, false)`, owner, "ada-"+owner[:8]+"@personal.test"); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				_ = database.CleanProfileJobsData(context.Background(), pool, owner)
				_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, owner)
			})
			profile, err := repo.EnableApplyInbox(ctx, owner, "apply.example.test")
			if err != nil {
				t.Fatal(err)
			}
			oldLocal := "u_" + strings.ReplaceAll(uuid.NewString(), "-", "")
			oldAddress := oldLocal + "@apply.example.test"
			if _, err := pool.Exec(ctx, `insert into jobs.jobtrace_apply_inbox_aliases (local_part, profile_id, address) values ($1, $2, $3)`, oldLocal, owner, oldAddress); err != nil {
				t.Fatal(err)
			}
			if found, err := repo.LookupInboxProfile(ctx, profile.ApplyInboxLocalPart); err != nil || found == nil || found.ProfileID != owner {
				t.Fatalf("before leaving, the alias resolved to %+v, %v", found, err)
			}

			tc.leave(t, owner)

			h := NewHandler(svc, repo, nil, nil)
			subject := "After closure " + owner[:8]
			for _, to := range []string{profile.ApplyInboxAddress, oldAddress} {
				receivedID := uuid.NewString()
				h.fetchReceived = func(context.Context, string) (*sharedmail.ReceivedEmail, error) {
					return &sharedmail.ReceivedEmail{ID: receivedID, From: "recruiter@acme.test", To: []string{to}, Subject: subject, Text: "Are you still interested?",
						RawJSON: json.RawMessage(`{"authentication":{"dmarc":"pass"}}`)}, nil
				}
				postSignedInbound(t, h, key, receivedID, []string{to})
			}
			var stored, labeled, verified, forwards int
			if err := pool.QueryRow(ctx, `
select count(*), count(*) filter (where label <> ''), count(*) filter (where sender_verified),
  (select count(*) from jobs.jobtrace_email_forward_outbox o where o.profile_id = $1)
from jobs.jobtrace_email_messages where profile_id = $1 or subject = $2`, owner, subject).Scan(&stored, &labeled, &verified, &forwards); err != nil {
				t.Fatal(err)
			}
			wantStored := 0
			if tc.name == "suspended" {
				wantStored = 2
			}
			if stored != wantStored || labeled != 0 || verified != wantStored || forwards != 0 {
				t.Fatalf("after the account left: stored=%d (want %d) labeled=%d verified=%d forwards=%d", stored, wantStored, labeled, verified, forwards)
			}
			var notices int
			if err := pool.QueryRow(ctx, `select count(*) from jobs.jobtrace_notifications where profile_id = $1`, owner).Scan(&notices); err != nil {
				t.Fatal(err)
			}
			if notices != 0 {
				t.Fatalf("%d notifications after the account left", notices)
			}
			if tc.name != "erased" {
				return
			}
			var enabled bool
			var local, address, extra, salary string
			if err := pool.QueryRow(ctx, `select apply_inbox_enabled, coalesce(apply_inbox_local_part, ''), coalesce(apply_inbox_address, ''), extra::text, salary_expectation
from jobs.jobtrace_applicant_profile where profile_id = $1`, owner).Scan(&enabled, &local, &address, &extra, &salary); err != nil {
				t.Fatal(err)
			}
			if enabled || local != "" || address != "" || extra != "{}" || salary != "" {
				t.Fatalf("vault after erasure: enabled=%v local=%q address=%q extra=%s salary=%q", enabled, local, address, extra, salary)
			}
		})
	}
}
