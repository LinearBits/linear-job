//go:build integration

package jobs

import (
	"context"
	"fmt"
	"testing"

	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// Pages of contacts cover every contact exactly once, even where created_at
// ties, and the count and filters match the pages.
func TestContactsPageQueryCoversEveryContactOnce(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	owner, other := uuid.NewString(), uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into identity.users(id) values ($1),($2)`, owner, other)
	defer func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, db.Pool(), owner, other)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id in ($1,$2)`, owner, other)
	}()

	const total = 23
	ids := map[string]bool{}
	for i := range total {
		id := uuid.NewString()
		ids[id] = true
		// Groups of five share one created_at, so only the id orders them.
		exec(`insert into jobs.jobtrace_contacts(id,profile_id,company_name,full_name,created_at)
values ($1,$2,$3,$4,timestamptz '2026-12-01 00:00:00+00' + make_interval(mins => $5))`,
			id, owner, []string{"Acme", "Globex"}[i%2], fmt.Sprintf("Person %02d", i), i/5)
	}
	exec(`insert into jobs.jobtrace_contacts(profile_id,full_name) values ($1,'Someone else')`, other)

	seen := map[string]bool{}
	for offset := 0; offset < total+5; offset += 5 {
		page, err := repo.ListContactsPage(ctx, owner, "", "", 5, offset)
		if err != nil {
			t.Fatal(err)
		}
		if want := min(5, max(0, total-offset)); len(page) != want {
			t.Fatalf("offset %d: %d rows, want %d", offset, len(page), want)
		}
		for i, c := range page {
			if !ids[c.ID] || seen[c.ID] {
				t.Fatalf("offset %d: contact %s is foreign or repeated", offset, c.ID)
			}
			seen[c.ID] = true
			if i > 0 && c.CreatedAt.After(page[i-1].CreatedAt) {
				t.Fatalf("offset %d: not newest first", offset)
			}
		}
	}
	if len(seen) != total {
		t.Fatalf("pages covered %d contacts, want %d", len(seen), total)
	}
	if n, err := repo.CountContacts(ctx, owner, "", ""); err != nil || n != total {
		t.Fatalf("count = %d, err = %v", n, err)
	}

	appID := uuid.NewString()
	exec(`insert into jobs.jobtrace_applications(id,profile_id,status) values ($1,$2,'saved')`, appID, owner)
	exec(`insert into jobs.jobtrace_application_contacts(application_id,contact_id)
select $1::uuid, id from jobs.jobtrace_contacts where profile_id=$2 and company_name='Acme' order by full_name limit 3`, appID, owner)
	page, err := repo.ListContactsPage(ctx, owner, "", appID, 2, 0)
	if err != nil || len(page) != 2 {
		t.Fatalf("application page = %d rows, err = %v", len(page), err)
	}
	if n, err := repo.CountContacts(ctx, owner, "", appID); err != nil || n != 3 {
		t.Fatalf("application count = %d, err = %v", n, err)
	}
	if n, err := repo.CountContacts(ctx, other, "", appID); err != nil || n != 0 {
		t.Fatalf("another owner's application count = %d, err = %v", n, err)
	}
}
