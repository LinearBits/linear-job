package privacy

import (
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// Role notes and the interview prep pad moved from the browser to the account
// (migration 20261215003100): erasure deletes them and the export carries them.
func TestDeviceNotesAreErasedAndExported(t *testing.T) {
	const table = "linear_job.jobtrace_device_notes"
	if r := erasureRule(t, table, "profile_id"); r.Action != jobcontract.ErasureDelete || r.SQL != "" {
		t.Fatalf("erasure rule = %+v, want a plain delete", r)
	}
	for _, q := range Plan().ExportQueries {
		if q.Table != table {
			continue
		}
		for _, column := range []string{"kind", "subject", "body", "updated_at"} {
			if !strings.Contains(q.SQL, column) {
				t.Errorf("export %s leaves out %s", q.Key, column)
			}
		}
		return
	}
	t.Fatalf("no export query reads %s", table)
}
