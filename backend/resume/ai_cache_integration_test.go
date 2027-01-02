package resume

import (
	"context"
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const (
	aiCacheOwnerID = "30000000-0000-4000-8000-000000000411"
	aiCacheOtherID = "30000000-0000-4000-8000-000000000412"
)

func resumeIntegrationPool(t *testing.T) (context.Context, *pgxpool.Pool) {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	cfg, err := database.TestPoolConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	return ctx, pool
}

// expireDeletedResume moves a deleted résumé past its restore window, so a
// purge takes it and nothing else another test left deleted.
func expireDeletedResume(t *testing.T, pool *pgxpool.Pool, id string) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), `
		update jobs.resumes set deleted_at = now() - interval '31 days'
		 where id = $1 and deleted_at is not null`, id); err != nil {
		t.Fatal(err)
	}
}

func TestResumeAICacheRoundTripOwnershipAndExpiry(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	cleanup := func() {
		_ = database.CleanProfileJobsData(context.Background(), pool, aiCacheOwnerID, aiCacheOtherID)
		_, _ = pool.Exec(ctx, `delete from identity.users where id in ($1, $2)`, aiCacheOwnerID, aiCacheOtherID)
	}
	cleanup()
	t.Cleanup(cleanup)
	for _, id := range []string{aiCacheOwnerID, aiCacheOtherID} {
		if _, err := pool.Exec(ctx, `
			insert into identity.users (id, email, display_name, is_anonymous)
			values ($1::uuid, $1::text || '@example.test', 'AI Cache', false)`, id); err != nil {
			t.Fatal(err)
		}
	}
	repo := NewRepository(database.NewDB(pool))
	mapping := json.RawMessage(`{"summary":"Backend engineer.","skills":[{"name":"Go"}],"experience":[{"company":"Acme","role":"Engineer","bullets":[{"text":"Built services."}]}]}`)
	res, err := repo.CreateResume(ctx, aiCacheOwnerID, "Cache", "cache.txt", "text/plain", []byte("cache source"), "raw", mapping, false)
	if err != nil || res == nil {
		t.Fatalf("create resume: %v", err)
	}

	key := resumeAICacheKey(resumeAICacheRequest{Operation: aiCacheOpPolish, Provider: "openai", Model: "gpt-4o", Payload: mapping})
	entry := ResumeAICacheEntry{
		ResumeID: res.ID, OwnerID: aiCacheOwnerID, Key: key, Operation: aiCacheOpPolish,
		Provider: "openai", Model: "gpt-4o", Response: json.RawMessage(`{"summary":"Sharper."}`),
	}
	if err := repo.PutResumeAICache(ctx, entry); err != nil {
		t.Fatal(err)
	}
	got, hit, err := repo.GetResumeAICache(ctx, res.ID, aiCacheOwnerID, key)
	if err != nil || !hit {
		t.Fatalf("read back: hit=%v err=%v", hit, err)
	}
	var decoded map[string]string
	if err := json.Unmarshal(got, &decoded); err != nil || decoded["summary"] != "Sharper." {
		t.Fatalf("stored response = %s (%v)", got, err)
	}
	if _, hit, _ := repo.GetResumeAICache(ctx, res.ID, aiCacheOtherID, key); hit {
		t.Fatal("another profile read the owner's cache")
	}

	// A writer that does not own the résumé stores nothing.
	foreign := entry
	foreign.OwnerID = aiCacheOtherID
	foreign.Key = resumeAICacheKey(resumeAICacheRequest{Operation: aiCacheOpEdit, Payload: mapping})
	if err := repo.PutResumeAICache(ctx, foreign); err != nil {
		t.Fatal(err)
	}
	var rows int
	_ = pool.QueryRow(ctx, `select count(*) from jobs.resume_ai_cache where resume_id = $1`, res.ID).Scan(&rows)
	if rows != 1 {
		t.Fatalf("rows after a foreign write = %d, want 1", rows)
	}

	// Expired rows are never served and are pruned by the next write.
	if _, err := pool.Exec(ctx, `update jobs.resume_ai_cache set expires_at = now() - interval '1 minute' where resume_id = $1`, res.ID); err != nil {
		t.Fatal(err)
	}
	if _, hit, _ := repo.GetResumeAICache(ctx, res.ID, aiCacheOwnerID, key); hit {
		t.Fatal("expired row was served")
	}
	next := entry
	next.Key = resumeAICacheKey(resumeAICacheRequest{Operation: aiCacheOpRedesign, Payload: mapping})
	next.Operation = aiCacheOpRedesign
	if err := repo.PutResumeAICache(ctx, next); err != nil {
		t.Fatal(err)
	}
	_ = pool.QueryRow(ctx, `select count(*) from jobs.resume_ai_cache where resume_id = $1`, res.ID).Scan(&rows)
	if rows != 1 {
		t.Fatalf("rows after pruning write = %d, want 1 (the expired row should be gone)", rows)
	}

	// Re-writing a key refreshes it.
	if err := repo.PutResumeAICache(ctx, entry); err != nil {
		t.Fatal(err)
	}
	if _, hit, _ := repo.GetResumeAICache(ctx, res.ID, aiCacheOwnerID, key); !hit {
		t.Fatal("rewritten key is not readable")
	}

	// The cache dies with the résumé once a deleted one is purged.
	if ok, err := repo.DeleteResume(ctx, res.ID, aiCacheOwnerID); err != nil || !ok {
		t.Fatalf("delete resume: ok=%v err=%v", ok, err)
	}
	expireDeletedResume(t, pool, res.ID)
	if _, err := repo.PurgeDeletedResumes(ctx, restorableAfter(time.Now()), 100); err != nil {
		t.Fatal(err)
	}
	_ = pool.QueryRow(ctx, `select count(*) from jobs.resume_ai_cache where resume_id = $1`, res.ID).Scan(&rows)
	if rows != 0 {
		t.Fatalf("cache rows after deleting the résumé = %d", rows)
	}
}

// Every mapping save lands in the vector store, AI or not: UpdateResume
// rewrites resume_chunks in its own transaction with local embeddings.
func TestUpdateResumeReindexesChunksForEveryMappingSave(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	cleanup := func() {
		if err := database.CleanProfileJobsData(ctx, pool, aiCacheOwnerID); err != nil {
			t.Error(err)
		}
		if _, err := pool.Exec(ctx, `delete from identity.users where id = $1`, aiCacheOwnerID); err != nil {
			t.Error(err)
		}
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Chunks', false)`, aiCacheOwnerID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	res, err := repo.CreateResume(ctx, aiCacheOwnerID, "Chunks", "c.txt", "text/plain", []byte("chunk source"), "raw",
		json.RawMessage(`{"summary":"First summary."}`), false)
	if err != nil || res == nil {
		t.Fatalf("create: %v", err)
	}
	next := json.RawMessage(`{"summary":"Second summary.","skills":[{"name":"Go"}],"experience":[{"company":"Acme","role":"Engineer","bullets":[{"text":"Built services."}]}]}`)
	if _, ok, err := repo.UpdateResume(ctx, res.ID, aiCacheOwnerID, nil, next, nil, nil); err != nil || !ok {
		t.Fatalf("update: ok=%v err=%v", ok, err)
	}
	want := BuildResumeChunks(next, "raw")
	var count, local int
	var summary string
	_ = pool.QueryRow(ctx, `
		select count(*), count(*) filter (where embedding_dimensions = $2),
		       coalesce(max(content) filter (where section = 'summary'), '')
		from jobs.resume_chunks where resume_id = $1`, res.ID, LocalSemanticEmbeddingDims).Scan(&count, &local, &summary)
	if count != len(want) || local != count || summary != "Second summary." {
		t.Fatalf("chunks after save: count=%d local=%d summary=%q, want %d local chunks with the new summary", count, local, summary, len(want))
	}
	checkSummary := func(expected int, ready bool) {
		t.Helper()
		items, err := repo.ListResumes(ctx, aiCacheOwnerID)
		if err != nil || len(items) != 1 || items[0].ID != res.ID ||
			items[0].ChunkCount != expected || items[0].SemanticReady != ready {
			t.Fatalf("summary = %+v, error %v, want %d chunks, ready=%t", items, err, expected, ready)
		}
	}
	checkSummary(count, true)
	if _, err := pool.Exec(ctx, `update jobs.resume_chunks
		set embedding = '{}', embedding_dimensions = 0, embedding_model = ''
		where resume_id = $1 and ordinal = (select min(ordinal) from jobs.resume_chunks where resume_id = $1)`, res.ID); err != nil {
		t.Fatal(err)
	}
	checkSummary(count, false)
	if _, err := pool.Exec(ctx, `delete from jobs.resume_chunks where resume_id = $1`, res.ID); err != nil {
		t.Fatal(err)
	}
	checkSummary(0, false)
}
