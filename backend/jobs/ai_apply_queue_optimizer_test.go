package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"
)

type queueOptimizerTestStore struct {
	*cockpitTestStore
	activeRuns    []AIApplyRun
	appsByID      []Application
	prioritizeErr error
}

func (s *queueOptimizerTestStore) ListAIApplyActiveRuns(_ context.Context, _ string, _ int) ([]AIApplyRun, error) {
	return slices.Clone(s.activeRuns), nil
}

func (s *queueOptimizerTestStore) ListApplicationsByIDs(_ context.Context, _ string, ids []string) ([]Application, error) {
	want := make(map[string]bool, len(ids))
	for _, id := range ids {
		want[id] = true
	}
	var out []Application
	for _, app := range s.appsByID {
		if want[app.ID] {
			out = append(out, app)
		}
	}
	return out, nil
}

func (s *queueOptimizerTestStore) PrioritizeAIApplyRun(ctx context.Context, profileID, runID string) (*AIApplyRun, error) {
	if s.prioritizeErr != nil {
		return nil, s.prioritizeErr
	}
	return s.cockpitTestStore.PrioritizeAIApplyRun(ctx, profileID, runID)
}

func TestHandleOptimizeAIApplyQueueAttachesFitsAndCountsOnlySuccessfulReorders(t *testing.T) {
	t.Parallel()
	const resumeID = "11111111-1111-1111-1111-111111111111"
	now := time.Now().UTC()

	store := &queueOptimizerTestStore{
		cockpitTestStore: newCockpitTestStore(),
		activeRuns: []AIApplyRun{
			{
				ID:            "run-low-fit",
				ApplicationID: "app-low-fit",
				Status:        aiRunQueued,
				ApplyURL:      "https://jobs.example.com/1",
				ATSProvider:   "workday",
				JobTitle:      "Office Manager",
				JobCompany:    "LowCo",
				QueuedAt:      now,
			},
			{
				ID:            "run-high-fit",
				ApplicationID: "app-high-fit",
				Status:        aiRunQueued,
				ApplyURL:      "https://boards.greenhouse.io/acme/jobs/1",
				ATSProvider:   "greenhouse",
				JobTitle:      "Go PostgreSQL Platform Engineer",
				JobCompany:    "HighCo",
				QueuedAt:      now,
			},
		},
		appsByID: []Application{
			{
				ID:                  "app-low-fit",
				JobTitle:            "Office Manager",
				JobCompany:          "LowCo",
				CapturedDescription: "Manage office calendar supplies travel scheduling and reception.",
				ResumeID:            strPtr(resumeID),
				CreatedAt:           now.Add(-72 * time.Hour),
			},
			{
				ID:                  "app-high-fit",
				JobTitle:            "Senior Backend Engineer (Go)",
				JobCompany:          "HighCo",
				CapturedDescription: "Requirements: 5+ years with Go, PostgreSQL and Kafka. Bachelor's degree in Computer Science. AWS certification preferred.",
				ResumeID:            strPtr(resumeID),
				CreatedAt:           now.Add(-2 * time.Hour),
			},
		},
	}
	resumes := &fakeExtensionResumeLookup{resumeID: resumeID, mapping: matcherTestMapping}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, resumes, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	// 1) Dry run (apply=false) must attach Application.Fit so strong fit boosts ranking & reasons.
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/optimize-queue", bytes.NewBufferString(`{"apply":false}`))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("dry run status = %d body=%s", rec.Code, rec.Body.String())
	}
	var dryResp OptimizeQueueResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &dryResp); err != nil {
		t.Fatalf("unmarshal dry run: %v", err)
	}
	if dryResp.TotalQueued != 2 || len(dryResp.RankedRuns) != 2 {
		t.Fatalf("unexpected dryResp: %+v", dryResp)
	}
	if dryResp.RankedRuns[0].RunID != "run-high-fit" {
		t.Fatalf("expected run-high-fit first, got %+v", dryResp.RankedRuns)
	}
	if !slices.Contains(dryResp.RankedRuns[0].Reasons, "Strong résumé fit") &&
		!slices.Contains(dryResp.RankedRuns[0].Reasons, "Good résumé fit") {
		t.Fatalf("expected résumé fit reason when Application.Fit is attached, got %+v", dryResp.RankedRuns[0].Reasons)
	}

	// 2) When PrioritizeAIApplyRun fails with apply=true, reordered must stay 0.
	store.prioritizeErr = errors.New("lock contention")
	failReq := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/optimize-queue", bytes.NewBufferString(`{"apply":true}`))
	failRec := httptest.NewRecorder()
	mux.ServeHTTP(failRec, failReq)
	if failRec.Code != http.StatusOK {
		t.Fatalf("apply-fail status = %d body=%s", failRec.Code, failRec.Body.String())
	}
	var failResp OptimizeQueueResponse
	if err := json.Unmarshal(failRec.Body.Bytes(), &failResp); err != nil {
		t.Fatalf("unmarshal failResp: %v", err)
	}
	if failResp.Reordered != 0 {
		t.Fatalf("reordered = %d when PrioritizeAIApplyRun failed, want 0", failResp.Reordered)
	}

	// 3) When PrioritizeAIApplyRun succeeds, changed positions increment reordered accurately.
	store.prioritizeErr = nil
	okReq := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/optimize-queue", bytes.NewBufferString(`{"apply":true}`))
	okRec := httptest.NewRecorder()
	mux.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("apply-ok status = %d body=%s", okRec.Code, okRec.Body.String())
	}
	var okResp OptimizeQueueResponse
	if err := json.Unmarshal(okRec.Body.Bytes(), &okResp); err != nil {
		t.Fatalf("unmarshal okResp: %v", err)
	}
	if okResp.Reordered != 2 {
		t.Fatalf("reordered = %d, want 2", okResp.Reordered)
	}
}
