package privacy

import (
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestPrivateFollowUpsAreErasedAndStayOutOfAccountExports(t *testing.T) {
	const table = "linear_job.private_follow_ups"
	if r := erasureRule(t, table, "profile_id"); r.Action != jobcontract.ErasureDelete || r.SQL != "" {
		t.Errorf("private tracker erasure rule = %+v, want a plain delete", r)
	}
	plan := Plan()
	if plan.ExportExempt[table] == "" {
		t.Error("missing private tracker export exemption")
	}
	for _, q := range plan.ExportQueries {
		if q.Table == table || strings.Contains(strings.ToLower(q.SQL), table) {
			t.Fatalf("private tracker included in %s", q.Key)
		}
	}
}

func TestJobReportsErasedByReporter(t *testing.T) {
	if rule := erasureRule(t, "linear_job.jobtrace_job_reports", "profile_id"); rule.Action != jobcontract.ErasureDelete || rule.SQL != "" {
		t.Errorf("job reports erasure = %+v, want a plain delete", rule)
	}
}

// Pairing codes (20261215001000), the AI Apply screenshot ledger
// (20261215002400) and fit-scoring activity (20261215004000) hold a member's
// id: erasure deletes them, and the export leaves them out with a reason.
func TestJobsMachineryTablesAreErasedAndExempt(t *testing.T) {
	plan := Plan()
	for _, table := range []string{
		"linear_job.jobtrace_extension_pairing_codes",
		"linear_job.jobtrace_ai_apply_screenshot_objects",
		"linear_job.jobtrace_fit_resume_activity",
	} {
		if r := erasureRule(t, table, "profile_id"); r.Action != jobcontract.ErasureDelete || r.SQL != "" {
			t.Errorf("%s erasure rule = %+v, want a plain delete", table, r)
		}
		if plan.ExportExempt[table] == "" {
			t.Errorf("%s has no export exemption", table)
		}
	}
}
