package jobs

import (
	"context"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestMailSearchMatchesWildcardCharactersLiterally(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, profileID)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}()
	repo := NewRepository(db)
	for _, m := range []struct{ from, subject string }{
		{"pay@corp.test", "A 50% raise"},
		{"pay@corp.test", "A 500 raise"},
		{"first_last@corp.test", "Hello"},
		{"firstxlast@corp.test", "Hello again"},
	} {
		if _, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, m.from, m.subject, "inbound",
			uuid.NewString(), m.from, []string{"me@careers.test"}, "body", "", nil); err != nil {
			t.Fatal(err)
		}
	}
	threads, _, err := repo.ListEmailThreads(ctx, profileID, MailThreadFilter{Q: "50%"}, 50, 0)
	if err != nil || len(threads) != 1 || threads[0].Subject != "A 50% raise" {
		t.Fatalf("q=50%% threads=%+v err=%v", threads, err)
	}
	threads, _, err = repo.ListEmailThreads(ctx, profileID, MailThreadFilter{From: "first_last"}, 50, 0)
	if err != nil || len(threads) != 1 || threads[0].Counterpart != "first_last@corp.test" {
		t.Fatalf("from=first_last threads=%+v err=%v", threads, err)
	}
	messages, err := repo.SearchEmailMessagesInFolder(ctx, profileID, "_", "", "", 50, 0)
	if err != nil || len(messages) != 1 || messages[0].FromAddress != "first_last@corp.test" {
		t.Fatalf("q=_ messages=%+v err=%v", messages, err)
	}
}
