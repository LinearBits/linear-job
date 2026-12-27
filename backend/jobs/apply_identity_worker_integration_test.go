//go:build integration

package jobs

import (
	"context"
	"regexp"
	"strings"
	"testing"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestApplyIdentityWorkerProvisionsEveryMemberOnce(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})
	h := NewHandler(repo, nil, nil, nil, nil, nil)

	const (
		withName = "b2b2b2b2-0000-4000-8000-0000000000a1"
		noName   = "b2b2b2b2-0000-4000-8000-0000000000a2"
		guest    = "b2b2b2b2-0000-4000-8000-0000000000a3"
	)
	ids := []string{withName, noName, guest}
	cleanup := func() {
		for _, id := range ids {
			_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), id)
			_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, id)
		}
	}
	cleanup()
	defer cleanup()
	for _, row := range []struct{ id, email, name string }{
		{withName, "ada.identity@example.com", "Ada Lovelace"},
		{noName, "nameless.identity@example.com", ""},
		{guest, "", "Guest"},
	} {
		if _, err := db.Pool().Exec(ctx,
			`insert into identity.users (id, email, display_name) values ($1::uuid, nullif($2, ''), $3)`,
			row.id, row.email, row.name); err != nil {
			t.Fatal(err)
		}
	}

	// Earlier members in a shared test database may also be provisioned; loop
	// until this batch is clear.
	for i := 0; i < 20 && h.provisionApplyIdentities(ctx) > 0; i++ {
	}

	format := regexp.MustCompile(`^[a-z][a-z0-9]{5,19}$`)
	for _, tc := range []struct{ id, stem string }{{withName, "adalovelace"}, {noName, "applicant"}} {
		var address, username string
		if err := db.Pool().QueryRow(ctx, `
select coalesce(a.apply_inbox_address, ''), coalesce(s.site_username, '')
from identity.users p
left join jobs.jobtrace_applicant_profile a on a.profile_id = p.id
left join jobs.jobtrace_ai_apply_settings s on s.profile_id = p.id
where p.id = $1::uuid`, tc.id).Scan(&address, &username); err != nil {
			t.Fatal(err)
		}
		if !strings.HasSuffix(address, "@careers.linearbits.com") {
			t.Errorf("member %s apply email = %q", tc.id, address)
		}
		if !format.MatchString(username) || !strings.HasPrefix(username, tc.stem) {
			t.Errorf("member %s username = %q, want stem %q", tc.id, username, tc.stem)
		}
	}
	var guestRows int
	if err := db.Pool().QueryRow(ctx, `
select (select count(*) from jobs.jobtrace_applicant_profile where profile_id = $1::uuid)
     + (select count(*) from jobs.jobtrace_ai_apply_settings where profile_id = $1::uuid)`, guest).Scan(&guestRows); err != nil {
		t.Fatal(err)
	}
	if guestRows != 0 {
		t.Errorf("guest got an apply identity (%d rows)", guestRows)
	}

	var before string
	_ = db.Pool().QueryRow(ctx, `select site_username from jobs.jobtrace_ai_apply_settings where profile_id = $1::uuid`, withName).Scan(&before)
	if n := h.provisionApplyIdentities(ctx); n != 0 {
		t.Errorf("second pass provisioned %d members, want 0", n)
	}
	var after string
	_ = db.Pool().QueryRow(ctx, `select site_username from jobs.jobtrace_ai_apply_settings where profile_id = $1::uuid`, withName).Scan(&after)
	if before != after {
		t.Errorf("username changed between passes: %q -> %q", before, after)
	}
}
