package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/google/uuid"

	"github.com/LinearBits/linear-job/internal/jobai"
)

type aiProviderRoundTripFunc func(*http.Request) (*http.Response, error)

func (fn aiProviderRoundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return fn(request)
}

type memoryAIProviderStore struct {
	settings  profile.PlatformAISettings
	staffIDs  map[string]bool
	providers map[string]map[string]profile.AIProviderCredential
	active    map[string]string
}

func newMemoryAIProviderStore(staffProfileID string) *memoryAIProviderStore {
	return &memoryAIProviderStore{
		settings:  profile.PlatformAISettings{PlatformFallbackEnabled: true},
		staffIDs:  map[string]bool{staffProfileID: true},
		providers: map[string]map[string]profile.AIProviderCredential{},
		active:    map[string]string{},
	}
}

func (s *memoryAIProviderStore) GetPlatformAISettings(context.Context) (profile.PlatformAISettings, error) {
	return s.settings, nil
}

func (s *memoryAIProviderStore) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (s *memoryAIProviderStore) IsAIPlatformEligible(_ context.Context, profileID string) (bool, error) {
	return s.staffIDs[profileID], nil
}

func (s *memoryAIProviderStore) SetAIProvider(profileID, provider, apiKey, model string, setActive bool) {
	if s.providers[profileID] == nil {
		s.providers[profileID] = map[string]profile.AIProviderCredential{}
	}
	s.providers[profileID][provider] = profile.AIProviderCredential{
		Provider: provider,
		APIKey:   apiKey,
		Model:    model,
	}
	if setActive {
		s.active[profileID] = provider
	}
}

func (s *memoryAIProviderStore) SetActiveAIProvider(profileID, provider string) {
	if provider == "platform" {
		delete(s.active, profileID)
		return
	}
	s.active[profileID] = provider
}

func (s *memoryAIProviderStore) GetActiveAIProviderForProfile(_ context.Context, profileID string) (profile.AIProviderCredential, bool, error) {
	active := s.active[profileID]
	if active == "" {
		return profile.AIProviderCredential{}, false, nil
	}
	cred, ok := s.providers[profileID][active]
	return cred, ok, nil
}

func (s *memoryAIProviderStore) GetAIProviderForProfile(_ context.Context, profileID, provider string) (profile.AIProviderCredential, bool, error) {
	cred, ok := s.providers[profileID][provider]
	return cred, ok, nil
}

func (s *memoryAIProviderStore) ListAIProviderIntegrations(_ context.Context, profileID string) ([]profile.AIProviderIntegrationStatus, error) {
	active := s.active[profileID]
	var out []profile.AIProviderIntegrationStatus
	for _, cred := range s.providers[profileID] {
		out = append(out, profile.AIProviderIntegrationStatus{
			Provider:   cred.Provider,
			Configured: true,
			Active:     cred.Provider == active,
			Model:      cred.Model,
		})
	}
	return out, nil
}

func TestAIProviderConnectionsKeepPlatformSelection(t *testing.T) {
	ctx := context.Background()
	profileID := uuid.NewString()
	store := newMemoryAIProviderStore(profileID)

	store.SetAIProvider(profileID, "openai", "sk-test-only-openai-123456", "gpt-4o", true)
	first, configured, err := store.GetActiveAIProviderForProfile(ctx, profileID)
	if err != nil || !configured || first.Provider != "openai" {
		t.Fatalf("first provider active = %q, configured = %v, error = %v", first.Provider, configured, err)
	}
	store.SetActiveAIProvider(profileID, "platform")
	if active, found, err := store.GetActiveAIProviderForProfile(ctx, profileID); err != nil || found {
		t.Fatalf("platform selection left active provider %q, found = %v, error = %v", active.Provider, found, err)
	}
	store.SetAIProvider(profileID, "anthropic", "sk-ant-test-only-123456", "claude-sonnet-4-6", false)
	if active, found, err := store.GetActiveAIProviderForProfile(ctx, profileID); err != nil || found {
		t.Fatalf("second key changed platform selection to %q, found = %v, error = %v", active.Provider, found, err)
	}
	store.SetAIProvider(profileID, "openai", "sk-test-only-openai-updated-123456", "gpt-4o", false)
	providers, err := store.ListAIProviderIntegrations(ctx, profileID)
	if err != nil {
		t.Fatal(err)
	}
	if len(providers) != 2 || providers[0].Active || providers[1].Active {
		t.Fatalf("saved providers changed the platform runtime: %+v", providers)
	}
	var requestAuth, requestAnthropicKey, requestAnthropicVersion, requestModel string
	var platformRequests, anthropicRequests int
	var failAnthropic bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestAuth = r.Header.Get("Authorization")
		switch r.URL.Path {
		case "/v1/chat/completions":
			if requestAuth == "Bearer server-owned" {
				platformRequests++
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []map[string]any{{"message": map[string]string{"content": "A grounded draft."}}},
			})
		case "/v1/messages":
			anthropicRequests++
			requestAnthropicKey = r.Header.Get("x-api-key")
			requestAnthropicVersion = r.Header.Get("anthropic-version")
			var body struct {
				Model string `json:"model"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Errorf("decode Anthropic request: %v", err)
			}
			requestModel = body.Model
			if failAnthropic {
				http.Error(w, "invalid test key", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"content": []map[string]string{{"type": "text", "text": "A grounded draft."}},
			})
		default:
			http.Error(w, "wrong path", http.StatusNotFound)
		}
	}))
	defer server.Close()
	serverHost := strings.TrimPrefix(server.URL, "http://")
	originalTransport := http.DefaultTransport
	personalRequestToOpenAI := false
	personalRequestToAnthropic := false
	http.DefaultTransport = aiProviderRoundTripFunc(func(request *http.Request) (*http.Response, error) {
		if request.URL.Host != "api.openai.com" && request.URL.Host != "api.anthropic.com" && request.URL.Host != serverHost {
			return nil, fmt.Errorf("unexpected AI endpoint %q", request.URL.Host)
		}
		clone := request.Clone(request.Context())
		if request.URL.Host != serverHost {
			if request.URL.Host == "api.openai.com" {
				personalRequestToOpenAI = true
			} else {
				personalRequestToAnthropic = true
			}
			clone.URL.Scheme = "http"
			clone.URL.Host = serverHost
			clone.Host = serverHost
		}
		return originalTransport.RoundTrip(clone)
	})
	defer func() { http.DefaultTransport = originalTransport }()
	t.Setenv("OPENAI_BASE_URL", server.URL)
	platform := resumeopenai.NewClientWithKey("server-owned")
	client, err := ResolveAIClient(ctx, store, platform, profileID)
	if err != nil || client != platform {
		t.Fatalf("platform runtime selected = %v, error = %v", client == platform, err)
	}
	if answer, err := jobai.AnswerScreeningQuestion(ctx, client, "Why this role?", "Engineer", "Acme", "", ""); err != nil || answer != "A grounded draft." || requestAuth != "Bearer server-owned" {
		t.Fatalf("platform draft did not reach the platform account: answer = %q, error = %v", answer, err)
	}

	store.SetActiveAIProvider(profileID, "openai")
	client, err = ResolveAIClient(ctx, store, platform, profileID)
	if err != nil || client == nil || client == platform || client.Provider() != "openai" {
		t.Fatalf("personal OpenAI runtime provider = %q, error = %v", client.Provider(), err)
	}
	if answer, err := jobai.AnswerScreeningQuestion(ctx, client, "Why this role?", "Engineer", "Acme", "", ""); err != nil || answer != "A grounded draft." || requestAuth != "Bearer sk-test-only-openai-updated-123456" || !personalRequestToOpenAI {
		t.Fatalf("personal draft did not reach the selected account: answer = %q, error = %v", answer, err)
	}

	store.SetActiveAIProvider(profileID, "anthropic")
	credential, configured, err := store.GetActiveAIProviderForProfile(ctx, profileID)
	if err != nil || !configured || credential.Provider != "anthropic" || credential.APIKey != "sk-ant-test-only-123456" {
		t.Fatalf("active personal provider = %q, configured = %v, error = %v", credential.Provider, configured, err)
	}
	client, err = ResolveAIClient(ctx, store, platform, profileID)
	if err != nil || client == nil || client.Provider() != "anthropic" {
		t.Fatalf("personal runtime provider = %q, error = %v", client.Provider(), err)
	}
	if answer, err := jobai.AnswerScreeningQuestion(ctx, client, "Why this role?", "Engineer", "Acme", "", ""); err != nil || answer != "A grounded draft." || !personalRequestToAnthropic || requestAnthropicKey != "sk-ant-test-only-123456" || requestAnthropicVersion == "" || requestAuth != "" || requestModel != "claude-sonnet-4-6" {
		t.Fatalf("personal Anthropic draft did not reach the selected account: answer = %q, error = %v, routed = %v, native auth = %v, bearer auth = %v, model = %q", answer, err, personalRequestToAnthropic, requestAnthropicKey != "", requestAuth != "", requestModel)
	}
	failAnthropic = true
	if _, err := jobai.AnswerScreeningQuestion(ctx, client, "Why this role?", "Engineer", "Acme", "", ""); err == nil || platformRequests != 1 || anthropicRequests != 2 {
		t.Fatalf("failed personal provider switched to platform: error = %v, platform requests = %d, Anthropic requests = %d", err, platformRequests, anthropicRequests)
	}
	store.SetActiveAIProvider(profileID, "platform")
	client, err = ResolveAIClient(ctx, store, platform, profileID)
	if err != nil || client != platform {
		t.Fatalf("return to platform runtime selected = %v, error = %v", client == platform, err)
	}
}
