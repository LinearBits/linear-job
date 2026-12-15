package jobs

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// boardMigration reads one of this phase's migrations from the
// linear-bits-oss checkout beside this repository.
func boardMigration(t *testing.T, name string) string {
	t.Helper()
	body, err := os.ReadFile(filepath.Join("..", "..", "..", "linear-bits-oss", "backend", "db", "migrations", name))
	if err != nil {
		t.Skipf("linear-bits-oss checkout not beside this repository (%v)", err)
	}
	return string(body)
}

var (
	sqlCommentRe    = regexp.MustCompile(`(?m)--.*$`)
	addConstraintRe = regexp.MustCompile(`(?is)ALTER TABLE\s+(\S+)\s+ADD CONSTRAINT\s+(\S+)\s+CHECK\s*\((.*?)\)\s*(NOT VALID)?\s*;`)
)

// The fit and ranking migration must not hold ACCESS EXCLUSIVE on the tables
// every board read joins while it rewrites or scans them: no backfill, checks
// added NOT VALID and validated in their own file, and the jobtrace_jobs
// index built in its own file.
func TestFitBoardMigrationKeepsLocksShort(t *testing.T) {
	main := sqlCommentRe.ReplaceAllString(boardMigration(t, "20261215004000_jobs_fit_board_ranking.sql"), "")
	if regexp.MustCompile(`(?i)\bUPDATE\s+linear_job\.`).MatchString(main) {
		t.Error("004000 backfills an existing table")
	}
	if regexp.MustCompile(`(?i)CREATE\s+INDEX[^;]*ON\s+linear_job\.jobtrace_jobs\b`).MatchString(main) {
		t.Error("004000 builds a jobtrace_jobs index alongside other work")
	}
	validate := boardMigration(t, "20261215004200_jobs_fit_board_ranking_validate.sql")
	checks := addConstraintRe.FindAllStringSubmatch(main, -1)
	if len(checks) < 2 {
		t.Fatalf("found %d checks in 004000", len(checks))
	}
	for _, m := range checks {
		if m[4] == "" && !strings.Contains(main, "CREATE TABLE IF NOT EXISTS "+m[1]) {
			t.Errorf("%s on %s is added valid", m[2], m[1])
		}
		if m[4] != "" && !strings.Contains(validate, "VALIDATE CONSTRAINT "+m[2]) {
			t.Errorf("%s is never validated", m[2])
		}
	}
	index := sqlCommentRe.ReplaceAllString(boardMigration(t, "20261215004300_jobs_match_candidates_index.sql"), "")
	if n := strings.Count(index, ";"); n != 1 || !strings.Contains(index, "jobtrace_jobs_match_candidates_idx") {
		t.Errorf("004300 holds %d statements, want the one index", n)
	}
}
