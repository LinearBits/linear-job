package jobs

import (
	"context"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

// Retention deletes only what no longer does anything.
func TestPruneExpiredRecordsKeepsLiveRows(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner := uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into identity.users (id) values ($1::uuid)`, owner)
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_oauth_clients where client_id like $1`, owner+"%")
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, owner)
	})
	live, idle, used := owner+"-live", owner+"-idle", owner+"-used"
	for _, c := range []string{live, idle, used} {
		exec(`insert into jobs.jobtrace_oauth_clients (client_id, client_name, redirect_uris, created_at)
values ($1, 'Test', array['https://example.test/cb'], now() - interval '30 days')`, c)
	}
	exec(`insert into jobs.jobtrace_oauth_tokens (client_id, profile_id, access_hash, refresh_hash, scope, access_expires_at, refresh_expires_at, revoked_at)
values ($1, $2::uuid, 'a1', 'r1', 'jobs', now() - interval '1 day', now() + interval '20 days', now())`, live, owner)
	exec(`insert into jobs.jobtrace_oauth_tokens (client_id, profile_id, access_hash, refresh_hash, scope, access_expires_at, refresh_expires_at)
values ($1, $2::uuid, 'a2', 'r2', 'jobs', now() - interval '40 days', now() - interval '10 days')`, used, owner)
	exec(`insert into jobs.jobtrace_usage_events (profile_id, kind, created_at) values ($1::uuid, 'kit', now() - interval '8 days'), ($1::uuid, 'kit', now())`, owner)

	if err := NewRepository(db).PruneExpiredRecords(ctx); err != nil {
		t.Fatal(err)
	}
	var clients, tokens, usage int
	if err := db.Pool().QueryRow(ctx, `
select (select count(*) from jobs.jobtrace_oauth_clients where client_id like $1 || '%'),
       (select count(*) from jobs.jobtrace_oauth_tokens where profile_id = $2::uuid),
       (select count(*) from jobs.jobtrace_usage_events where profile_id = $2::uuid)`, owner, owner).Scan(&clients, &tokens, &usage); err != nil {
		t.Fatal(err)
	}
	// The revoked token that can still be replayed stays, with its client;
	// the long-expired token goes, and then its client and the idle one.
	if tokens != 1 || usage != 1 || clients != 1 {
		t.Fatalf("after one pass: clients=%d tokens=%d usage=%d", clients, tokens, usage)
	}
}
