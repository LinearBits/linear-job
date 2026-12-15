package jobs

import (
	"context"
	"encoding/json"
	"testing"
)

type fakeIngestFitStore struct {
	Store
	fakeBoardScoreStore
	active      []fitResume
	unscoredFor []string
}

func (f *fakeIngestFitStore) ListActiveFitResumes(context.Context, int) ([]fitResume, error) {
	return f.active, nil
}

func (f *fakeIngestFitStore) ListActiveJobsForMatch(_ context.Context, _, unscoredFor string, _ int32) ([]JobMatchData, error) {
	f.unscoredFor = append(f.unscoredFor, unscoredFor)
	return f.jobs, nil
}

func (f *fakeIngestFitStore) UpsertMatchScore(ctx context.Context, resumeID, jobID string, m MatchResult) error {
	return f.fakeBoardScoreStore.UpsertMatchScore(ctx, resumeID, jobID, m)
}

type fitIngestResumes struct {
	ResumeSource
	mappings map[string]json.RawMessage
}

func (r fitIngestResumes) ResumeMappingForOwner(_ context.Context, resumeID, _ string) (json.RawMessage, bool, error) {
	m, ok := r.mappings[resumeID]
	return m, ok, nil
}

func TestScoreNewJobsForActiveResumesScoresUnscoredLexiconOnly(t *testing.T) {
	store := &fakeIngestFitStore{
		fakeBoardScoreStore: fakeBoardScoreStore{jobs: []JobMatchData{fitTestJob}},
		active: []fitResume{
			{ResumeID: testResumeID, ProfileID: testProfileID},
			{ResumeID: "44444444-4444-4444-4444-444444444444", ProfileID: testProfileID},
		},
	}
	resumes := fitIngestResumes{mappings: map[string]json.RawMessage{testResumeID: fitTestMapping(t)}}
	h := newTestHandler(store, nil, resumes, nil, nil, nil)
	gotResumes, gotJobs, err := h.ScoreNewJobsForActiveResumes(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if gotResumes != 1 || gotJobs != 1 {
		t.Fatalf("scored %d résumés, %d jobs", gotResumes, gotJobs)
	}
	if len(store.unscoredFor) != 1 || store.unscoredFor[0] != testResumeID {
		t.Fatalf("candidate query unscoredFor = %v", store.unscoredFor)
	}
	got := store.upserts[fitTestJob.ID]
	if got.ScorerVersion != scorerLexiconV1 || got.VectorScore != 0 || got.Score <= 0 {
		t.Fatalf("stored = %+v", got)
	}
}

func TestScoreNewJobsSkipsResumeWithBoardRescoreRunning(t *testing.T) {
	store := &fakeIngestFitStore{
		fakeBoardScoreStore: fakeBoardScoreStore{jobs: []JobMatchData{fitTestJob}},
		active:              []fitResume{{ResumeID: testResumeID, ProfileID: testProfileID}},
	}
	resumes := fitIngestResumes{mappings: map[string]json.RawMessage{testResumeID: fitTestMapping(t)}}
	h := newTestHandler(store, nil, resumes, nil, nil, nil)
	_, cancel := context.WithCancel(context.Background())
	defer cancel()
	token := boardScoreRuns.start(testResumeID, cancel)
	defer boardScoreRuns.finish(testResumeID, token)
	if _, jobs, err := h.ScoreNewJobsForActiveResumes(context.Background()); err != nil || jobs != 0 {
		t.Fatalf("jobs = %d, err = %v", jobs, err)
	}
}
