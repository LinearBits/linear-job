package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type pipelineFeatureTestStore struct {
	fakeStore
	apps    map[string]Application
	stats   []CompanyOpeningStats
	listErr error
	featurePipelineStore
	events []ApplicationEventDTO
}

func (s *pipelineFeatureTestStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	app, ok := s.apps[id]
	if !ok {
		return nil, nil
	}
	return &app, nil
}

func (s *pipelineFeatureTestStore) InsertApplicationEvent(
	_ context.Context, _, _, kind, from, to, note string, _ *time.Time,
) (ApplicationEventDTO, error) {
	event := ApplicationEventDTO{Kind: kind, FromStatus: from, ToStatus: to, Note: note}
	s.events = append(s.events, event)
	return event, nil
}

func (s *pipelineFeatureTestStore) ListApplicationsByIDs(_ context.Context, _ string, ids []string) ([]Application, error) {
	if s.listErr != nil {
		return nil, s.listErr
	}
	out := []Application{}
	for _, id := range ids {
		if a, ok := s.apps[id]; ok {
			out = append(out, a)
		}
	}
	return out, nil
}

func (s *pipelineFeatureTestStore) ExportApplications(_ context.Context, _, _ string, _ int) ([]Application, error) {
	out := make([]Application, 0, len(s.apps))
	for _, a := range s.apps {
		out = append(out, a)
	}
	return out, nil
}

func (s *pipelineFeatureTestStore) UpdateApplication(_ context.Context, id, _ string, upd ApplicationUpdate) (*Application, error) {
	a, ok := s.apps[id]
	if !ok {
		return nil, nil
	}
	if upd.Status != nil {
		a.Status = *upd.Status
	}
	if upd.SetTags {
		a.Tags = upd.Tags
	}
	if upd.Priority != nil {
		a.Priority = *upd.Priority
	}
	if upd.SnoozedUntil != nil {
		a.SnoozedUntil = upd.SnoozedUntil
	}
	if upd.NextFollowUpAt != nil {
		a.NextFollowUpAt = upd.NextFollowUpAt
	}
	s.apps[id] = a
	return &a, nil
}

func (s *pipelineFeatureTestStore) GetApplyPreferences(_ context.Context, _ string) (ApplyPreferences, error) {
	return ApplyPreferences{WeeklyGoal: 12}, nil
}

func TestBulkStageMoves(t *testing.T) {
	t.Parallel()
	const ready = "11111111-1111-1111-1111-111111111111"
	const pending = "22222222-2222-2222-2222-222222222222"
	for _, tc := range []struct {
		name    string
		listErr error
		status  int
	}{
		{name: "tentative row stays pending", status: http.StatusOK},
		{name: "read failure stops the batch", listErr: errors.New("read failed"), status: http.StatusInternalServerError},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			store := &pipelineFeatureTestStore{listErr: tc.listErr, apps: map[string]Application{
				ready:   {ID: ready, Status: "applied"},
				pending: {ID: pending, Status: "tentative"},
			}}
			h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
			body := bytes.NewBufferString(`{"applicationIds":["` + pending + `","` + ready + `"],"action":"move_status","status":"interviewing"}`)
			rec := httptest.NewRecorder()
			h.handleBulkApplications(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/applications/bulk", body))
			if rec.Code != tc.status {
				t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
			}
			if store.apps[pending].Status != "tentative" {
				t.Fatal("moved a forwarded entry without review")
			}
			if tc.listErr != nil {
				if store.apps[ready].Status != "applied" || len(store.events) != 0 {
					t.Fatal("wrote a change after the batch read failed")
				}
				return
			}
			var result BulkApplicationResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if result.UpdatedCount != 1 || result.SkippedCount != 1 || len(result.Failures) != 1 ||
				result.Failures[0].ID != pending || store.apps[ready].Status != "interviewing" {
				t.Fatalf("unexpected partial update: %+v", result)
			}
			if len(store.events) != 1 || store.events[0].FromStatus != "applied" ||
				store.events[0].Note != movedStageNote("interviewing") {
				t.Fatalf("unexpected stage events: %+v", store.events)
			}
		})
	}
}

func TestPipelineBulkHealthAndForecast(t *testing.T) {
	t.Parallel()
	now := time.Now().UTC()
	staleApplied := now.AddDate(0, 0, -32)
	recentApplied := now.AddDate(0, 0, -3)
	id1 := "11111111-1111-1111-1111-111111111111"
	id2 := "22222222-2222-2222-2222-222222222222"
	store := &pipelineFeatureTestStore{
		apps: map[string]Application{
			id1: {ID: id1, JobTitle: "Staff Go Engineer", JobCompany: "GhostCorp", Status: "applied", AppliedAt: &staleApplied, CreatedAt: staleApplied, UpdatedAt: staleApplied},
			id2: {ID: id2, JobTitle: "Backend Engineer", JobCompany: "FastCorp", Status: "interviewing", AppliedAt: &recentApplied, CreatedAt: recentApplied, UpdatedAt: recentApplied},
		},
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.registerElasticModules(mux)

	// 1. Bulk add tag.
	bulkBody := bytes.NewBufferString(`{"applicationIds":["` + id1 + `","` + id2 + `"],"action":"add_tag","tag":"priority-q1"}`)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/applications/bulk", bulkBody))
	if rec.Code != http.StatusOK {
		t.Fatalf("bulk status = %d body=%s", rec.Code, rec.Body.String())
	}
	var bulkResp BulkApplicationResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &bulkResp)
	if bulkResp.UpdatedCount != 2 {
		t.Fatalf("expected 2 updated, got %+v", bulkResp)
	}

	// 2. Application health flags GhostCorp as ghost_likely and FastCorp as healthy.
	rec2 := httptest.NewRecorder()
	mux.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/api/jobs/applications/health", nil))
	if rec2.Code != http.StatusOK {
		t.Fatalf("health status = %d body=%s", rec2.Code, rec2.Body.String())
	}
	var health ApplicationHealthSummary
	_ = json.Unmarshal(rec2.Body.Bytes(), &health)
	if health.GhostLikelyCount != 1 || health.HealthyCount != 1 || len(health.Items) != 2 || health.Items[0].ApplicationID != id1 {
		t.Fatalf("unexpected health summary: %+v", health)
	}

	// 3. Pipeline forecast returns projections.
	rec3 := httptest.NewRecorder()
	mux.ServeHTTP(rec3, httptest.NewRequest(http.MethodGet, "/api/jobs/analytics/forecast?windowDays=60", nil))
	if rec3.Code != http.StatusOK {
		t.Fatalf("forecast status = %d body=%s", rec3.Code, rec3.Body.String())
	}
	var fc PipelineForecast
	_ = json.Unmarshal(rec3.Body.Bytes(), &fc)
	if fc.ActiveInterviewing != 1 || fc.EstimatedWeeksToOffer == nil || *fc.EstimatedWeeksToOffer <= 0 {
		t.Fatalf("unexpected forecast: %+v", fc)
	}
}

func TestJDAnalyzerAndRadarInsights(t *testing.T) {
	t.Parallel()
	h := newTestHandler(&fakeStore{}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.registerElasticModules(mux)

	body := bytes.NewBufferString(`{"title":"Senior Distributed Systems Engineer","company":"Stripe","url":"https://boards.greenhouse.io/stripe/jobs/123","description":"We are hiring a Senior Go and PostgreSQL engineer on Kubernetes. Compensation range: $185,000 - $230,000 USD. Visa sponsorship is available. Remote work across US timezones."}`)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/analyze-jd", body))
	if rec.Code != http.StatusOK {
		t.Fatalf("analyze-jd status = %d body=%s", rec.Code, rec.Body.String())
	}
	var jd JDAnalysisResult
	_ = json.Unmarshal(rec.Body.Bytes(), &jd)
	if jd.ATS.ID != "greenhouse" || !jd.Compensation.Disclosed || *jd.Compensation.Min != 185000 || jd.Sponsorship != "yes" || len(jd.Skills) == 0 {
		t.Fatalf("unexpected JD analysis: %+v", jd)
	}

	open1, new1, rem1 := 25, 8, 15
	insights := computeRadarInsightsInternal(
		[]CompanyOpeningStats{{Slug: "acme-cloud", OpenRoles: &open1, NewRoles: &new1, RemoteRoles: &rem1}},
		map[string]int{normalizeEmployerKey("acme cloud"): 2},
		func(string) (int, int, bool) { return 1, 1, false },
	)
	if len(insights) != 1 || !insights[0].IsHiringSurge || insights[0].WarmContactCount != 2 || insights[0].RemoteRatioPct != 60 {
		t.Fatalf("unexpected radar insights: %+v", insights)
	}
}
