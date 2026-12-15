package postgres

import (
	"context"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestGhostScoreBatchAvoidsUnchangedRowVersions(t *testing.T) {
	dsn := os.Getenv("JOBTRACE_WRITE_COST_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("JOBTRACE_WRITE_COST_TEST_DATABASE_URL is required")
	}
	u, err := url.Parse(dsn)
	if err != nil || (u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost") ||
		!strings.HasPrefix(u.Path, "/linear_pad_cost_test_") {
		t.Fatal("requires an isolated local linear_pad_cost_test_ database")
	}
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	tx, err := conn.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
create schema linear_job;
create table linear_job.jobtrace_jobs (id uuid primary key, ghost_score int not null);
insert into linear_job.jobtrace_jobs values
('d4000000-0000-4000-8000-000000000001', 40),
('d4000000-0000-4000-8000-000000000002', 20);`); err != nil {
		t.Fatal(err)
	}
	ids := make([]pgtype.UUID, 2)
	for i, id := range []string{"d4000000-0000-4000-8000-000000000001", "d4000000-0000-4000-8000-000000000002"} {
		if err := ids[i].Scan(id); err != nil {
			t.Fatal(err)
		}
	}
	type row struct {
		version string
		score   int
	}
	read := func() []row {
		t.Helper()
		rows, err := tx.Query(ctx, `select ctid::text, ghost_score from linear_job.jobtrace_jobs order by id`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var result []row
		for rows.Next() {
			var r row
			if err := rows.Scan(&r.version, &r.score); err != nil {
				t.Fatal(err)
			}
			result = append(result, r)
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		if len(result) != 2 {
			t.Fatalf("got %d rows, want 2", len(result))
		}
		return result
	}
	before := read()
	q := New(tx)
	params := UpdateJobtraceJobGhostScoresParams{Column1: ids, Column2: []int32{40, 60}}
	if err := q.UpdateJobtraceJobGhostScores(ctx, params); err != nil {
		t.Fatal(err)
	}
	after := read()
	if after[0] != before[0] {
		t.Fatal("unchanged score created a new row version")
	}
	if after[1].score != 60 || after[1].version == before[1].version {
		t.Fatal("changed score was not written")
	}
	if err := q.UpdateJobtraceJobGhostScores(ctx, params); err != nil {
		t.Fatal(err)
	}
	repeated := read()
	if repeated[0] != after[0] || repeated[1] != after[1] {
		t.Fatal("repeated scores created new row versions")
	}
}
