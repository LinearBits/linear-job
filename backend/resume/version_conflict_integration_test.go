package resume

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// Two editors open one résumé: the first save moves the version on, and the
// second, still holding the old version, is refused instead of overwriting.
func TestStaleResumeSaveIsRefused(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	const owner = "6f1c0d2e-7a4b-4c1d-9e2f-3a4b5c6d7e8f"
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, owner)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, owner)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Versions', false)`, owner); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	res, err := repo.CreateResume(ctx, owner, "Versions", "v.txt", "text/plain", []byte("v"), "raw",
		json.RawMessage(`{"summary":"Opened."}`), false)
	if err != nil || res == nil {
		t.Fatalf("create: %v", err)
	}
	opened := res.MappingVersion
	first, ok, err := repo.UpdateResume(ctx, res.ID, owner, nil, json.RawMessage(`{"summary":"First tab."}`), nil, &opened)
	if err != nil || !ok || first.MappingVersion != opened+1 {
		t.Fatalf("first save: ok=%v err=%v version=%v", ok, err, first)
	}
	if _, _, err := repo.UpdateResume(ctx, res.ID, owner, nil, json.RawMessage(`{"summary":"Second tab."}`), nil, &opened); !errors.Is(err, ErrResumeVersionConflict) {
		t.Fatalf("stale save err = %v, want a version conflict", err)
	}
	stored, err := repo.GetResumeForOwner(ctx, res.ID, owner)
	if err != nil || stored == nil || string(stored.Mapping) == "" || !json.Valid(stored.Mapping) {
		t.Fatalf("read back: %v", err)
	}
	var m struct{ Summary string }
	_ = json.Unmarshal(stored.Mapping, &m)
	if m.Summary != "First tab." {
		t.Fatalf("stored summary = %q, want the first tab's save kept", m.Summary)
	}
}
