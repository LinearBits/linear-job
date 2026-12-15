package ingest

import (
	"context"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
)

// Re-enqueueing a company must not undo a failed source's retry backoff; only
// a rise in priority re-runs a done or skipped source.
func TestEnqueueCompanyEnrichmentKeepsFailureBackoff(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	id := uuid.NewString()
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `delete from linear_job.companies where id = $1::uuid`, id)
	})
	if _, err := pool.Exec(ctx, `insert into linear_job.companies (id, slug, name) values ($1::uuid, 'enqueue-' || $1, 'Enqueue Co')`, id); err != nil {
		t.Fatal(err)
	}
	cid, err := database.ParseUUID(id)
	if err != nil {
		t.Fatal(err)
	}
	if err := enqueueDefaultEnrichment(ctx, db, cid, 100); err != nil {
		t.Fatal(err)
	}

	backoff := time.Now().Add(3 * time.Hour).UTC().Truncate(time.Microsecond)
	if err := db.Q.FailCompanyEnrichment(ctx, postgres.FailCompanyEnrichmentParams{
		LastError: "blocked", NextAttemptAt: pgtype.Timestamptz{Time: backoff, Valid: true},
		CompanyID: cid, Source: enrichSourceDomain,
	}); err != nil {
		t.Fatal(err)
	}
	if err := db.Q.SkipCompanyEnrichment(ctx, postgres.SkipCompanyEnrichmentParams{
		LastStatus: "no_match", CompanyID: cid, Source: enrichSourceWikidata,
	}); err != nil {
		t.Fatal(err)
	}
	if err := db.Q.CompleteCompanyEnrichment(ctx, postgres.CompleteCompanyEnrichmentParams{
		CompanyID: cid, Source: enrichSourceLogo,
	}); err != nil {
		t.Fatal(err)
	}

	type queueRow struct {
		status   string
		priority int16
		next     time.Time
	}
	read := func() map[string]queueRow {
		t.Helper()
		rows, err := pool.Query(ctx, `select source, status, priority, next_attempt_at from linear_job.company_enrichment_queue where company_id = $1::uuid`, id)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := map[string]queueRow{}
		for rows.Next() {
			var src string
			var r queueRow
			if err := rows.Scan(&src, &r.status, &r.priority, &r.next); err != nil {
				t.Fatal(err)
			}
			out[src] = r
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		return out
	}

	// Same priority (another job ingested for the company): nothing re-runs.
	if err := enqueueDefaultEnrichment(ctx, db, cid, 100); err != nil {
		t.Fatal(err)
	}
	got := read()
	if r := got[enrichSourceDomain]; r.status != "failed" || !r.next.Equal(backoff) {
		t.Fatalf("failed domain after same-priority enqueue = %+v, want failed until %v", r, backoff)
	}
	if got[enrichSourceWikidata].status != "skipped" || got[enrichSourceLogo].status != "done" || got[enrichSourceWebsite].status != "pending" {
		t.Fatalf("queue after same-priority enqueue = %+v", got)
	}

	// A user opens the company: priority rises. Done and skipped sources run
	// again now; the failed one takes the priority but keeps its backoff.
	before := time.Now()
	if err := enqueueDefaultEnrichment(ctx, db, cid, 0); err != nil {
		t.Fatal(err)
	}
	got = read()
	if r := got[enrichSourceDomain]; r.status != "failed" || !r.next.Equal(backoff) || r.priority != 0 {
		t.Fatalf("failed domain after priority bump = %+v, want failed until %v at priority 0", r, backoff)
	}
	for _, src := range []string{enrichSourceWikidata, enrichSourceLogo} {
		if r := got[src]; r.status != "pending" || r.priority != 0 || r.next.After(before.Add(time.Minute)) {
			t.Fatalf("%s after priority bump = %+v, want pending now at priority 0", src, r)
		}
	}
}
