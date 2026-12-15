package jobs

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// Another member's private capture without a vector does not hold back
// vector retrieval for everyone else; it still counts for its owner.
func TestBoardMissingEmbeddingCountIsScopedToTheBoard(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	me, other := uuid.NewString(), uuid.NewString()
	company := uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into public.profiles (id) values ($1::uuid), ($2::uuid)`, me, other)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values ($1::uuid, 'Vec Co', $2, 'manual', '')`, company, "vec-co-"+company)
	t.Cleanup(func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
		_, _ = db.Pool().Exec(bg, `delete from public.profiles where id in ($1::uuid, $2::uuid)`, me, other)
	})
	const model = "scope-test-model"
	exec(`insert into linear_job.jobtrace_jobs (company_id, external_id, title, owner_profile_id, last_seen_at) values
  ($1::uuid, 'private', 'Private capture', $2::uuid, now() + interval '1 day'),
  ($1::uuid, 'dup', 'Duplicate', null, now() + interval '1 day')`, company, other)
	exec(`update linear_job.jobtrace_jobs set is_canonical = false where company_id = $1::uuid and external_id = 'dup'`, company)

	repo := NewRepository(db)
	mine, err := repo.CountBoardJobsMissingEmbedding(ctx, me, 5, model)
	if err != nil {
		t.Fatal(err)
	}
	theirs, err := repo.CountBoardJobsMissingEmbedding(ctx, other, 5, model)
	if err != nil {
		t.Fatal(err)
	}
	if theirs != mine+1 {
		t.Fatalf("missing for me = %d, for the capture's owner = %d; only the owner should count the capture", mine, theirs)
	}
}
