package resume

import (
	"context"
	"encoding/json"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// Renaming a pinned version with no kind or note keeps both, even when the
// pin cap is full: a rename is not a new pin.
func TestSnapshotRenameKeepsKindAndNote(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	const owner = "30000000-0000-4000-8000-000000000414"
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, owner)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, owner)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Renames', false)`, owner); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	mapping := json.RawMessage(`{"summary":"Backend engineer.","skills":[],"experience":[]}`)
	res, err := repo.CreateResume(ctx, owner, "Renames", "r.txt", "text/plain", []byte("r"), "raw", mapping, false)
	if err != nil || res == nil {
		t.Fatalf("create resume: %v", err)
	}
	var pinned *ResumeSnapshot
	for i := range maxManualSnapshotsPerResume {
		snap, err := repo.CreateResumeSnapshot(ctx, res.ID, owner, "Renames", "Pinned", "manual", "before the redesign", mapping)
		if err != nil {
			t.Fatalf("pin %d: %v", i, err)
		}
		pinned = snap
	}
	renamed, found, err := repo.UpdateResumeSnapshotMeta(ctx, pinned.ID, res.ID, owner, "Renamed", nil, nil)
	if err != nil || !found || renamed.Label != "Renamed" || renamed.Kind != "manual" || renamed.Note != "before the redesign" {
		t.Fatalf("rename = %+v found=%v err=%v", renamed, found, err)
	}
}
