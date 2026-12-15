package resume

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// cachingStore is fakeStore plus an in-memory résumé AI cache.
type cachingStore struct {
	*fakeStore
	mu      sync.Mutex
	entries map[string]ResumeAICacheEntry
	reads   int
	writes  int
}

func newCachingStore(resume *Resume) *cachingStore {
	return &cachingStore{fakeStore: &fakeStore{resume: resume}, entries: map[string]ResumeAICacheEntry{}}
}

func (s *cachingStore) GetResumeAICache(_ context.Context, resumeID, ownerID, key string) (json.RawMessage, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reads++
	entry, ok := s.entries[resumeID+"|"+key]
	if !ok || entry.OwnerID != ownerID {
		return nil, false, nil
	}
	return entry.Response, true, nil
}

func (s *cachingStore) PutResumeAICache(_ context.Context, entry ResumeAICacheEntry) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.writes++
	s.entries[entry.ResumeID+"|"+entry.Key] = entry
	return nil
}

// usageProfiles counts the AI usage events the handlers record.
type usageProfiles struct {
	mu     sync.Mutex
	events []profile.AIUsageEvent
}

func (*usageProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

// IsAIPlatformEligible: the cache tests run as staff on the platform client.
func (*usageProfiles) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return true, nil
}

func (p *usageProfiles) RecordAIUsageEvent(_ context.Context, event profile.AIUsageEvent) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.events = append(p.events, event)
	return nil
}

func (p *usageProfiles) count() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.events)
}

// patchLLM is an OpenAI-compatible stub that answers every chat call with one
// chunk patch and remembers what it was sent.
type patchLLM struct {
	mu     sync.Mutex
	calls  int
	bodies []string
}

const tailorPatchReply = `{"summary":"Backend engineer who ships Go payment platforms.","skills":[],` +
	`"experiencePatches":[{"index":0,"bullets":["Built Go payment services handling 2M requests a day."]}],` +
	`"projectPatches":[],"design":{"templateId":"","accentColor":"","fontFamily":"","lineHeight":"",` +
	`"pageMargin":"","sectionSpacing":"","headingStyle":"","skillLayout":"","sectionOrder":[],"rationale":""}}`

func newPatchLLM(t *testing.T) (*patchLLM, *resumeopenai.Client) {
	t.Helper()
	llm := &patchLLM{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		llm.mu.Lock()
		llm.calls++
		llm.bodies = append(llm.bodies, string(body))
		llm.mu.Unlock()
		content, _ := json.Marshal(tailorPatchReply)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":` + string(content) + `}}]}`))
	}))
	t.Cleanup(server.Close)
	t.Setenv("OPENAI_BASE_URL", server.URL)
	return llm, resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o-mini")
}

func (l *patchLLM) callCount() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.calls
}

func (l *patchLLM) lastBody() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.bodies) == 0 {
		return ""
	}
	return l.bodies[len(l.bodies)-1]
}

func ownedTailorResume(t *testing.T) *Resume {
	t.Helper()
	return &Resume{ID: "r1", OwnerProfileID: ownerID, Title: "Jane Resume", Mapping: fullMapping(t)}
}

func TestResumeAICacheKeyIsDeterministic(t *testing.T) {
	chunks := BuildResumeChunks(fullMapping(t), "")
	if len(chunks) < 2 {
		t.Fatalf("fixture has %d chunks, want at least 2", len(chunks))
	}
	base := resumeAICacheRequest{
		Operation: aiCacheOpCustomize, Provider: "openai", Model: "gpt-4o-mini",
		Focus: "backend", TargetRole: "Staff Engineer", JobDescription: "Go, Kubernetes",
		Chunks: chunks, Payload: []byte(`{"summary":"x"}`),
	}
	key := resumeAICacheKey(base)
	if len(key) != 64 || strings.Trim(key, "0123456789abcdef") != "" {
		t.Fatalf("key %q is not a hex sha256", key)
	}
	if again := resumeAICacheKey(base); again != key {
		t.Fatalf("same request gave two keys: %s vs %s", key, again)
	}

	reversed := base
	reversed.Chunks = append([]ResumeChunk(nil), chunks...)
	for i, j := 0, len(reversed.Chunks)-1; i < j; i, j = i+1, j-1 {
		reversed.Chunks[i], reversed.Chunks[j] = reversed.Chunks[j], reversed.Chunks[i]
	}
	if got := resumeAICacheKey(reversed); got != key {
		t.Fatalf("chunk order changed the key")
	}

	padded := base
	padded.Focus = "  backend  "
	if got := resumeAICacheKey(padded); got != key {
		t.Fatalf("surrounding whitespace changed the key")
	}

	moved := base
	moved.Chunks = append([]ResumeChunk(nil), chunks...)
	moved.Chunks[0].SourcePath = "experience[9]"
	for name, req := range map[string]resumeAICacheRequest{
		"operation":      func() resumeAICacheRequest { r := base; r.Operation = aiCacheOpPolish; return r }(),
		"provider":       func() resumeAICacheRequest { r := base; r.Provider = "anthropic"; return r }(),
		"model":          func() resumeAICacheRequest { r := base; r.Model = "gpt-4o"; return r }(),
		"scope":          func() resumeAICacheRequest { r := base; r.Scope = "full"; return r }(),
		"section":        func() resumeAICacheRequest { r := base; r.Section = "skills"; return r }(),
		"instruction":    func() resumeAICacheRequest { r := base; r.Instruction = "shorter"; return r }(),
		"focus":          func() resumeAICacheRequest { r := base; r.Focus = "frontend"; return r }(),
		"targetRole":     func() resumeAICacheRequest { r := base; r.TargetRole = "CTO"; return r }(),
		"jobDescription": func() resumeAICacheRequest { r := base; r.JobDescription = "Rust"; return r }(),
		"templateHint":   func() resumeAICacheRequest { r := base; r.TemplateHint = "modern"; return r }(),
		"chunk content":  func() resumeAICacheRequest { r := base; r.Chunks = chunks[1:]; return r }(),
		"chunk path":     moved,
		"payload":        func() resumeAICacheRequest { r := base; r.Payload = []byte(`{"summary":"y"}`); return r }(),
		"field boundary": func() resumeAICacheRequest { r := base; r.Focus = "backend|Staff"; r.TargetRole = "Engineer"; return r }(),
	} {
		if resumeAICacheKey(req) == key {
			t.Errorf("changing %s did not change the key", name)
		}
	}
}

// AI customize tailors through the vector-RAG patch path: only the retrieved
// chunks reach the provider (never the contact block), the patch lands on the
// stored mapping, and the response reports the token savings.
func TestCustomizeAIUsesVectorRAGPatch(t *testing.T) {
	llm, ai := newPatchLLM(t)
	store := newCachingStore(ownedTailorResume(t))
	h := newTestHandler(store, &usageProfiles{}, fakeAuth{p: paidProfile(ownerID)}, ai)

	jobDescription := strings.Repeat("Payments platform team needs Go and Kubernetes. ", 400) // > 8000 runes
	payload, _ := json.Marshal(map[string]any{
		"focus": "backend", "targetRole": "Staff Engineer", "mode": "ai",
		"jobDescription": jobDescription, "save": true, "label": "Payments",
	})
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", strings.NewReader(string(payload))))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if llm.callCount() != 1 {
		t.Fatalf("provider calls = %d, want 1", llm.callCount())
	}
	sent := llm.lastBody()
	for _, want := range []string{"Retrieved Vector Chunks JSON", "Job Description Excerpt", "Tailor the retrieved"} {
		if !strings.Contains(sent, want) {
			t.Errorf("provider prompt is missing %q", want)
		}
	}
	for _, leak := range []string{"jane@example.com", "+1-555-0100"} {
		if strings.Contains(sent, leak) {
			t.Errorf("provider prompt carried contact detail %q; RAG tailoring must send chunks only", leak)
		}
	}

	var resp struct {
		Mode         string            `json:"mode"`
		Mapping      Mapping           `json:"mapping"`
		TokenSavings TokenSavingsStats `json:"tokenSavings"`
		Cached       bool              `json:"cached"`
		Provider     string            `json:"provider"`
		Model        string            `json:"model"`
		Variant      *ResumeVariant    `json:"variant"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Mode != "ai" || resp.Cached || resp.Provider != "openai" || resp.Model != "gpt-4o-mini" {
		t.Fatalf("response meta = mode %q cached %v provider %q model %q", resp.Mode, resp.Cached, resp.Provider, resp.Model)
	}
	if resp.TokenSavings.SelectedChunks == 0 || resp.TokenSavings.VectorMode == "" || resp.TokenSavings.TotalChunks == 0 {
		t.Fatalf("tokenSavings missing: %+v", resp.TokenSavings)
	}
	if resp.Mapping.Summary != "Backend engineer who ships Go payment platforms." {
		t.Fatalf("patch summary not applied: %q", resp.Mapping.Summary)
	}
	if len(resp.Mapping.Experience) != 1 || len(resp.Mapping.Experience[0].Bullets) != 1 ||
		resp.Mapping.Experience[0].Company != "Acme" {
		t.Fatalf("experience patch not applied onto the stored entry: %+v", resp.Mapping.Experience)
	}
	if resp.Mapping.Contact.Email != "jane@example.com" {
		t.Fatalf("contact lost in tailoring: %+v", resp.Mapping.Contact)
	}
	if resp.Mapping.Presentation == nil || resp.Mapping.Presentation.AccentColor != "#2563eb" ||
		resp.Mapping.Presentation.HeaderAlignment != "center" {
		t.Fatalf("presentation metadata not preserved: %+v", resp.Mapping.Presentation)
	}
	if resp.Variant == nil || store.variantCalls != 1 || resp.Variant.Mode != "ai" || resp.Variant.Label != "Payments" {
		t.Fatalf("variant not saved as before: %+v (calls=%d)", resp.Variant, store.variantCalls)
	}
	var saved Mapping
	if err := json.Unmarshal(store.variantMapping, &saved); err != nil || saved.Summary != resp.Mapping.Summary {
		t.Fatalf("saved variant differs from the response mapping: %v %q", err, saved.Summary)
	}
}

func TestCustomizeAICachesIdenticalRequests(t *testing.T) {
	llm, ai := newPatchLLM(t)
	store := newCachingStore(ownedTailorResume(t))
	usage := &usageProfiles{}
	h := newTestHandler(store, usage, fakeAuth{p: paidProfile(ownerID)}, ai)

	customize := func(body string) (int, bool, string) {
		rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", strings.NewReader(body)))
		var resp struct {
			Cached  bool    `json:"cached"`
			Mapping Mapping `json:"mapping"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &resp)
		return rec.Code, resp.Cached, resp.Mapping.Summary
	}
	body := `{"focus":"backend","targetRole":"Staff Engineer","mode":"ai","jobDescription":"Go payments"}`

	if code, cached, _ := customize(body); code != http.StatusOK || cached {
		t.Fatalf("first call: status %d cached %v", code, cached)
	}
	code, cached, summary := customize(body)
	if code != http.StatusOK || !cached || summary == "" {
		t.Fatalf("second identical call: status %d cached %v summary %q, want a cache hit", code, cached, summary)
	}
	if llm.callCount() != 1 || usage.count() != 1 {
		t.Fatalf("a cache hit reached the provider: calls=%d usage events=%d, want 1 and 1", llm.callCount(), usage.count())
	}

	if _, cached, _ := customize(`{"focus":"backend","targetRole":"Staff Engineer","mode":"ai","jobDescription":"Go payments","fresh":true}`); cached {
		t.Fatalf("fresh:true served the cache")
	}
	if llm.callCount() != 2 || usage.count() != 2 {
		t.Fatalf("fresh:true did not call the provider: calls=%d usage=%d", llm.callCount(), usage.count())
	}

	if _, cached, _ := customize(`{"focus":"backend","targetRole":"Staff Engineer","mode":"ai","jobDescription":"Rust payments"}`); cached {
		t.Fatalf("a different job description hit the cache")
	}
	if llm.callCount() != 3 {
		t.Fatalf("calls = %d, want 3", llm.callCount())
	}
}

func TestPolishEditRedesignShareTheCache(t *testing.T) {
	for _, tc := range []struct {
		name string
		path string
		body string
	}{
		{"polish", "/api/resumes/r1/ai/polish", `{"focus":"impact"}`},
		{"edit", "/api/resumes/r1/ai/edit", `{"instruction":"Tighten the Acme bullet"}`},
		{"redesign", "/api/resumes/r1/ai/redesign", `{"instruction":"Executive feel","templateHint":"executive"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			llm, ai := newPatchLLM(t)
			store := newCachingStore(ownedTailorResume(t))
			usage := &usageProfiles{}
			h := newTestHandler(store, usage, fakeAuth{p: paidProfile(ownerID)}, ai)
			for i, wantCached := range []bool{false, true} {
				rec := serve(t, h, httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.body)))
				if rec.Code != http.StatusOK {
					t.Fatalf("call %d status = %d (body=%s)", i, rec.Code, rec.Body.String())
				}
				var resp struct {
					Cached  bool    `json:"cached"`
					Mapping Mapping `json:"mapping"`
				}
				if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
					t.Fatalf("decode: %v", err)
				}
				if resp.Cached != wantCached {
					t.Fatalf("call %d cached = %v, want %v", i, resp.Cached, wantCached)
				}
				if resp.Mapping.Contact.Email != "jane@example.com" {
					t.Fatalf("call %d lost the contact block", i)
				}
			}
			if llm.callCount() != 1 || usage.count() != 1 || store.writes != 1 {
				t.Fatalf("calls=%d usage=%d writes=%d, want 1/1/1", llm.callCount(), usage.count(), store.writes)
			}
		})
	}
}

// A provider failure is never cached: the next identical request calls again.
func TestFailedAICallIsNotCached(t *testing.T) {
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"not json"}}]}`))
	}))
	defer server.Close()
	t.Setenv("OPENAI_BASE_URL", server.URL)
	ai := resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o-mini")
	store := newCachingStore(ownedTailorResume(t))
	h := newTestHandler(store, &usageProfiles{}, fakeAuth{p: paidProfile(ownerID)}, ai)
	for i := 0; i < 2; i++ {
		rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/ai/polish", strings.NewReader(`{"focus":"impact"}`)))
		if rec.Code == http.StatusOK {
			t.Fatalf("call %d succeeded on an unusable provider reply", i)
		}
	}
	if store.writes != 0 || calls < 2 {
		t.Fatalf("writes=%d provider calls=%d; a failed reply must not be cached", store.writes, calls)
	}
}
