package jobhub

import "testing"

func TestCareerSearchHitURLOpensTheHitItself(t *testing.T) {
	for _, tt := range []struct{ kind, id, title, want string }{
		{"resume", "r-1", "Backend CV", "/jobs/resumes?resume=r-1"},
		{"job_application", "a-1", "Engineer", "/jobs/pipeline?app=a-1"},
		{"company", "c-1", "Jane Street & Co", "/jobs/companies?q=Jane+Street+%26+Co"},
		{"unknown", "x", "X", "/jobs"},
	} {
		if got := careerSearchHitURL(tt.kind, tt.id, tt.title); got != tt.want {
			t.Errorf("careerSearchHitURL(%q) = %q, want %q", tt.kind, got, tt.want)
		}
	}
}
