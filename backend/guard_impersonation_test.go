package jobhub

import "testing"

func TestMemberOnlyRefusal_CoversPrivateResumesApplyERPLinkAndNotes(t *testing.T) {
	blocked := []string{
		"GET /api/resumes/{id}/source",
		"GET /api/resumes/{id}/export",
		"POST /api/resumes/{id}/export-to-storage",
		"GET /api/resumes/{id}/variants/{variantID}/export",
		"POST /api/resumes/{id}/variants/{variantID}/export-to-storage",
		"POST /api/jobs/{id}/apply",
		"POST /api/jobs/jobs/{id}/apply",
		"PUT /api/jobs/employer/{orgId}/erp-link",
		"DELETE /api/jobs/employer/{orgId}/erp-link",
		"POST /api/jobs/employer/{orgId}/erp-link/sync",
		"GET /api/employer/organizations/{orgId}/applicants/{submissionId}/notes",
		"POST /api/employer/organizations/{orgId}/applicants/{submissionId}/notes",
		"GET /api/employer/organizations/{orgId}/applicants/{submissionId}/scorecards",
		"PUT /api/employer/organizations/{orgId}/applicants/{submissionId}/scorecards",
		"DELETE /api/employer/organizations/{orgId}/applicants/{submissionId}/scorecards/{scorecardId}",
		"GET /api/employer/organizations/{orgId}/hiring-insights",
	}
	for _, pattern := range blocked {
		if got := memberOnlyRefusal(pattern); got == "" {
			t.Errorf("memberOnlyRefusal(%q) = empty, want non-empty refusal", pattern)
		}
	}
	if got := memberOnlyRefusal("GET /api/jobs/employer/{orgId}/erp-link"); got != "" {
		t.Errorf("read-only erp-link status unexpectedly blocked: %q", got)
	}
}
