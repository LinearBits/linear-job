package jobs

import (
	"context"
	"slices"
	"testing"
	"time"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

// Every extension call rewrote last_used_at, so parallel calls from one token
// queued on that row. A use inside five minutes is no longer written.
func TestAuthenticateExtensionTokenThrottlesLastUsedPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})

	const profileID = "a1111111-1111-1111-1111-11111111e7e0"
	tokens := map[string]string{
		"recent":  "e7e0000000000000000000000000000000000000000000000000000000000001",
		"stale":   "e7e0000000000000000000000000000000000000000000000000000000000002",
		"never":   "e7e0000000000000000000000000000000000000000000000000000000000003",
		"revoked": "e7e0000000000000000000000000000000000000000000000000000000000004",
		"expired": "e7e0000000000000000000000000000000000000000000000000000000000005",
	}
	cleanup := func() {
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_extension_tokens where profile_id = $1::uuid`, profileID)
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id = $1::uuid`, profileID)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	recentUse := time.Now().UTC().Add(-time.Minute).Truncate(time.Microsecond)
	staleUse := time.Now().UTC().Add(-time.Hour).Truncate(time.Microsecond)
	if _, err := db.Pool().Exec(ctx, `
		insert into jobs.jobtrace_extension_tokens (profile_id, name, token_hash, token_prefix, last_used_at, expires_at, revoked_at)
		values
			($1::uuid, 'recent', $2, 'ljx_', $7, now() + interval '1 day', null),
			($1::uuid, 'stale', $3, 'ljx_', $8, now() + interval '1 day', null),
			($1::uuid, 'never', $4, 'ljx_', null, now() + interval '1 day', null),
			($1::uuid, 'revoked', $5, 'ljx_', null, now() + interval '1 day', now()),
			($1::uuid, 'expired', $6, 'ljx_', null, now() - interval '1 second', null)`,
		profileID, tokens["recent"], tokens["stale"], tokens["never"], tokens["revoked"], tokens["expired"], recentUse, staleUse); err != nil {
		t.Fatal(err)
	}
	lastUsed := func(name string) *time.Time {
		t.Helper()
		var at *time.Time
		if err := db.Pool().QueryRow(ctx, `select last_used_at from jobs.jobtrace_extension_tokens where token_hash = $1`, tokens[name]).Scan(&at); err != nil {
			t.Fatal(err)
		}
		return at
	}

	for _, name := range []string{"recent", "stale", "never"} {
		got, _, ok, err := repo.AuthenticateExtensionToken(ctx, tokens[name])
		if err != nil || !ok || got != profileID {
			t.Fatalf("%s token: profile=%q ok=%v err=%v", name, got, ok, err)
		}
	}
	if at := lastUsed("recent"); at == nil || !at.Equal(recentUse) {
		t.Fatalf("a use inside five minutes rewrote last_used_at: %v, want %v", at, recentUse)
	}
	if at := lastUsed("stale"); at == nil || !at.After(staleUse) {
		t.Fatalf("a stale last_used_at was not refreshed: %v", at)
	}
	if at := lastUsed("never"); at == nil {
		t.Fatal("a first use was not recorded")
	}
	for _, name := range []string{"revoked", "expired"} {
		if got, _, ok, err := repo.AuthenticateExtensionToken(ctx, tokens[name]); err != nil || ok || got != "" {
			t.Fatalf("%s token authenticated: profile=%q ok=%v err=%v", name, got, ok, err)
		}
		if at := lastUsed(name); at != nil {
			t.Fatalf("%s token's last_used_at was written: %v", name, at)
		}
	}
}

// Suspension bumps the session epoch but leaves extension tokens in place, so
// the token itself must stop authenticating while the account is suspended.
func TestAuthenticateExtensionTokenRefusesSuspendedAccountPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})

	const profileID = "a1111111-1111-1111-1111-11111111e7e1"
	const token = "e7e1000000000000000000000000000000000000000000000000000000000001"
	cleanup := func() {
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_extension_tokens where profile_id = $1::uuid`, profileID)
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id = $1::uuid`, profileID)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
		insert into jobs.jobtrace_extension_tokens (profile_id, name, token_hash, token_prefix, expires_at)
		values ($1::uuid, 'browser', $2, 'ljx_', now() + interval '1 day')`, profileID, token); err != nil {
		t.Fatal(err)
	}
	if got, _, ok, err := repo.AuthenticateExtensionToken(ctx, token); err != nil || !ok || got != profileID {
		t.Fatalf("active account: profile=%q ok=%v err=%v", got, ok, err)
	}
	if _, err := db.Pool().Exec(ctx, `update identity.users set account_status = 'suspended' where id = $1::uuid`, profileID); err != nil {
		t.Fatal(err)
	}
	if got, _, ok, err := repo.AuthenticateExtensionToken(ctx, token); err != nil || ok || got != "" {
		t.Fatalf("suspended account's token authenticated: profile=%q ok=%v err=%v", got, ok, err)
	}
}

// New tokens carry explicit scopes; a token minted on the column default reads
// back as the legacy set, which still opens every route.
func TestExtensionTokenScopesRoundTripPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})

	const profileID = "a1111111-1111-1111-1111-11111111e7e2"
	const scoped = "e7e2000000000000000000000000000000000000000000000000000000000001"
	const legacy = "e7e2000000000000000000000000000000000000000000000000000000000002"
	const unscoped = "e7e2000000000000000000000000000000000000000000000000000000000003"
	cleanup := func() {
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_extension_tokens where profile_id = $1::uuid`, profileID)
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id = $1::uuid`, profileID)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	device, err := repo.CreateExtensionDevice(ctx, profileID, "base", scoped, "ljx_", baseExtensionScopes, time.Now().Add(time.Hour))
	if err != nil || !slices.Equal(device.Scopes, baseExtensionScopes) {
		t.Fatalf("created device scopes %v, err %v", device.Scopes, err)
	}
	if got, scopes, ok, err := repo.AuthenticateExtensionToken(ctx, scoped); err != nil || !ok || got != profileID || !slices.Equal(scopes, baseExtensionScopes) {
		t.Fatalf("scoped token: profile=%q scopes=%v ok=%v err=%v", got, scopes, ok, err)
	}
	if _, err := db.Pool().Exec(ctx, `
		insert into jobs.jobtrace_extension_tokens (profile_id, name, token_hash, token_prefix, expires_at)
		values ($1::uuid, 'legacy', $2, 'ljx_', now() + interval '1 day')`, profileID, legacy); err != nil {
		t.Fatal(err)
	}
	_, scopes, ok, err := repo.AuthenticateExtensionToken(ctx, legacy)
	if err != nil || !ok || !slices.Equal(effectiveExtensionScopes(scopes), allExtensionScopes) {
		t.Fatalf("legacy token: scopes=%v ok=%v err=%v", scopes, ok, err)
	}
	if _, err := repo.CreateExtensionDevice(ctx, profileID, "none", unscoped, "ljx_", nil, time.Now().Add(time.Hour)); err == nil {
		t.Fatal("a token without explicit scopes was stored")
	}
}
