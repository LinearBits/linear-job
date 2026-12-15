package jobs

import (
	"context"
	"slices"
	"testing"
)

// A board rescore writes its scores in batches: every pair lands, a job deleted
// since scoring is skipped instead of failing the batch, and a rescore
// overwrites in place exactly like the one-row upsert.
func TestUpsertMatchScoresBatchIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	c := seedReviewFixesCatalog(t, ctx, db)
	const resumeID = "e7400000-0000-4000-8000-0000000000c1"
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.resumes (id, owner_profile_id, title) values ($1::uuid, $2::uuid, 'Batch résumé')`, resumeID, c.ownerID); err != nil {
		t.Fatal(err)
	}
	scores := map[string]MatchResult{
		c.publicJob:                            {Score: 140, SkillScore: 70, Verdict: "Strong match", Confidence: "high", RequirementCount: 3, MatchedSkills: []string{"go", "sql"}},
		c.londonJob:                            {Score: 40, Verdict: "Weak match", MissingSkills: []string{"rust"}},
		"e7300000-0000-4000-8000-0000000000ff": {Score: 90},
	}
	failed, err := repo.UpsertMatchScores(ctx, resumeID, scores)
	if err != nil || failed != 0 {
		t.Fatalf("UpsertMatchScores = (%d, %v), want every live pair written", failed, err)
	}
	read := func(jobID string) (int, string, []string, []string) {
		t.Helper()
		var score int
		var verdict string
		var matched, missing []string
		if err := db.Pool().QueryRow(ctx, `select score, verdict, matched_skills, missing_skills from linear_job.jobtrace_match_scores where resume_id = $1::uuid and job_id = $2::uuid`, resumeID, jobID).Scan(&score, &verdict, &matched, &missing); err != nil {
			t.Fatalf("read %s: %v", jobID, err)
		}
		return score, verdict, matched, missing
	}
	if score, verdict, matched, _ := read(c.publicJob); score != 100 || verdict != "Strong match" || !slices.Equal(matched, []string{"go", "sql"}) {
		t.Fatalf("public job score = %d %q %v, want clamped 100, the verdict and skills", score, verdict, matched)
	}
	if _, _, _, missing := read(c.londonJob); !slices.Equal(missing, []string{"rust"}) {
		t.Fatalf("missing skills = %v", missing)
	}
	if n, err := repo.CountMatchScoresForResume(ctx, resumeID); err != nil || n != 2 {
		t.Fatalf("stored scores = %d, %v; want 2", n, err)
	}
	if _, err := repo.UpsertMatchScores(ctx, resumeID, map[string]MatchResult{c.publicJob: {Score: 55, Verdict: "Partial match"}}); err != nil {
		t.Fatal(err)
	}
	if score, verdict, matched, _ := read(c.publicJob); score != 55 || verdict != "Partial match" || len(matched) != 0 {
		t.Fatalf("rescored = %d %q %v, want the rescore to overwrite", score, verdict, matched)
	}
}
