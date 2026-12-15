package jobs

import "testing"

func TestSkillsForJobExtractsLexiconAndTags(t *testing.T) {
	got := SkillsForJob(
		"Senior Go Engineer",
		"Platform",
		"Build services in Kubernetes and PostgreSQL. Experience with React is a plus.",
		[]string{"aws", "typescript"},
	)
	want := map[string]bool{
		"go": true, "kubernetes": true, "postgresql": true, "react": true,
		"aws": true, "typescript": true,
	}
	for skill := range want {
		found := false
		for _, g := range got {
			if g == skill {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("missing skill %q in %v", skill, got)
		}
	}
}
