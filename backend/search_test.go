package jobhub

import (
	"strings"
	"testing"
)

func TestCareerSearchHitURLOpensTheHitItself(t *testing.T) {
	for _, tt := range []struct{ kind, id, title, want string }{
		{"resume", "r-1", "Backend CV", "/jobs/resumes?resume=r-1"},
		{"job_application", "a-1", "Engineer", "/jobs/pipeline?app=a-1"},
		{"company", "c-1", "Jane Street & Co", "/jobs/search?company=Jane+Street+%26+Co"},
		{"unknown", "x", "X", "/jobs"},
	} {
		if got := careerSearchHitURL(tt.kind, tt.id, tt.title); got != tt.want {
			t.Errorf("careerSearchHitURL(%q) = %q, want %q", tt.kind, got, tt.want)
		}
	}
}

func TestCareerSearchSQLFiltersExtensionAndInvisibleCompanies(t *testing.T) {
	idx := strings.Index(careerSearchSQL, "FROM linear_job.jobtrace_companies c, q")
	if idx < 0 {
		t.Fatalf("company branch missing from careerSearchSQL:\n%s", careerSearchSQL)
	}
	companyBranch := strings.Join(strings.Fields(careerSearchSQL[idx:]), " ")

	required := []string{
		`WHERE (lower(c.name) LIKE lower(q.pat) ESCAPE '\' OR lower(c.domain) LIKE lower(q.pat) ESCAPE '\')`,
		`AND c.ats_provider <> 'extension'`,
		`AND EXISTS ( SELECT 1 FROM linear_job.jobtrace_jobs j WHERE j.company_id = c.id AND NOT j.hidden AND j.status = 'active' AND (j.owner_profile_id IS NULL OR j.owner_profile_id = $1) )`,
	}
	for _, fragment := range required {
		if !strings.Contains(companyBranch, fragment) {
			t.Fatalf("company branch missing %q:\n%s", fragment, companyBranch)
		}
	}
}
