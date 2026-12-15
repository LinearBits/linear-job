package privacy

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// Every export query runs against the migrated schema, so a renamed or
// dropped column fails here rather than in a member's account export.
func TestEveryExportQueryRunsAgainstTheSchema(t *testing.T) {
	pool := openPrivacyTestPool(t)
	ctx := context.Background()
	profile := uuid.New()
	for _, query := range exportQueries {
		rows, err := pool.Query(ctx, query.SQL, profile)
		if err != nil {
			t.Errorf("%s: %v", query.Key, err)
			continue
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			t.Errorf("%s: %v", query.Key, err)
		}
	}
}
