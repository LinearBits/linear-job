package ingest

import (
	"context"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

// A company watch's role, remote and keyword filters decide which new roles
// it hears about, and the three-role cap counts only roles it would show.
func TestCompanyWatchNotificationsHonourTheWatchFilters(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		allProfile      = "e8700000-0000-4000-8000-0000000000c1"
		filteredProfile = "e8700000-0000-4000-8000-0000000000c2"
		companyID       = "e8800000-0000-4000-8000-0000000000c1"
	)
	jobs := []struct {
		id, title, category string
		remote, canonical   bool
	}{
		{"e8900000-0000-4000-8000-0000000000c1", "Office Manager", "other", false, true},
		{"e8900000-0000-4000-8000-0000000000c2", "Sales Lead", "other", true, true},
		{"e8900000-0000-4000-8000-0000000000c3", "Recruiter", "other", false, true},
		{"e8900000-0000-4000-8000-0000000000c4", "Senior Platform Engineer", "backend", true, true},
		{"e8900000-0000-4000-8000-0000000000c5", "Platform Engineer", "backend", false, true},
		{"e8900000-0000-4000-8000-0000000000c6", "Platform Engineer II", "backend", true, false},
	}
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_notifications where profile_id in ($1::uuid, $2::uuid)`, allProfile, filteredProfile)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, companyID)
		_, _ = pool.Exec(bg, `delete from public.profiles where id in ($1::uuid, $2::uuid)`, allProfile, filteredProfile)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into public.profiles (id) values ($1::uuid), ($2::uuid)`, allProfile, filteredProfile)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values ($1::uuid, 'Watchco', 'watchco-review', 'greenhouse', 'watchco-review')`, companyID)
	ids := make([]pgtype.UUID, 0, len(jobs))
	for _, j := range jobs {
		exec(`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, role_category, remote, is_canonical) values ($1::uuid, $2::uuid, $1, $3, $4, $5, $6)`,
			j.id, companyID, j.title, j.category, j.remote, j.canonical)
		uid, err := database.ParseUUID(j.id)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, uid)
	}
	exec(`insert into linear_job.jobtrace_company_watches (profile_id, company_id) values ($1::uuid, $2::uuid)`, allProfile, companyID)
	exec(`insert into linear_job.jobtrace_company_watches (profile_id, company_id, role_categories, remote_only, keyword) values ($1::uuid, $2::uuid, '{backend}', true, 'platform')`, filteredProfile, companyID)

	company, err := database.ParseUUID(companyID)
	if err != nil {
		t.Fatal(err)
	}
	notifyCompanyWatches(ctx, db, company, ids)

	count := func(profileID string) (int, []string) {
		t.Helper()
		rows, err := pool.Query(ctx, `select job_id::text from linear_job.jobtrace_notifications where profile_id = $1::uuid and kind = 'company_watch' order by job_id`, profileID)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				t.Fatal(err)
			}
			out = append(out, id)
		}
		return len(out), out
	}
	if n, _ := count(allProfile); n != 3 {
		t.Fatalf("unfiltered watch got %d notifications, want the 3-role cap", n)
	}
	if n, got := count(filteredProfile); n != 1 || got[0] != jobs[3].id {
		t.Fatalf("filtered watch notified %v, want only the remote backend platform role %s", got, jobs[3].id)
	}
}

// A watch on a directory card covers every board of its employer (migration
// 444): a role on the employer's feed board reaches a member who watched the
// curated board, a member watching both boards hears about each role once and
// at most three per batch, and an unrelated board's watchers hear nothing.
func TestCompanyWatchNotificationsCoverTheEmployersBoards(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	const (
		canonical    = "e8a00000-0000-4000-8000-0000000000c1"
		curated      = "e8b00000-0000-4000-8000-0000000000c1"
		feed         = "e8b00000-0000-4000-8000-0000000000c2"
		other        = "e8b00000-0000-4000-8000-0000000000c3"
		curatedFan   = "e8c00000-0000-4000-8000-0000000000c1"
		bothBoardFan = "e8c00000-0000-4000-8000-0000000000c2"
		otherFan     = "e8c00000-0000-4000-8000-0000000000c3"
	)
	profiles := []string{curatedFan, bothBoardFan, otherFan}
	cleanup := func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_notifications where profile_id = any($1::uuid[])`, profiles)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = any($1::uuid[])`, []string{curated, feed, other})
		_, _ = pool.Exec(bg, `delete from linear_job.companies where id = $1::uuid`, canonical)
		_, _ = pool.Exec(bg, `delete from public.profiles where id = any($1::uuid[])`, profiles)
	}
	cleanup()
	t.Cleanup(cleanup)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`insert into public.profiles (id) select unnest($1::uuid[])`, profiles)
	exec(`insert into linear_job.companies (id, slug, name) values ($1::uuid, 'employerco-review', 'Employerco')`, canonical)
	exec(`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token, auto_created, canonical_company_id)
values ($1::uuid, 'Employerco', 'employerco-review', 'greenhouse', 'employerco-review', false, $4::uuid),
       ($2::uuid, 'Employerco', 'employerco-feed-review', 'simplify_newgrad', '', true, $4::uuid),
       ($3::uuid, 'Otherco', 'otherco-review', 'greenhouse', 'otherco-review', false, null)`,
		curated, feed, other, canonical)
	exec(`insert into linear_job.jobtrace_company_watches (profile_id, company_id) values
($1::uuid, $3::uuid), ($2::uuid, $3::uuid), ($2::uuid, $4::uuid), ($5::uuid, $6::uuid)`,
		curatedFan, bothBoardFan, curated, feed, otherFan, other)

	var employers int
	if err := pool.QueryRow(ctx, `select count(distinct linear_job.jobtrace_board_employer(b))
from unnest($1::uuid[]) b`, []string{curated, feed}).Scan(&employers); err != nil || employers != 1 {
		t.Fatalf("curated and feed boards = %d employers (%v), want one", employers, err)
	}

	ids := make([]pgtype.UUID, 0, 5)
	for i := range 5 {
		id := "e8d00000-0000-4000-8000-00000000000" + string(rune('1'+i))
		exec(`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, role_category, posted_at)
values ($1::uuid, $2::uuid, $1, 'Platform Engineer', 'backend', now() - make_interval(hours => $3))`, id, feed, i)
		uid, err := database.ParseUUID(id)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, uid)
	}
	board, err := database.ParseUUID(feed)
	if err != nil {
		t.Fatal(err)
	}
	notifyCompanyWatches(ctx, db, board, ids)

	notified := func(profileID string) (total, distinct int) {
		t.Helper()
		if err := pool.QueryRow(ctx, `select count(*)::int, count(distinct job_id)::int
from linear_job.jobtrace_notifications where profile_id = $1::uuid and kind = 'company_watch'`, profileID).
			Scan(&total, &distinct); err != nil {
			t.Fatal(err)
		}
		return total, distinct
	}
	if total, _ := notified(curatedFan); total != 3 {
		t.Fatalf("curated-board watcher got %d alerts for feed-board roles, want the 3-role cap", total)
	}
	if total, distinct := notified(bothBoardFan); total != 3 || distinct != 3 {
		t.Fatalf("two-board watcher got %d alerts (%d roles), want 3, each role once", total, distinct)
	}
	if total, _ := notified(otherFan); total != 0 {
		t.Fatalf("another employer's watcher got %d alerts", total)
	}
}
