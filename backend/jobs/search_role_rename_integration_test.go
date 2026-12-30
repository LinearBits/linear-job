package jobs

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

// Two roles renamed to the same name at once: one wins, the other is told
// the name is taken, and the profile never holds two roles with one name.
func TestConcurrentSearchRoleRenamesCannotShareAName(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, owner)
	})
	repo := NewRepository(db)
	var ids []string
	for _, name := range []string{"Backend", "Platform"} {
		role, err := repo.CreateSearchRole(ctx, owner, name, "", RoleTargeting{})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, role.ID)
	}
	for attempt := range 5 {
		name := "Staff " + string(rune('A'+attempt))
		var wg sync.WaitGroup
		errs := make([]error, len(ids))
		for i, id := range ids {
			wg.Add(1)
			go func() {
				defer wg.Done()
				_, errs[i] = repo.UpdateSearchRole(ctx, owner, id, &name, nil, nil, nil)
			}()
		}
		wg.Wait()
		taken := 0
		for _, err := range errs {
			if errors.Is(err, errSearchRoleNameTaken) {
				taken++
			} else if err != nil {
				t.Fatal(err)
			}
		}
		var same int
		if err := db.Pool().QueryRow(ctx, `select count(*) from jobs.jobtrace_search_roles where profile_id = $1::uuid and lower(name) = lower($2)`, owner, name).Scan(&same); err != nil {
			t.Fatal(err)
		}
		if same != 1 || taken != 1 {
			t.Fatalf("attempt %d: %d roles named %q, %d refused", attempt, same, name, taken)
		}
		// Give the loser back its own name for the next attempt.
		other := "Other " + name
		for _, id := range ids {
			if role, _ := repo.GetSearchRole(ctx, owner, id); role != nil && role.Name != name {
				if _, err := repo.UpdateSearchRole(ctx, owner, id, &other, nil, nil, nil); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
}
