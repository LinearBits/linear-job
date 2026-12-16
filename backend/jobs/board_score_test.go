package jobs

import (
	"context"
	"encoding/json"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

type fakeBoardScoreStore struct {
	invalidated int
	upserts     map[string]MatchResult
	jobs        []JobMatchData
}

type fakeBoardAIKeys struct {
	fakeProviderListKeys
	plan string
}

func (f fakeBoardAIKeys) ProfileByID(_ context.Context, id string) (*profile.Profile, error) {
	return &profile.Profile{ID: id, PlanID: f.plan, SubscriptionStatus: "active"}, nil
}

func TestBoardScoreRoutesEmbeddingsThroughSelectedAccount(t *testing.T) {
	t.Setenv("BILLING_DEV_UNLOCK", "")
	ctx := context.Background()
	platform := resumeopenai.NewClientWithKey("platform-owned")
	personal := fakeBoardAIKeys{fakeProviderListKeys: fakeProviderListKeys{
		fakeProviderKeys: fakeProviderKeys{
			active:      profile.AIProviderCredential{Provider: "openai", APIKey: "customer-owned"},
			activeFound: true,
		},
	}}
	h := newTestHandler(nil, nil, nil, personal, platform, nil)
	client, err := h.boardScoreAIClient(ctx, testProfileID)
	if err != nil || client == nil || client == platform || client.Provider() != "openai" {
		t.Fatalf("personal embedding client = %v, err = %v", client, err)
	}
	personal.fakeProviderListKeys.fakeProviderKeys.active.Provider = "anthropic"
	h = newTestHandler(nil, nil, nil, personal, platform, nil)
	client, err = h.boardScoreAIClient(ctx, testProfileID)
	if err != nil || client == nil || client == platform || client.SupportsEmbeddings() {
		t.Fatalf("unsupported personal embedding client = %v, err = %v", client, err)
	}

	platformSelected := fakeBoardAIKeys{fakeProviderListKeys: fakeProviderListKeys{
		providers: []profile.AIProviderIntegrationStatus{{Provider: "openai", Configured: true}},
	}}
	h = newTestHandler(nil, nil, nil, platformSelected, platform, nil)
	client, err = h.boardScoreAIClient(ctx, testProfileID)
	if err != nil || client != nil {
		t.Fatalf("free platform embedding client = %v, err = %v", client, err)
	}
	platformSelected.plan = "pro"
	h = newTestHandler(nil, nil, nil, platformSelected, platform, nil)
	client, err = h.boardScoreAIClient(ctx, testProfileID)
	if err != nil || client != nil {
		t.Fatalf("Pro member platform embedding client = %v, err = %v", client, err)
	}
	platformSelected.staff = true
	h = newTestHandler(nil, nil, nil, platformSelected, platform, nil)
	client, err = h.boardScoreAIClient(ctx, testProfileID)
	if err != nil || client != platform {
		t.Fatalf("staff platform embedding client = %v, err = %v", client, err)
	}
}

func TestBoardScorePrefersLocalEmbeddingSpaceWhenConfigured(t *testing.T) {
	personal := fakeBoardAIKeys{fakeProviderListKeys: fakeProviderListKeys{
		fakeProviderKeys: fakeProviderKeys{
			active:      profile.AIProviderCredential{Provider: "openai", APIKey: "customer-owned"},
			activeFound: true,
		},
	}}
	h := newTestHandler(nil, nil, nil, personal, resumeopenai.NewClientWithKey("platform-owned"), nil)
	local := modelSpaceEmbedder{model: "padml:sentence-transformers:mini"}
	h.SetEmbeddingClient(local)
	embedder, err := h.boardScoreEmbedder(context.Background(), testProfileID)
	if err != nil || embedder != local {
		t.Fatalf("local embedding client = %v, err = %v", embedder, err)
	}
}

func (f *fakeBoardScoreStore) UpsertMatchScore(_ context.Context, _, jobID string, m MatchResult) error {
	if f.upserts == nil {
		f.upserts = map[string]MatchResult{}
	}
	f.upserts[jobID] = m
	return nil
}

func (f *fakeBoardScoreStore) InvalidateMatchScoresForResume(context.Context, string) (int, error) {
	f.invalidated++
	return 1, nil
}

func (f *fakeBoardScoreStore) ListActiveJobsForMatch(context.Context, string, string, int32) ([]JobMatchData, error) {
	return f.jobs, nil
}

func TestScoreBoardAgainstStore(t *testing.T) {
	store := &fakeBoardScoreStore{
		jobs: []JobMatchData{{
			ID:          "11111111-1111-1111-1111-111111111111",
			Title:       "Go Engineer",
			Description: "Build services in Go and Kubernetes.",
			CompanyName: "Acme",
		}},
	}
	mapping, err := json.Marshal(map[string]any{
		"summary": "Go developer with Kubernetes experience",
		"skills":  []map[string]string{{"name": "Go"}, {"name": "Kubernetes"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	resumeID := "22222222-2222-2222-2222-222222222222"
	if _, err := store.InvalidateMatchScoresForResume(context.Background(), resumeID); err != nil {
		t.Fatal(err)
	}
	if err := scoreBoardAgainstStore(context.Background(), store, resumeID, "", mapping, nil, nil); err != nil {
		t.Fatal(err)
	}
	if store.invalidated != 1 {
		t.Fatalf("invalidated = %d", store.invalidated)
	}
	got, ok := store.upserts[store.jobs[0].ID]
	if !ok || got.Score <= 0 {
		t.Fatalf("upserts = %#v", store.upserts)
	}
}

func TestResumeQueryTextFallsBackToSummary(t *testing.T) {
	mapping, _ := json.Marshal(map[string]any{
		"summary": "Platform engineer focused on reliability",
		"skills":  []map[string]string{{"name": "Go"}},
	})
	got := resumeQueryText(mapping)
	if got == "" {
		t.Fatal("expected query text")
	}
}

func TestResumeQueryTextSkillsFirst(t *testing.T) {
	mapping, _ := json.Marshal(map[string]any{
		"summary": "A long summary that should come after skills",
		"skills": []map[string]any{
			{"name": "Kubernetes", "tags": []string{"k8s"}},
			{"name": "Go"},
		},
	})
	got := resumeQueryText(mapping)
	if got == "" {
		t.Fatal("expected query text")
	}
	if !(len(got) > 0 && got[:len("Kubernetes")] == "Kubernetes") {
		t.Fatalf("expected skills-first query, got %q", got)
	}
}

func TestCosineToScoreAndBlend(t *testing.T) {
	if got := cosineToScore(0.82); got != 82 {
		t.Fatalf("cosineToScore(0.82) = %d", got)
	}
	if got := cosineToScore(-0.2); got != 0 {
		t.Fatalf("cosineToScore(-0.2) = %d", got)
	}
	// 0.55*80 + 0.45*60 = 44 + 27 = 71
	if got := blendMatchScore(80, 60); got != 71 {
		t.Fatalf("blendMatchScore = %d, want 71", got)
	}
	if got := blendMatchScore(80, 0); got != 80 {
		t.Fatalf("blend without vector = %d", got)
	}
}

func TestScoreBoardAgainstStoreAppliesVectorBlend(t *testing.T) {
	jobID := "11111111-1111-1111-1111-111111111111"
	store := &fakeBoardScoreStore{
		jobs: []JobMatchData{{
			ID:          jobID,
			Title:       "Go Engineer",
			Description: "Build services in Go and Kubernetes.",
			CompanyName: "Acme",
		}},
	}
	mapping, err := json.Marshal(map[string]any{
		"summary": "Go developer with Kubernetes experience",
		"skills":  []map[string]string{{"name": "Go"}, {"name": "Kubernetes"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	resumeID := "22222222-2222-2222-2222-222222222222"
	lexiconOnly := evaluateJobMatch(mapping, store.jobs[0])
	if err := scoreBoardAgainstStore(
		context.Background(),
		store,
		resumeID,
		"",
		mapping,
		store.jobs,
		map[string]int{jobID: 90},
	); err != nil {
		t.Fatal(err)
	}
	got := store.upserts[jobID]
	if got.VectorScore != 90 {
		t.Fatalf("vectorScore = %d, want 90", got.VectorScore)
	}
	want := blendMatchScore(lexiconOnly.Score, 90)
	if got.Score != want {
		t.Fatalf("score = %d, want blended %d (lexicon %d)", got.Score, want, lexiconOnly.Score)
	}
}

func TestScoreBoardAgainstStoreMergesANNAndCatalogJobs(t *testing.T) {
	annID := "11111111-1111-1111-1111-111111111111"
	catalogID := "33333333-3333-3333-3333-333333333333"
	annJob := JobMatchData{ID: annID, Title: "Go Engineer", Description: "Build Go services."}
	catalogOnly := JobMatchData{ID: catalogID, Title: "Platform Engineer", Description: "Build Go and Kubernetes services."}
	store := &fakeBoardScoreStore{jobs: []JobMatchData{annJob, catalogOnly}}
	mapping := []byte(`{"summary":"Go engineer","skills":[{"name":"Go"},{"name":"Kubernetes"}]}`)
	resumeID := "22222222-2222-2222-2222-222222222222"

	if err := scoreBoardAgainstStore(
		context.Background(),
		store,
		resumeID,
		"",
		mapping,
		[]JobMatchData{annJob},
		map[string]int{annID: 88},
	); err != nil {
		t.Fatal(err)
	}
	if len(store.upserts) != 2 {
		t.Fatalf("expected both ANN and catalog jobs scored, got %d (%v)", len(store.upserts), store.upserts)
	}
	if store.upserts[annID].VectorScore != 88 || store.upserts[annID].ScorerVersion != scorerHybridV1 {
		t.Fatalf("expected hybrid score for ANN candidate, got %+v", store.upserts[annID])
	}
	if store.upserts[catalogID].VectorScore != 0 || store.upserts[catalogID].ScorerVersion != scorerLexiconV1 {
		t.Fatalf("expected lexicon score for non-ANN catalog job, got %+v", store.upserts[catalogID])
	}
}
