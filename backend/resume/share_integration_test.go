package resume

import (
	"context"
	"encoding/json"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const shareOwnerID = "30000000-0000-4000-8000-000000000406"

func TestResumeShareLinkLifecycle(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, shareOwnerID)
		if _, err := pool.Exec(bg, `delete from learn.learning_activity_days where profile_id = $1::uuid`, shareOwnerID); err != nil {
			t.Error(err)
		}
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, shareOwnerID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, 'share@example.test', 'Share', false)`, shareOwnerID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	repo.SetLearningEvidenceReader(dbLearningEvidenceReader{db: repo.db})
	res, err := repo.CreateResume(ctx, shareOwnerID, "Shared", "s.txt", "text/plain", []byte("x"), "raw",
		json.RawMessage(`{"summary":"Engineer."}`), false)
	if err != nil {
		t.Fatal(err)
	}

	share, found, err := repo.GetResumeShare(ctx, res.ID, shareOwnerID)
	if err != nil || !found || share.Enabled || share.Slug != "" {
		t.Fatalf("initial share = %+v %v %v", share, found, err)
	}
	if _, found, _ := repo.GetResumeShare(ctx, res.ID, "30000000-0000-4000-8000-000000000999"); found {
		t.Fatal("another profile read the share state")
	}
	on, _, err := repo.SetResumeShare(ctx, res.ID, shareOwnerID, true, "abcdefghjk23", false)
	if err != nil || !on.Enabled || on.Slug != "abcdefghjk23" || on.Path != "/jobs/r/abcdefghjk23" {
		t.Fatalf("enable = %+v %v", on, err)
	}
	shared, err := repo.GetSharedResume(ctx, on.Slug)
	if err != nil || shared == nil || shared.Title != "Shared" {
		t.Fatalf("shared = %+v %v", shared, err)
	}
	if err := repo.CountResumeShareView(ctx, on.Slug); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into learn.learning_activity_days(profile_id,day,kind)
 select $1::uuid, current_date - n, kind from unnest(array[0,1,2,5]) n cross join unnest(array['run','recall']) kind`, shareOwnerID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.SetResumeShareCredentialsPref(ctx, res.ID, shareOwnerID, true); err != nil {
		t.Fatal(err)
	}
	portfolio, err := repo.GetVerifiedResumePortfolioBySlug(ctx, on.Slug)
	if err != nil || portfolio == nil || portfolio.BestStreakDays != 3 {
		t.Fatalf("portfolio=%+v err=%v", portfolio, err)
	}
	off, _, _ := repo.SetResumeShare(ctx, res.ID, shareOwnerID, false, "zzzzzzzzzz22", false)
	if off.Enabled || off.Views != 1 {
		t.Fatalf("disable = %+v", off)
	}
	if shared, _ = repo.GetSharedResume(ctx, on.Slug); shared != nil {
		t.Fatal("a switched-off link still serves the résumé")
	}
	again, _, _ := repo.SetResumeShare(ctx, res.ID, shareOwnerID, true, "yyyyyyyyyy22", false)
	if again.Slug != on.Slug {
		t.Fatalf("re-enabling changed the link: %s → %s", on.Slug, again.Slug)
	}
	rotated, _, _ := repo.SetResumeShare(ctx, res.ID, shareOwnerID, true, "xxxxxxxxxx22", true)
	if rotated.Slug != "xxxxxxxxxx22" || rotated.Views != 0 {
		t.Fatalf("rotate = %+v", rotated)
	}
	if old, _ := repo.GetSharedResume(ctx, on.Slug); old != nil {
		t.Fatal("the old link still works after rotating")
	}
}
