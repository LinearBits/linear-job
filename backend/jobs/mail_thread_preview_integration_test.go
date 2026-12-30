package jobs

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestThreadPreviewCollapsesALongNewestBody(t *testing.T) {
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
	thread, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "hr@corp.test", "Role", "inbound",
		uuid.NewString(), "hr@corp.test", []string{"me@careers.test"}, "older message", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	long := strings.Repeat("word \n\t  ", 20000)
	if _, err := repo.AppendEmailMessageToThread(ctx, thread.ID, profileID, "Re: Role", "outbound", uuid.NewString(),
		"me@careers.test", []string{"hr@corp.test"}, long, "", nil); err != nil {
		t.Fatal(err)
	}
	want := "You: " + strings.Repeat("word ", 32)[:160]
	rows, _, err := repo.ListEmailThreads(ctx, profileID, MailThreadFilter{Folder: "all"}, 50, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Preview != strings.TrimSpace(want) || rows[0].LastDirection != "outbound" {
		t.Fatalf("list preview = %+v, want %q", rows, strings.TrimSpace(want))
	}
	got, err := repo.GetEmailThread(ctx, thread.ID, profileID)
	if err != nil || got == nil || got.Preview != rows[0].Preview {
		t.Fatalf("thread preview = %+v, %v; want %q", got, err, rows[0].Preview)
	}
}
