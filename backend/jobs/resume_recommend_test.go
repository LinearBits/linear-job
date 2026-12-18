package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

type batchRecommendResumeRow struct {
	id       string
	title    string
	filename string
	mapping  json.RawMessage
}

type batchRecommendResumeSource struct {
	*stubResumeSource
	rows                 []batchRecommendResumeRow
	batchCalls           int
	catalogCalls         int
	mappingForOwnerCalls int
}

func (s *batchRecommendResumeSource) ListResumeMappingsForOwner(_ context.Context, _ string) ([]string, []string, []string, []json.RawMessage, error) {
	s.batchCalls++
	ids := make([]string, len(s.rows))
	titles := make([]string, len(s.rows))
	filenames := make([]string, len(s.rows))
	mappings := make([]json.RawMessage, len(s.rows))
	for i, r := range s.rows {
		ids[i] = r.id
		titles[i] = r.title
		filenames[i] = r.filename
		mappings[i] = r.mapping
	}
	return ids, titles, filenames, mappings, nil
}

func (s *batchRecommendResumeSource) ExtensionResumeCatalog(_ context.Context, _ string) (json.RawMessage, error) {
	s.catalogCalls++
	items := make([]catalogResumeEntry, len(s.rows))
	for i, r := range s.rows {
		items[i] = catalogResumeEntry{ID: r.id, Title: r.title, OriginalFilename: r.filename}
	}
	return json.Marshal(items)
}

func (s *batchRecommendResumeSource) ResumeVariantMappingForOwner(context.Context, string, string) (json.RawMessage, bool, error) {
	return nil, false, nil
}

func (s *batchRecommendResumeSource) ResumeMappingForOwner(_ context.Context, id, _ string) (json.RawMessage, bool, error) {
	s.mappingForOwnerCalls++
	for _, r := range s.rows {
		if r.id == id {
			return r.mapping, true, nil
		}
	}
	return nil, false, nil
}

type catalogOnlyRecommendSource struct {
	*stubResumeSource
	rows                 []batchRecommendResumeRow
	catalogCalls         int
	mappingForOwnerCalls int
}

func (s *catalogOnlyRecommendSource) ExtensionResumeCatalog(_ context.Context, _ string) (json.RawMessage, error) {
	s.catalogCalls++
	items := make([]catalogResumeEntry, len(s.rows))
	for i, r := range s.rows {
		items[i] = catalogResumeEntry{ID: r.id, Title: r.title, OriginalFilename: r.filename}
	}
	return json.Marshal(items)
}

func (s *catalogOnlyRecommendSource) ResumeVariantMappingForOwner(context.Context, string, string) (json.RawMessage, bool, error) {
	return nil, false, nil
}

func (s *catalogOnlyRecommendSource) ResumeMappingForOwner(_ context.Context, id, _ string) (json.RawMessage, bool, error) {
	s.mappingForOwnerCalls++
	for _, r := range s.rows {
		if r.id == id {
			return r.mapping, true, nil
		}
	}
	return nil, false, nil
}

type baseOnlyRecommendSource struct {
	*stubResumeSource
	mapping json.RawMessage
}

func (s *baseOnlyRecommendSource) ResumeMappingForOwner(_ context.Context, id, _ string) (json.RawMessage, bool, error) {
	if id == s.latestID {
		return s.mapping, true, nil
	}
	return nil, false, nil
}

type autofixBatchTestStore struct {
	*featureTestStore
	roleStore

	apps                     []Application
	jobsByID                 map[string]JobMatchData
	roles                    []SearchRole
	listAppsByIDsCalls       int
	getAppCalls              int
	listJobsForMatchCalls    int
	getJobCalls              int
	getApplicantProfileCalls int
	listSearchRolesCalls     int
	updates                  map[string]string
}

func (s *autofixBatchTestStore) ListApplicationsByIDs(_ context.Context, _ string, ids []string) ([]Application, error) {
	s.listAppsByIDsCalls++
	want := make(map[string]bool, len(ids))
	for _, id := range ids {
		want[id] = true
	}
	out := make([]Application, 0, len(ids))
	for _, app := range s.apps {
		if want[app.ID] {
			out = append(out, app)
		}
	}
	return out, nil
}

func (s *autofixBatchTestStore) GetApplication(_ context.Context, _, _ string) (*Application, error) {
	s.getAppCalls++
	return nil, nil
}

func (s *autofixBatchTestStore) ListJobsForMatchForOwner(_ context.Context, ids []string, _ string) ([]JobMatchData, error) {
	s.listJobsForMatchCalls++
	out := make([]JobMatchData, 0, len(ids))
	for _, id := range ids {
		if j, ok := s.jobsByID[id]; ok {
			out = append(out, j)
		}
	}
	return out, nil
}

func (s *autofixBatchTestStore) GetJob(_ context.Context, _ string) (*JobDetail, error) {
	s.getJobCalls++
	return nil, nil
}

func (s *autofixBatchTestStore) GetApplicantProfile(_ context.Context, _ string) (*ApplicantProfile, error) {
	s.getApplicantProfileCalls++
	return s.profile, nil
}

func (s *autofixBatchTestStore) ListSearchRoles(_ context.Context, _ string) ([]SearchRole, error) {
	s.listSearchRolesCalls++
	return s.roles, nil
}

func (s *autofixBatchTestStore) UpdateApplication(_ context.Context, id, _ string, upd ApplicationUpdate) (*Application, error) {
	if s.updates == nil {
		s.updates = make(map[string]string)
	}
	if upd.SetResume && upd.ResumeID != nil {
		s.updates[id] = *upd.ResumeID
	}
	return &Application{ID: id, ResumeID: upd.ResumeID}, nil
}

func TestRecommendResumesBatchParityAndFallback(t *testing.T) {
	t.Parallel()
	const (
		resGoID = "11111111-1111-4111-8111-111111111111"
		resTSID = "22222222-2222-4222-8222-222222222222"
	)
	rows := []batchRecommendResumeRow{
		{
			id:       resGoID,
			title:    "Go Distributed Systems",
			filename: "go.pdf",
			mapping:  json.RawMessage(`{"summary":"Staff Go engineer building PostgreSQL and Kafka services.","skills":[{"name":"Go"},{"name":"PostgreSQL"},{"name":"Kafka"}],"experience":[{"role":"Staff Backend Engineer","company":"Acme"}]}`),
		},
		{
			id:       resTSID,
			title:    "Frontend React TypeScript",
			filename: "fe.pdf",
			mapping:  json.RawMessage(`{"summary":"Frontend engineer building React and CSS design systems.","skills":[{"name":"React"},{"name":"TypeScript"},{"name":"CSS"}],"experience":[{"role":"Senior Frontend Engineer","company":"Acme"}]}`),
		},
	}
	store := &autofixBatchTestStore{
		featureTestStore: &featureTestStore{
			profile: &ApplicantProfile{Extra: json.RawMessage(`{"activeResumeId":"` + resTSID + `"}`)},
		},
		roles: []SearchRole{
			{ID: "role-go", Name: "Backend Go", ResumeID: resGoID, Targeting: RoleTargeting{Titles: []string{"Backend Engineer"}}},
		},
	}
	job := JobMatchData{
		Title:       "Senior Backend Engineer",
		CompanyName: "CloudScale",
		Description: "Looking for a Go engineer experienced with PostgreSQL and Kafka.",
	}

	batchSrc := &batchRecommendResumeSource{stubResumeSource: &stubResumeSource{}, rows: rows}
	hBatch := newFeatureTestHandler(store, featureProProfile(), batchSrc)
	gotBatch := hBatch.recommendResumesForJob(context.Background(), "profile-1", job)

	if batchSrc.batchCalls != 1 || batchSrc.catalogCalls != 0 || batchSrc.mappingForOwnerCalls != 0 {
		t.Fatalf("batch source calls: batch=%d catalog=%d perResume=%d; want 1, 0, 0",
			batchSrc.batchCalls, batchSrc.catalogCalls, batchSrc.mappingForOwnerCalls)
	}
	if gotBatch.RecommendedResumeID != resGoID || gotBatch.RecommendedRoleName != "Backend Go" {
		t.Fatalf("unexpected top recommendation: %+v", gotBatch)
	}

	catSrc := &catalogOnlyRecommendSource{stubResumeSource: &stubResumeSource{}, rows: rows}
	hCat := newFeatureTestHandler(store, featureProProfile(), catSrc)
	gotCat := hCat.recommendResumesForJob(context.Background(), "profile-1", job)
	if !reflect.DeepEqual(gotBatch, gotCat) {
		t.Fatalf("recommendation parity mismatch:\nbatch:   %+v\ncatalog: %+v", gotBatch, gotCat)
	}

	baseSrc := &baseOnlyRecommendSource{
		stubResumeSource: &stubResumeSource{latestID: resGoID, latestFound: true},
		mapping:          rows[0].mapping,
	}
	hBase := newFeatureTestHandler(&featureTestStore{profile: &ApplicantProfile{}}, featureProProfile(), baseSrc)
	gotBase := hBase.recommendResumesForJob(context.Background(), "profile-1", job)
	if gotBase.RecommendedResumeID != resGoID || len(gotBase.Recommendations) != 1 || !gotBase.Recommendations[0].IsActive {
		t.Fatalf("base-only ResumeSource fallback failed: %+v", gotBase)
	}
}

func TestPreflightAutofixPreloadsBatchQueriesOnce(t *testing.T) {
	t.Parallel()
	const (
		resGoID = "11111111-1111-4111-8111-111111111111"
		resFEID = "22222222-2222-4222-8222-222222222222"
	)
	batchSrc := &batchRecommendResumeSource{
		stubResumeSource: &stubResumeSource{},
		rows: []batchRecommendResumeRow{
			{
				id:       resGoID,
				title:    "Backend Go CV",
				filename: "go.pdf",
				mapping:  json.RawMessage(`{"summary":"Backend Go PostgreSQL engineer","skills":[{"name":"Go"},{"name":"PostgreSQL"}]}`),
			},
			{
				id:       resFEID,
				title:    "Frontend React CV",
				filename: "fe.pdf",
				mapping:  json.RawMessage(`{"summary":"Frontend React TypeScript CSS engineer","skills":[{"name":"React"},{"name":"TypeScript"},{"name":"CSS"}]}`),
			},
		},
	}

	const appCount = 20
	apps := make([]Application, 0, appCount)
	jobsByID := make(map[string]JobMatchData, appCount)
	reqIDs := make([]string, 0, appCount)
	for i := 0; i < appCount; i++ {
		appID := fmt.Sprintf("aaaaaaaa-aaaa-4aaa-8aaa-%012d", i+1)
		jobID := fmt.Sprintf("bbbbbbbb-bbbb-4bbb-8bbb-%012d", i+1)
		reqIDs = append(reqIDs, appID)
		desc := "Build Go and PostgreSQL microservices."
		title := "Backend Go Engineer"
		if i%2 == 1 {
			desc = "Build React, TypeScript, and CSS interfaces."
			title = "Frontend React Engineer"
		}
		jobsByID[jobID] = JobMatchData{
			ID:          jobID,
			Title:       title,
			CompanyName: "Acme",
			Description: desc,
		}
		apps = append(apps, Application{
			ID:         appID,
			JobID:      jobID,
			JobTitle:   title,
			JobCompany: "Acme",
			Status:     "saved",
		})
	}

	store := &autofixBatchTestStore{
		featureTestStore: &featureTestStore{
			profile: &ApplicantProfile{Extra: json.RawMessage(`{"activeResumeId":"` + resGoID + `"}`)},
		},
		apps:     apps,
		jobsByID: jobsByID,
		roles: []SearchRole{
			{ID: "r1", Name: "Backend", ResumeID: resGoID, Targeting: RoleTargeting{Titles: []string{"Backend Go Engineer"}}},
			{ID: "r2", Name: "Frontend", ResumeID: resFEID, Targeting: RoleTargeting{Titles: []string{"Frontend React Engineer"}}},
		},
	}
	h := newFeatureTestHandler(store, featureProProfile(), batchSrc)

	payload, _ := json.Marshal(map[string]any{"applicationIds": reqIDs})
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/preflight/autofix", bytes.NewReader(payload))
	rec := httptest.NewRecorder()
	h.handleAIApplyPreflightAutofix(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if store.listAppsByIDsCalls != 1 || store.getAppCalls != 0 {
		t.Fatalf("application reads: batch=%d single=%d; want 1, 0", store.listAppsByIDsCalls, store.getAppCalls)
	}
	if store.listJobsForMatchCalls != 1 || store.getJobCalls != 0 {
		t.Fatalf("job reads: batch=%d single=%d; want 1, 0", store.listJobsForMatchCalls, store.getJobCalls)
	}
	if batchSrc.batchCalls != 1 || batchSrc.catalogCalls != 0 || batchSrc.mappingForOwnerCalls != 0 {
		t.Fatalf("resume reads: batch=%d catalog=%d single=%d; want 1, 0, 0",
			batchSrc.batchCalls, batchSrc.catalogCalls, batchSrc.mappingForOwnerCalls)
	}
	if store.getApplicantProfileCalls != 1 || store.listSearchRolesCalls != 1 {
		t.Fatalf("profile=%d roles=%d; want 1, 1", store.getApplicantProfileCalls, store.listSearchRolesCalls)
	}
	if len(store.updates) != appCount {
		t.Fatalf("updated %d apps, want %d", len(store.updates), appCount)
	}
	for i, appID := range reqIDs {
		want := resGoID
		if i%2 == 1 {
			want = resFEID
		}
		if store.updates[appID] != want {
			t.Fatalf("app %d (%s) assigned %s, want %s", i, appID, store.updates[appID], want)
		}
	}
}
