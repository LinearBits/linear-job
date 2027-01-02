package privacy

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// The host checks the same shape at boot (profile.ValidateJobsPrivacyPlan) and
// against the live schema; these catch a bad rule before it reaches the host.

var (
	jobsTable  = regexp.MustCompile(`^` + jobcontract.JobsSchema + `\.[a-z_][a-z0-9_]*$`)
	jobsColumn = regexp.MustCompile(`^[a-z_][a-z0-9_]*$`)
	limitWord  = regexp.MustCompile(`(?i)\blimit\b`)
)

func TestLinkingThePackageRegistersThePlan(t *testing.T) {
	plan, ok := jobcontract.RegisteredPrivacyPlan()
	if !ok || plan.RevokeConnectedApps == nil {
		t.Fatalf("registered = %v, revoke set = %v", ok, plan.RevokeConnectedApps != nil)
	}
	if len(plan.ErasureRules) != len(Plan().ErasureRules) || len(plan.ExportQueries) != len(Plan().ExportQueries) {
		t.Fatal("registered plan differs from Plan()")
	}
}

func TestErasureRulesStayInTheJobsSchemaAndSayWhy(t *testing.T) {
	seen := map[string]bool{}
	for _, r := range Plan().ErasureRules {
		key := r.Table + "." + r.Column
		if !jobsTable.MatchString(r.Table) || !jobsColumn.MatchString(r.Column) {
			t.Errorf("%s is outside the %s schema", key, jobcontract.JobsSchema)
		}
		lockOnly := r.SQL == lockMemberOrganizationsSQL
		if seen[key] && !lockOnly {
			t.Errorf("%s has two rules", key)
		}
		seen[key] = seen[key] || !lockOnly
		switch r.Action {
		case jobcontract.ErasureDelete:
		case jobcontract.ErasureScrub, jobcontract.ErasureRetain:
			if strings.TrimSpace(r.Reason) == "" {
				t.Errorf("%s rule on %s needs a Reason", r.Action, key)
			}
		default:
			t.Errorf("%s has action %q", key, r.Action)
		}
		if r.SQL != "" && (!strings.Contains(r.SQL, "$1") || !strings.Contains(r.SQL, r.Table)) {
			t.Errorf("%s statement is not scoped to the profile in its own table", key)
		}
	}
}

func TestExportQueriesAreKeyedScopedAndWhole(t *testing.T) {
	keys := map[string]bool{}
	for _, q := range Plan().ExportQueries {
		if q.Key == "applicant_photo" && !strings.Contains(q.SQL, "coalesce(byte_size, octet_length(bytes))") {
			t.Errorf("applicant_photo export must read coalesce(byte_size, octet_length(bytes)): %s", q.SQL)
		}
		if q.Key == "" || keys[q.Key] {
			t.Errorf("export key %q is empty or repeated", q.Key)
		}
		keys[q.Key] = true
		if !jobsTable.MatchString(q.Table) || !strings.Contains(q.SQL, q.Table) || !strings.Contains(q.SQL, "$1") {
			t.Errorf("export %s must read its own %s table for the profile", q.Key, jobcontract.JobsSchema)
		}
		if limitWord.MatchString(q.SQL) {
			t.Errorf("export %s truncates with LIMIT", q.Key)
		}
	}
	for table, reason := range Plan().ExportExempt {
		if !jobsTable.MatchString(table) || strings.TrimSpace(reason) == "" {
			t.Errorf("export exemption %q needs a %s table and a reason", table, jobcontract.JobsSchema)
		}
	}
}

// Whatever erasure deletes is personal data the member could have asked for
// first, so it is exported or the plan says why not.
func TestEveryDeletedTableIsExportedOrExempt(t *testing.T) {
	plan := Plan()
	exported := map[string]bool{}
	for _, q := range plan.ExportQueries {
		exported[q.Table] = true
	}
	for _, r := range plan.ErasureRules {
		if r.Action != jobcontract.ErasureDelete || exported[r.Table] {
			continue
		}
		if _, ok := plan.ExportExempt[r.Table]; !ok {
			t.Errorf("%s is erased but neither exported nor exempt", r.Table)
		}
	}
}

func TestRetentionRulesAreBoundedByTheCutoff(t *testing.T) {
	for _, r := range Plan().Retention {
		if r.Name == "" || !jobsTable.MatchString(r.Table) || !strings.Contains(r.Where, "$1") || r.Window <= 0 {
			t.Errorf("retention rule %+v", r)
		}
	}
	cache := Plan().Retention[0]
	if cache.Name != "resume_ai_cache" || cache.Window != 14*24*time.Hour {
		t.Fatalf("résumé AI cache rule = %+v, want the 14-day expires_at window", cache)
	}
	hasInboundDeliveries := false
	for _, r := range Plan().Retention {
		if r.Name == "inbound_webhook_deliveries" && r.Table == "jobs.inbound_webhook_deliveries" && r.Window == 30*24*time.Hour {
			hasInboundDeliveries = true
		}
	}
	if !hasInboundDeliveries {
		t.Fatal("retention plan missing 30-day rule for jobs.inbound_webhook_deliveries")
	}
}

func TestLegacyArchiveStaysInTheJobsSchema(t *testing.T) {
	legacy := Plan().Legacy
	const legacySchema = "linear_job"
	legacyJobsTable := regexp.MustCompile(`^linear_job\.[a-z_][a-z0-9_]*$`)
	if !legacyJobsTable.MatchString(legacy.SchemaProbe) {
		t.Fatalf("schema probe %q", legacy.SchemaProbe)
	}
	for _, q := range legacy.ExportQueries {
		if q.Key == "" || !strings.Contains(q.SQL, "$1") || !strings.Contains(q.SQL, legacySchema+".") {
			t.Errorf("legacy export %s must read %s for the profile", q.Key, legacySchema)
		}
	}
	for _, stmt := range legacy.ErasureStatements {
		if !strings.Contains(stmt, "$1") || !strings.Contains(stmt, legacySchema+".") {
			t.Errorf("legacy erasure %q must be scoped to the profile in %s", stmt, legacySchema)
		}
	}
}

// erasureRule returns the rule that changes data, skipping the lock-only one.
func erasureRule(t *testing.T, table, column string) jobcontract.ErasureRule {
	t.Helper()
	for _, r := range Plan().ErasureRules {
		if r.Table == table && r.Column == column && r.SQL != lockMemberOrganizationsSQL {
			return r
		}
	}
	t.Fatalf("no erasure rule for %s.%s", table, column)
	return jobcontract.ErasureRule{}
}

func TestCandidateSubmissionsAreScrubbedNotRetained(t *testing.T) {
	r := erasureRule(t, "jobs.employer_application_submissions", "candidate_profile_id")
	if r.Action != jobcontract.ErasureScrub {
		t.Fatalf("action = %s, want scrub", r.Action)
	}
	for _, field := range []string{
		"resume_file = null", "resume_filename = ''", "resume_snapshot = '{}'",
		"contact_snapshot = '{}'", "answers_snapshot = '{}'", "cover_letter = ''",
		"resume_id = null", "resume_variant_id = null", "private_application_id = null",
		"set candidate_email = ''",
	} {
		if !strings.Contains(r.SQL, field) {
			t.Errorf("submission scrub does not set %s", field)
		}
	}
	if !strings.Contains(r.SQL, "where candidate_profile_id = $1") {
		t.Error("submission scrub is not scoped to the candidate")
	}
}

func TestMembershipErasureHandsSoleOwnershipOn(t *testing.T) {
	r := erasureRule(t, "jobs.employer_memberships", "profile_id")
	sql := r.SQL
	promote := strings.Index(sql, "set role = 'owner'")
	del := strings.Index(sql, "delete from jobs.employer_memberships where profile_id = $1")
	if promote < 0 || del < 0 || promote > del {
		t.Fatal("membership erasure must promote a successor before deleting the memberships")
	}
	for _, want := range []string{"role = 'owner' and m.status = 'active'", "h.status = 'active'", "membership.owner_succession"} {
		if !strings.Contains(sql, want) {
			t.Errorf("owner succession is missing %q", want)
		}
	}
}

func TestMembershipErasureLocksOrganisationsFirst(t *testing.T) {
	rules := Plan().ErasureRules
	lock, succession := -1, -1
	for i, r := range rules {
		switch r.SQL {
		case lockMemberOrganizationsSQL:
			lock = i
		case ownerSuccessionThenDeleteMembershipsSQL:
			succession = i
		}
	}
	if lock < 0 || lock+1 != succession {
		t.Fatalf("lock rule at %d must run immediately before owner succession at %d", lock, succession)
	}
	if rules[lock].Action != jobcontract.ErasureDelete || rules[succession].Action != rules[lock].Action {
		t.Fatal("both steps must classify membership erasure as deletion")
	}
	for _, want := range []string{"from jobs.employer_organizations o", "order by o.id", "for update of o"} {
		if !strings.Contains(lockMemberOrganizationsSQL, want) {
			t.Errorf("organisation lock is missing %q", want)
		}
	}
}

func TestErasureClosesPostingsOfAnOrganisationLeftWithoutMembers(t *testing.T) {
	sql := ownerSuccessionThenDeleteMembershipsSQL
	for _, want := range []string{
		"not exists (select 1 from heirs h",
		"set status = 'closed', closed_at = now(), version = p.version + 1",
		"p.status = 'published'",
		"set status = 'gone', hidden = true",
		"j.company_id = org.catalog_company_id",
		"'posting.close'",
	} {
		if !strings.Contains(sql, want) {
			t.Errorf("abandoned-organisation closure is missing %q", want)
		}
	}
	if strings.Index(sql, "closed as (") > strings.Index(sql, "delete from jobs.employer_memberships") {
		t.Error("postings must be closed before the memberships are deleted")
	}
}

// applicantProfileKept are the vault's columns erasure leaves as they are:
// the row's key and timestamps.
var applicantProfileKept = map[string]bool{"profile_id": true, "created_at": true, "updated_at": true}

func setsColumn(sql, column string) bool {
	return regexp.MustCompile(`\b` + regexp.QuoteMeta(column) + `\s*=`).MatchString(sql)
}

func TestApplicantProfileScrubClearsTheInboxAndEveryPersonalColumn(t *testing.T) {
	r := erasureRule(t, "jobs.jobtrace_applicant_profile", "profile_id")
	if r.Action != jobcontract.ErasureScrub || !strings.Contains(r.SQL, "where profile_id = $1") {
		t.Fatalf("applicant profile rule = %s, %q", r.Action, r.SQL)
	}
	for _, field := range []string{
		"apply_inbox_enabled = false", "apply_inbox_local_part = null", "apply_inbox_address = null",
		"extra = '{}'::jsonb", "salary_expectation = ''", "work_authorized = null",
		"needs_sponsorship = null", "willing_to_relocate = null", "current_salary = null",
		"full_name = ''", "email = ''", "date_of_birth = null", "race_ethnicity = ''",
	} {
		if !strings.Contains(r.SQL, field) {
			t.Errorf("applicant profile scrub does not set %s", field)
		}
	}
}

// Every column the schema gives the vault is cleared or knowingly kept, so a
// new column cannot slip past erasure. Reads the co-located jobs migrations.
func TestApplicantProfileScrubCoversTheSchema(t *testing.T) {
	migrations, _ := filepath.Glob(filepath.Join("..", "db", "migrations", "jobs", "*.sql"))
	if len(migrations) == 0 {
		t.Fatal("jobs migrations not found")
	}
	create := regexp.MustCompile(`(?is)create table jobs\.jobtrace_applicant_profile \((.*?)\n\);`)
	addColumn := regexp.MustCompile(`(?i)alter table (?:only )?jobs\.jobtrace_applicant_profile\s+add column (?:if not exists )?([a-z_][a-z0-9_]*)`)
	columns := map[string]bool{}
	for _, file := range migrations {
		body, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if m := create.FindSubmatch(body); m != nil {
			for _, line := range strings.Split(string(m[1]), "\n") {
				if fields := strings.Fields(line); len(fields) > 0 && !strings.EqualFold(fields[0], "constraint") {
					columns[fields[0]] = true
				}
			}
		}
		for _, m := range addColumn.FindAllSubmatch(body, -1) {
			columns[string(m[1])] = true
		}
	}
	if !columns["apply_inbox_local_part"] || !columns["extra"] {
		t.Fatalf("read columns %v, want the applicant profile table", columns)
	}
	scrub := erasureRule(t, "jobs.jobtrace_applicant_profile", "profile_id").SQL
	for column := range columns {
		if !applicantProfileKept[column] && !setsColumn(scrub, column) {
			t.Errorf("erasure leaves jobtrace_applicant_profile.%s in place", column)
		}
	}
}

// Plan() concatenates the seeker and employer lists for every erased account;
// the vault scrub and the alias registry belong to the candidate's own list.
func TestSeekerRulesScrubTheVaultAndDeleteTheAliases(t *testing.T) {
	want := map[string]jobcontract.ErasureAction{
		"jobs.jobtrace_applicant_profile":   jobcontract.ErasureScrub,
		"jobs.jobtrace_apply_inbox_aliases": jobcontract.ErasureDelete,
	}
	for _, r := range seekerErasureRules {
		if action, ok := want[r.Table]; ok && action == r.Action {
			delete(want, r.Table)
		}
	}
	if len(want) > 0 {
		t.Fatalf("seeker erasure is missing %v", want)
	}
	if got := len(Plan().ErasureRules); got != len(seekerErasureRules)+len(employerErasureRules) {
		t.Fatalf("plan has %d rules, want both lists", got)
	}
}

// The archive's schema is frozen, so its scrub may name only columns the
// archive has; its own export proves which those are.
func TestLegacyScrubClearsEveryApplicantColumnItExports(t *testing.T) {
	var exported string
	for _, q := range legacyArchive.ExportQueries {
		if q.Key == "applicant_profile" {
			exported = q.SQL
		}
	}
	list, _, ok := strings.Cut(strings.TrimPrefix(strings.TrimSpace(exported), "select"), "from")
	if !ok {
		t.Fatalf("legacy applicant export = %q", exported)
	}
	var scrub string
	for _, stmt := range legacyArchive.ErasureStatements {
		if strings.Contains(stmt, "update linear_job.jobtrace_applicant_profile") {
			scrub = stmt
		}
	}
	for _, column := range strings.Split(list, ",") {
		column = strings.TrimSpace(column)
		if !applicantProfileKept[column] && !setsColumn(scrub, column) {
			t.Errorf("legacy erasure leaves the exported %s in place", column)
		}
	}
}
