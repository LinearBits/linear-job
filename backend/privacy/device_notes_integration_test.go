//go:build integration

package privacy

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// The device-notes export returns the member's notes, and the erasure rule's
// delete leaves none behind while another member's stay.
func TestDeviceNotesExportAndErasureAgainstTheSchema(t *testing.T) {
	pool := openPrivacyTestPool(t)
	ctx := context.Background()
	member, other := uuid.NewString(), uuid.NewString()
	job := uuid.NewString()
	for _, id := range []string{member, other} {
		if _, err := pool.Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `delete from public.profiles where id = $1::uuid`, id) })
		if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_device_notes (profile_id, kind, subject, body) values
  ($1::uuid, 'role_note', $2, '{"text":"Ask about on-call"}'::jsonb),
  ($1::uuid, 'interview_pad', '', '{"mode":"debrief","confidence":3}'::jsonb)`, id, job); err != nil {
			t.Fatal(err)
		}
	}

	var export string
	for _, q := range exportQueries {
		if q.Table == "linear_job.jobtrace_device_notes" {
			export = q.SQL
		}
	}
	rows, err := pool.Query(ctx, export, member)
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[string]bool{}
	for rows.Next() {
		values, err := rows.Values()
		if err != nil {
			t.Fatal(err)
		}
		kinds[values[0].(string)] = true
	}
	rows.Close()
	if !kinds["role_note"] || !kinds["interview_pad"] || len(kinds) != 2 {
		t.Fatalf("exported kinds = %v", kinds)
	}

	rule := erasureRule(t, "linear_job.jobtrace_device_notes", "profile_id")
	if _, err := pool.Exec(ctx, `delete from `+rule.Table+` where `+rule.Column+` = $1`, member); err != nil {
		t.Fatal(err)
	}
	var left, kept int
	if err := pool.QueryRow(ctx, `select count(*) filter (where profile_id = $1::uuid), count(*) filter (where profile_id = $2::uuid)
from linear_job.jobtrace_device_notes`, member, other).Scan(&left, &kept); err != nil {
		t.Fatal(err)
	}
	if left != 0 || kept != 2 {
		t.Fatalf("after erasure: member has %d notes, other member %d", left, kept)
	}
}
