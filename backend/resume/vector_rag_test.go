package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

func TestComputeLocalSemanticEmbeddingAndCosineSimilarity(t *testing.T) {
	vGo := ComputeLocalSemanticEmbedding("Architected distributed Go microservices with PostgreSQL and Kubernetes")
	vK8s := ComputeLocalSemanticEmbedding("Engineered Golang backend services deployed on K8s and Postgres")
	vDesign := ComputeLocalSemanticEmbedding("Designed typography systems and user research personas in Figma")

	if len(vGo) != LocalSemanticEmbeddingDims {
		t.Fatalf("embedding dims = %d, want %d", len(vGo), LocalSemanticEmbeddingDims)
	}
	simRelated := CosineSimilarity(vGo, vK8s)
	simUnrelated := CosineSimilarity(vGo, vDesign)
	if simRelated <= simUnrelated {
		t.Fatalf("expected related Go/K8s similarity (%f) > unrelated design similarity (%f)", simRelated, simUnrelated)
	}
	if simRelated < 0.35 {
		t.Fatalf("expected strong semantic similarity for synonym-expanded Go/K8s chunks, got %f", simRelated)
	}
}

func TestSelectRelevantChunksSavesTokensAndAppliesPatch(t *testing.T) {
	m := Mapping{
		Contact:    Contact{Name: "Alex Rivera", Email: "alex@example.com"},
		TemplateID: "classic",
		Summary:    "Staff platform engineer building distributed cloud infrastructure.",
		Skills: []Skill{
			{Name: "Go", Tags: []string{"go"}, Weight: 1},
			{Name: "Kubernetes", Tags: []string{"kubernetes"}, Weight: 1},
			{Name: "PostgreSQL", Tags: []string{"postgresql"}, Weight: 1},
		},
		Experience: []Experience{
			{
				Company: "CloudScale",
				Role:    "Staff Infrastructure Engineer",
				Start:   "2022",
				End:     "Present",
				Bullets: []Bullet{
					{Text: "Worked on Kubernetes cluster autoscaling and Go control planes across 40 regions."},
					{Text: "Responsible for cutting p99 API latency by 42% using PostgreSQL read replicas."},
				},
			},
			{
				Company: "FinTech Corp",
				Role:    "Senior Backend Engineer",
				Start:   "2019",
				End:     "2022",
				Bullets: []Bullet{
					{Text: "Built payment settlement pipelines in Go processing $2B annually."},
					{Text: "Maintained Kafka event streaming and Terraform modules."},
				},
			},
			{
				Company: "EarlyStartup",
				Role:    "Software Engineer",
				Start:   "2017",
				End:     "2019",
				Bullets: []Bullet{
					{Text: "Developed internal React dashboards and CSS components."},
				},
			},
		},
		Projects: []Project{
			{
				Name:    "OpenMesh",
				Bullets: []Bullet{{Text: "Created an open-source Envoy and gRPC service mesh router."}},
			},
		},
	}
	rawMapping, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}

	chunks := EnsureLocalChunkEmbeddings(BuildResumeChunks(rawMapping, ""))
	if !chunksSemanticReady(chunks) {
		t.Fatal("expected EnsureLocalChunkEmbeddings to make all chunks semantic-ready")
	}

	selected, stats := SelectRelevantChunks(rawMapping, chunks, "Update Kubernetes autoscaling bullet at CloudScale", "auto", "", 2, false)
	if len(selected) != 2 {
		t.Fatalf("selected chunks = %d, want 2", len(selected))
	}
	if stats.SavedPercent <= 0 || stats.SavedTokens <= 0 {
		t.Fatalf("expected positive token savings, got %+v", stats)
	}

	patchJSON := json.RawMessage(`{
		"summary": "Principal-caliber platform engineer architecting multi-region cloud infrastructure.",
		"skills": [],
		"experiencePatches": [
			{
				"index": 0,
				"bullets": [
					"Architected Kubernetes cluster autoscaling and Go control planes across 40 global regions.",
					"Slashed p99 API latency by 42% by engineering PostgreSQL read-replica routing."
				]
			}
		],
		"projectPatches": [],
		"design": {
			"templateId": "faang",
			"accentColor": "#0F172A",
			"fontFamily": "sans",
			"lineHeight": "compact",
			"pageMargin": "narrow",
			"sectionSpacing": "tight",
			"headingStyle": "rule",
			"skillLayout": "chips",
			"sectionOrder": ["summary", "skills", "experience", "projects", "education"],
			"rationale": "Upgraded to high-density FAANG systems layout."
		}
	}`)

	patched, designRec, err := ApplyResumePatchOrFullMapping(m, patchJSON, true)
	if err != nil {
		t.Fatalf("ApplyResumePatchOrFullMapping failed: %v", err)
	}
	if patched.Contact.Email != "alex@example.com" {
		t.Fatalf("contact PII was not preserved: %+v", patched.Contact)
	}
	if !strings.HasPrefix(patched.Experience[0].Bullets[0].Text, "Architected Kubernetes") {
		t.Fatalf("experience[0] patch was not applied: %s", patched.Experience[0].Bullets[0].Text)
	}
	if patched.Experience[1].Bullets[0].Text != m.Experience[1].Bullets[0].Text {
		t.Fatalf("untouched experience[1] was modified: %s", patched.Experience[1].Bullets[0].Text)
	}
	if designRec == nil || patched.TemplateID != "faang" || patched.Presentation == nil || patched.Presentation.SkillLayout != "chips" {
		t.Fatalf("design recommendation was not applied: template=%q pres=%+v", patched.TemplateID, patched.Presentation)
	}
}

func TestVectorStatusSyncAndRedesignEndpoints(t *testing.T) {
	mockLLM := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"choices": [{
				"message": {
					"content": "{\"summary\":\"Executive engineering leader scaling distributed systems.\",\"skills\":[\"Go\",\"Kubernetes\",\"PostgreSQL\"],\"experiencePatches\":[{\"index\":0,\"bullets\":[\"Spearheaded multi-region Kubernetes platform serving 50M daily users.\"]}],\"projectPatches\":[],\"design\":{\"templateId\":\"executive\",\"accentColor\":\"#1E293B\",\"fontFamily\":\"serif\",\"lineHeight\":\"comfortable\",\"pageMargin\":\"standard\",\"sectionSpacing\":\"standard\",\"headingStyle\":\"accent\",\"skillLayout\":\"chips\",\"sectionOrder\":[\"summary\",\"experience\",\"skills\",\"projects\",\"education\"],\"rationale\":\"Boardroom executive serif upgrade.\"}}"
				}
			}]
		}`))
	}))
	defer mockLLM.Close()

	t.Setenv("OPENAI_BASE_URL", mockLLM.URL)
	aiClient := resumeopenai.NewServerClientWithModel("test-key", "gpt-4o-mini")
	store := &fakeStore{
		resume: &Resume{
			ID:             "r1",
			OwnerProfileID: ownerID,
			Mapping:        fullMapping(t),
		},
	}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, aiClient)

	// 1. GET /api/resumes/r1/vector-status
	reqStatus := httptest.NewRequest(http.MethodGet, "/api/resumes/r1/vector-status", nil)
	recStatus := serve(t, h, reqStatus)
	if recStatus.Code != http.StatusOK {
		t.Fatalf("vector-status code = %d, want 200: %s", recStatus.Code, recStatus.Body.String())
	}
	var statusResp ResumeVectorStatus
	if err := json.Unmarshal(recStatus.Body.Bytes(), &statusResp); err != nil {
		t.Fatalf("unmarshal vector-status: %v", err)
	}
	if !statusResp.SemanticReady || statusResp.ChunkCount == 0 || statusResp.EmbeddedCount != statusResp.ChunkCount {
		t.Fatalf("unexpected vector status: %+v", statusResp)
	}

	// 2. POST /api/resumes/r1/vector-sync
	reqSync := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/vector-sync", nil)
	recSync := serve(t, h, reqSync)
	if recSync.Code != http.StatusOK {
		t.Fatalf("vector-sync code = %d, want 200: %s", recSync.Code, recSync.Body.String())
	}

	// 3. POST /api/resumes/r1/ai/redesign
	reqRedesign := httptest.NewRequest(
		http.MethodPost,
		"/api/resumes/r1/ai/redesign",
		strings.NewReader(`{"instruction":"Upgrade to executive leadership style","targetRole":"VP of Engineering","templateHint":"executive"}`),
	)
	recRedesign := serve(t, h, reqRedesign)
	if recRedesign.Code != http.StatusOK {
		t.Fatalf("ai/redesign code = %d, want 200: %s", recRedesign.Code, recRedesign.Body.String())
	}
	var redesignResp struct {
		ResumeID     string                     `json:"resumeId"`
		Mapping      Mapping                    `json:"mapping"`
		Design       ResumeDesignRecommendation `json:"design"`
		TokenSavings TokenSavingsStats          `json:"tokenSavings"`
		Provider     string                     `json:"provider"`
		Model        string                     `json:"model"`
	}
	if err := json.Unmarshal(recRedesign.Body.Bytes(), &redesignResp); err != nil {
		t.Fatalf("unmarshal redesign response: %v", err)
	}
	if redesignResp.Mapping.TemplateID != "executive" || redesignResp.Design.TemplateID != "executive" {
		t.Fatalf("expected executive template upgrade, got mapping=%q design=%q", redesignResp.Mapping.TemplateID, redesignResp.Design.TemplateID)
	}
	if redesignResp.TokenSavings.SelectedChunks == 0 || redesignResp.TokenSavings.VectorMode == "" {
		t.Fatalf("expected tokenSavings telemetry, got %+v", redesignResp.TokenSavings)
	}
}

// staleIndexStore reports every index write as stale, as the store does when
// the résumé was saved while the sync was embedding.
type staleIndexStore struct {
	*fakeStore
	indexCalls int
}

func (s *staleIndexStore) IndexResumeChunks(_ context.Context, _, _ string, _ int, _ []ResumeChunk) (bool, error) {
	s.indexCalls++
	return false, nil
}

func TestVectorSyncRefusesToOverwriteNewerMapping(t *testing.T) {
	const ownerID = "00000000-0000-4000-8000-000000000001"
	store := &staleIndexStore{fakeStore: &fakeStore{resume: &Resume{ID: "r1", OwnerProfileID: ownerID, Mapping: fullMapping(t), MappingVersion: 3}}}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/vector-sync", nil))
	if store.indexCalls != 1 {
		t.Fatalf("vector-sync wrote chunks without a version guard (index calls = %d)", store.indexCalls)
	}
	if rec.Code != http.StatusConflict {
		t.Fatalf("stale vector-sync code = %d, want 409: %s", rec.Code, rec.Body.String())
	}
}
