package jobs

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func (r *Repository) MatchVectorScores(ctx context.Context, resumeID string, jobIDs []string) (map[string]int, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return nil, err
	}
	ids, err := database.ParseUUIDs(jobIDs)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobtraceMatchVectorScores(ctx, postgres.ListJobtraceMatchVectorScoresParams{ResumeID: rid, JobIds: ids})
	if err != nil {
		return nil, err
	}
	out := make(map[string]int, len(rows))
	for _, row := range rows {
		out[row.JobID] = int(row.VectorScore)
	}
	return out, nil
}

var _ fitVectorStore = (*Repository)(nil)

// matchCoverageStore counts "scored N of M" for a résumé.
type matchCoverageStore interface {
	MatchCoverage(ctx context.Context, resumeID, ownerProfileID string) (MatchCoverage, error)
}

func (r *Repository) MatchCoverage(ctx context.Context, resumeID, ownerProfileID string) (MatchCoverage, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return MatchCoverage{}, err
	}
	owner, err := optionalProfileUUID(ownerProfileID)
	if err != nil {
		return MatchCoverage{}, err
	}
	row, err := r.db.Q.CountJobtraceMatchCoverage(ctx, postgres.CountJobtraceMatchCoverageParams{ResumeID: rid, OwnerProfileID: owner})
	if err != nil {
		return MatchCoverage{}, err
	}
	return MatchCoverage{ResumeID: resumeID, Scored: row.Scored, Total: row.Total}, nil
}

var _ matchCoverageStore = (*Repository)(nil)

// fitResume is a résumé scored on ingest and the profile that owns it.
type fitResume struct {
	ResumeID  string
	ProfileID string
}

// ingestFitStore is the DB surface score-on-ingest needs.
type ingestFitStore interface {
	boardScoreStore
	ListActiveFitResumes(ctx context.Context, limit int) ([]fitResume, error)
}

func (r *Repository) ListActiveFitResumes(ctx context.Context, limit int) ([]fitResume, error) {
	rows, err := r.db.Q.ListActiveFitResumes(ctx, int32(limit))
	if err != nil {
		return nil, err
	}
	out := make([]fitResume, len(rows))
	for i, row := range rows {
		out[i] = fitResume{ResumeID: row.ResumeID, ProfileID: row.ProfileID}
	}
	return out, nil
}

var _ ingestFitStore = (*Repository)(nil)

// fitActivityStore records that a résumé was used on the board.
type fitActivityStore interface {
	TouchFitResumeActivity(ctx context.Context, resumeID, profileID string) error
}

func (r *Repository) TouchFitResumeActivity(ctx context.Context, resumeID, profileID string) error {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	return r.db.Q.TouchJobtraceFitResumeActivity(ctx, postgres.TouchJobtraceFitResumeActivityParams{ResumeID: rid, ProfileID: pid})
}

var _ fitActivityStore = (*Repository)(nil)
