package jobs

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

var matcherTestMapping = json.RawMessage(`{
  "summary": "Backend engineer building Go and PostgreSQL services on AWS.",
  "skills": [{"name": "Go", "tags": ["gRPC"]}, {"name": "PostgreSQL"}, {"name": "Databricks"}, {"name": "Team leadership and mentoring"}],
  "experience": [{"company": "Acme", "role": "Senior Backend Engineer", "bullets": [{"text": "Built Kafka pipelines in Go on Kubernetes"}]}],
  "projects": [{"name": "Ledger", "tags": ["rust"], "bullets": [{"text": "Wrote a Rust ledger with Redis caching"}]}],
  "education": [{"school": "State", "degree": "BSc Computer Science"}],
  "certifications": [{"name": "AWS Solutions Architect", "issuer": "Amazon"}]
}`)

var matcherTestJobs = []JobMatchData{
	{ID: "a", Title: "Senior Backend Engineer (Go)", Department: "Platform", Description: "Requirements: 5+ years with Go, PostgreSQL and Kafka. Bachelor's degree in Computer Science. AWS certification preferred."},
	{ID: "b", Title: "Frontend Developer", Description: "React, TypeScript and CSS. Experience with Next.js."},
	{ID: "c", Title: "Data Engineer", Department: "Data", Description: "Spark, Databricks, Python and SQL on AWS."},
	{ID: "d", Title: "Office Manager", Description: "Keep the office running."},
}

// The shared matcher derives the résumé side once; every job must score
// exactly as the per-job path that re-derived it did.
func TestResumeMatcherMatchesPerJobEvaluation(t *testing.T) {
	matcher := newResumeMatcher(matcherTestMapping)
	for _, job := range matcherTestJobs {
		skills := resumeSkillSet(matcherTestMapping)
		want := scoreJobMatch(skills, job)
		want.ResumeOnlySkills = resumeOnlySkills(skills, resumeDeclaredSkills(matcherTestMapping), jobSkillSet(want))
		want.Requirements = buildRequirementVerdicts(resumeCorpus(matcherTestMapping), extractJobRequirements(job.Description))
		want = withRoleAlignment(want, resumeRoleTerms(matcherTestMapping), job)
		if got := matcher.evaluate(job); !reflect.DeepEqual(got, want) {
			t.Fatalf("job %s: shared matcher = %+v, want %+v", job.ID, got, want)
		}
		if got := evaluateJobMatch(matcherTestMapping, job); !reflect.DeepEqual(got, want) {
			t.Fatalf("job %s: evaluateJobMatch drifted from the per-job path", job.ID)
		}
	}
}

func BenchmarkBoardScoreResumeSide(b *testing.B) {
	jobs := make([]JobMatchData, 0, 400)
	for i := 0; i < 100; i++ {
		for _, job := range matcherTestJobs {
			job.ID = fmt.Sprintf("%s-%d", job.ID, i)
			job.Description = strings.Repeat(job.Description+" ", 3)
			jobs = append(jobs, job)
		}
	}
	b.Run("per-job", func(b *testing.B) {
		for range b.N {
			for _, job := range jobs {
				_ = evaluateJobMatch(matcherTestMapping, job)
			}
		}
	})
	b.Run("shared", func(b *testing.B) {
		for range b.N {
			matcher := newResumeMatcher(matcherTestMapping)
			for _, job := range jobs {
				_ = matcher.evaluate(job)
			}
		}
	})
}
