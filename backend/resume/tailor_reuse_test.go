package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func (s *cachingStore) ListRecentCustomizeAICache(_ context.Context, resumeID, ownerID string, limit int) ([]ResumeAICacheEntry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]ResumeAICacheEntry, 0, len(s.entries))
	for _, entry := range s.entries {
		if entry.ResumeID == resumeID && entry.OwnerID == ownerID && entry.Operation == aiCacheOpCustomize {
			out = append(out, entry)
		}
	}
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func TestDistillJobDescription_StripsBoilerplateAndCanonicalizes(t *testing.T) {
	raw := `
About Us:
We are a fast-growing company changing the world with our mission and culture.

What You'll Do:
- Build distributed backend services in Golang and Kubernetes
- Scale PostgreSQL and Kafka pipelines for low-latency ingestion

Requirements:
- 5+ years with Go, K8s, Postgres, and AWS

Benefits & Perks:
- Medical, dental and vision insurance
- Unlimited PTO and 401(k) match
- Equal Opportunity Employer without regard to race or protected veteran status.
`
	d := DistillJobDescription("backend", "Senior Backend Engineer", raw, 2400)
	if strings.Contains(strings.ToLower(d.Text), "equal opportunity") || strings.Contains(strings.ToLower(d.Text), "401(k)") {
		t.Fatalf("expected boilerplate stripped, got:\n%s", d.Text)
	}
	if !strings.Contains(d.Text, "Golang") || !strings.Contains(d.Text, "PostgreSQL") {
		t.Fatalf("expected requirements preserved, got:\n%s", d.Text)
	}
	if d.SavedTokens <= 0 {
		t.Fatalf("expected positive JD token savings, got %+v", d)
	}
	wantSkills := map[string]bool{"go": true, "kubernetes": true, "postgresql": true, "kafka": true, "aws": true}
	gotSkills := map[string]bool{}
	for _, sk := range d.Fingerprint.Skills {
		gotSkills[sk] = true
	}
	for want := range wantSkills {
		if !gotSkills[want] {
			t.Fatalf("expected canonical skill %q in %v", want, d.Fingerprint.Skills)
		}
	}
}

func TestCustomizeAI_BoilerplateNoiseHitsExactCacheAndSimilarJobAutoReuses(t *testing.T) {
	llm, ai := newPatchLLM(t)
	store := newCachingStore(ownedTailorResume(t))
	usage := &usageProfiles{}
	h := newTestHandler(store, usage, fakeAuth{p: paidProfile(ownerID)}, ai)

	post := func(body map[string]any) (int, struct {
		Cached       bool              `json:"cached"`
		Mapping      Mapping           `json:"mapping"`
		TokenSavings TokenSavingsStats `json:"tokenSavings"`
	}) {
		raw, _ := json.Marshal(body)
		rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", strings.NewReader(string(raw))))
		var out struct {
			Cached       bool              `json:"cached"`
			Mapping      Mapping           `json:"mapping"`
			TokenSavings TokenSavingsStats `json:"tokenSavings"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}

	jdA := "Requirements:\nBuild high-throughput distributed services in Go, Kubernetes, PostgreSQL, and Kafka on AWS.\nDesign resilient payment APIs and observability."
	code, first := post(map[string]any{
		"focus": "backend", "targetRole": "Senior Backend Engineer", "mode": "ai",
		"label": "Stripe Backend", "jobDescription": jdA,
	})
	if code != http.StatusOK || first.Cached {
		t.Fatalf("first call: code=%d cached=%v", code, first.Cached)
	}
	if llm.callCount() != 1 {
		t.Fatalf("calls=%d want 1", llm.callCount())
	}

	// Verify resume-first prefix ordering: chunks appear BEFORE the JD excerpt in the wire request.
	wire := llm.lastBody()
	chunksIdx := strings.Index(wire, "Retrieved Vector Chunks JSON")
	jdIdx := strings.Index(wire, "Job Description Excerpt")
	if chunksIdx < 0 || jdIdx < 0 || chunksIdx >= jdIdx {
		t.Fatalf("expected resume chunks prefix before JD excerpt (chunks=%d jd=%d)", chunksIdx, jdIdx)
	}
	if !strings.Contains(wire, `"prompt_cache_key":"lb-res-r1-`) {
		t.Fatalf("expected OpenAI prompt_cache_key on customize call, got %s", wire)
	}

	// Same JD plus noisy EEO + perks boilerplate => exact canonical cache hit at 0 tokens!
	jdANoise := jdA + "\n\nBenefits & Perks:\nMedical, dental and vision coverage, 401(k), unlimited PTO.\nEqual Opportunity Employer without regard to race."
	code, second := post(map[string]any{
		"focus": "backend", "targetRole": "Senior Backend Engineer", "mode": "ai",
		"jobDescription": jdANoise,
	})
	if code != http.StatusOK || !second.Cached || second.TokenSavings.CacheHitKind != "exact" {
		t.Fatalf("expected exact canonical cache hit across boilerplate noise, got code=%d cached=%v savings=%+v", code, second.Cached, second.TokenSavings)
	}
	if llm.callCount() != 1 {
		t.Fatalf("exact canonical cache hit called LLM (calls=%d)", llm.callCount())
	}

	// Closely similar job (same core stack + role, slightly different phrasing) => >=85% aggressive auto-reuse at 0 tokens!
	jdSimilar := "Requirements:\nBuild distributed services in Golang, K8s, Postgres, and Kafka on AWS.\nDesign resilient payment APIs and observability."
	code, third := post(map[string]any{
		"focus": "backend", "targetRole": "Senior Backend Engineer", "mode": "ai",
		"jobDescription": jdSimilar,
	})
	if code != http.StatusOK || !third.Cached || third.TokenSavings.CacheHitKind != "similar" || third.TokenSavings.SimilarityPercent < 85 {
		t.Fatalf("expected >=85%% similarity auto-reuse, got code=%d cached=%v savings=%+v", code, third.Cached, third.TokenSavings)
	}
	if third.TokenSavings.MatchedFromLabel != "Stripe Backend" {
		t.Fatalf("expected matchedFromLabel='Stripe Backend', got %q", third.TokenSavings.MatchedFromLabel)
	}
	if llm.callCount() != 1 || usage.count() != 1 {
		t.Fatalf("similarity reuse should spend 0 AI calls, got calls=%d usage=%d", llm.callCount(), usage.count())
	}

	// Explicit fresh=true bypasses similarity auto-reuse and calls provider.
	code, fourth := post(map[string]any{
		"focus": "backend", "targetRole": "Senior Backend Engineer", "mode": "ai",
		"depth": "lean", "jobDescription": jdSimilar, "fresh": true,
	})
	if code != http.StatusOK || fourth.Cached || fourth.TokenSavings.TailorDepth != "lean" {
		t.Fatalf("fresh lean call failed: code=%d cached=%v savings=%+v", code, fourth.Cached, fourth.TokenSavings)
	}
	if llm.callCount() != 2 {
		t.Fatalf("fresh=true should call provider, calls=%d", llm.callCount())
	}
}
