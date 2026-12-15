package ingest

import (
	"context"
	"testing"
)

func TestTier1SelectionAgainstPostgres(t *testing.T) {
	_, pool := migratedTestDB(t)
	rows, err := pool.Query(context.Background(), tier1CompaniesQuery, Tier1PollInterval().Seconds())
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var id, provider, board string
		if err := rows.Scan(&id, &provider, &board); err != nil {
			t.Fatal(err)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
}
