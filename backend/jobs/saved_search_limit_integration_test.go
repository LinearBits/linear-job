package jobs

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/google/uuid"
)

func TestSavedSearchCapWithConcurrentCreates(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	owner := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, "insert into public.profiles(id) values($1)", owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := db.Pool().Exec(ctx, "delete from public.profiles where id=$1", owner); err != nil {
			t.Error(err)
		}
	})

	limit := 10
	const attempts = 16
	start := make(chan struct{})
	results := make(chan error, attempts)
	for i := range attempts {
		go func() {
			<-start
			_, err := repo.CreateSavedSearch(ctx, SavedSearchInput{
				ProfileID: owner, Name: fmt.Sprintf("Concurrent search %d", i),
				Cadence: "off", Timezone: "UTC", DailyCap: 20, MaxCount: &limit,
			})
			results <- err
		}()
	}
	close(start)

	var created int
	for range attempts {
		switch err := <-results; {
		case err == nil:
			created++
		case errors.Is(err, errSavedSearchLimit):
		default:
			t.Errorf("create saved search: %v", err)
		}
	}
	stored, err := repo.CountSavedSearches(ctx, owner)
	if err != nil {
		t.Fatal(err)
	}
	if created != limit || stored != limit {
		t.Fatalf("created %d searches and found %d stored, want %d", created, stored, limit)
	}
}
