package jobs

import (
	"context"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestGetApplicantProfileByInboxLocalResolvesCurrentAndAliasLocals(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})
	id := uuid.NewString()
	current := "grace.hopper." + uuid.NewString()[:8]
	legacy := "u_" + uuid.NewString()[:8] + "legacy"
	if _, err := db.Pool().Exec(ctx, `insert into identity.users(id,email,display_name) values($1,$2,'Grace Hopper')`, id, id+"@example.com"); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), id)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id=$1`, id)
	}()
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applicant_profile(profile_id,apply_inbox_local_part,apply_inbox_address,apply_inbox_enabled) values($1,$2,$2||'@apply.linearbits.com',true)`, id, current); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_apply_inbox_aliases(local_part,profile_id,address) values($1,$2,$1||'@apply.linearbits.com')`, legacy, id); err != nil {
		t.Fatal(err)
	}
	for _, local := range []string{current, "  " + legacy + " ", legacy} {
		got, err := repo.GetApplicantProfileByInboxLocal(ctx, local)
		if err != nil {
			t.Fatalf("%q: %v", local, err)
		}
		if got == nil || got.ProfileID != id || got.ApplyInboxLocalPart != current || !got.ApplyInboxEnabled {
			t.Fatalf("%q resolved to %+v, want profile %s", local, got, id)
		}
	}
	for _, local := range []string{"", "nobody." + uuid.NewString()[:8]} {
		got, err := repo.GetApplicantProfileByInboxLocal(ctx, local)
		if err != nil || got != nil {
			t.Fatalf("%q resolved to %+v, %v; want none", local, got, err)
		}
	}
}
