package jobs

import (
	"context"
	"os"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// fakeAIKeys implements the AIKeyStore seam (per-profile BYOK OpenAI key lookup)
// used by resolveAllowedAI.
type fakeAIKeys struct {
	key   string
	ok    bool
	err   error
	staff bool
}

func (f fakeAIKeys) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return f.key, f.ok, f.err
}

// IsAIPlatformEligible answers the staff question: only staff spend the platform key.
func (f fakeAIKeys) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return f.staff, nil
}

// The resolved-client gate protects the shared platform LLM budget. Only staff
// spend it; every member, Pro included, brings their own key.
func TestResolveAllowedAIGate(t *testing.T) {
	t.Setenv("BILLING_DEV_UNLOCK", "")
	tests := []struct {
		name      string
		keys      AIKeyStore
		planID    string
		subStatus string
		want      bool
	}{
		{
			name:      "free non-BYOK user is denied",
			keys:      fakeAIKeys{ok: false},
			planID:    "free",
			subStatus: "",
			want:      false,
		},
		{
			name:      "free user with a BYOK key is allowed",
			keys:      fakeAIKeys{key: "sk-user-owned", ok: true},
			planID:    "free",
			subStatus: "",
			want:      true,
		},
		{
			name:      "entitled Pro member (no BYOK) gets no platform AI",
			keys:      fakeAIKeys{ok: false},
			planID:    "pro",
			subStatus: "active",
			want:      false,
		},
		{
			name:      "entitled staff (no BYOK) uses platform AI",
			keys:      fakeAIKeys{ok: false, staff: true},
			planID:    "pro",
			subStatus: "active",
			want:      true,
		},
		{
			name:      "lapsed Pro without BYOK falls back to denied",
			keys:      fakeAIKeys{ok: false},
			planID:    "pro",
			subStatus: "canceled",
			want:      false,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			platform := resumeopenai.NewClientWithKey("server-owned")
			h := newTestHandler(nil, nil, nil, tc.keys, platform, nil)
			client, err := h.resolveAllowedAI(context.Background(), &profile.Profile{ID: testProfileID, PlanID: tc.planID, SubscriptionStatus: tc.subStatus})
			if err != nil || (client != nil) != tc.want {
				t.Fatalf("resolved client = %v, error = %v, want available = %v", client != nil, err, tc.want)
			}
			if key, ok := tc.keys.(fakeAIKeys); ok && key.ok && client == platform {
				t.Fatal("personal key routed to the platform account")
			}
		})
	}
}

// A present-but-blank BYOK key must not count as BYOK — the user still needs
// the ai_resume entitlement, so a free user with an empty key is denied.
func TestResolveAllowedAIGateBlankKeyNotByok(t *testing.T) {
	t.Setenv("BILLING_DEV_UNLOCK", "")
	h := newTestHandler(nil, nil, nil, fakeAIKeys{key: "   ", ok: true}, resumeopenai.NewClientWithKey("server-owned"), nil)
	client, err := h.resolveAllowedAI(context.Background(), &profile.Profile{ID: testProfileID, PlanID: "free"})
	if client != nil || err != nil {
		t.Fatal("blank key gave a free user access to platform AI")
	}
}

type fakeProviderKeys struct {
	fakeAIKeys
	active      profile.AIProviderCredential
	activeFound bool
}

type fakeProviderListKeys struct {
	fakeProviderKeys
	providers []profile.AIProviderIntegrationStatus
}

func (f fakeProviderListKeys) ListAIProviderIntegrations(context.Context, string) ([]profile.AIProviderIntegrationStatus, error) {
	return f.providers, nil
}

func TestPlatformRuntimeDoesNotUseAStoredLegacyKey(t *testing.T) {
	ctx := context.Background()
	keys := fakeProviderListKeys{
		fakeProviderKeys: fakeProviderKeys{fakeAIKeys: fakeAIKeys{key: "legacy-owned", ok: true, staff: true}},
		providers:        []profile.AIProviderIntegrationStatus{{Provider: "openai", Configured: true, Model: "gpt-4o"}},
	}
	platform := resumeopenai.NewClientWithKey("server-owned")
	client, err := ResolveAIClient(ctx, keys, platform, testProfileID)
	if err != nil || client != platform {
		t.Fatalf("platform runtime resolved client=%v err=%v", client, err)
	}
	h := newTestHandler(nil, nil, nil, keys, platform, nil)
	if client, err := h.resolveAllowedAI(ctx, &profile.Profile{ID: testProfileID, PlanID: "free"}); client != nil || err != nil {
		t.Fatal("free account must not use platform AI after switching away from a saved key")
	}
	if client, err := h.resolveAllowedAI(ctx, &profile.Profile{ID: testProfileID, PlanID: "pro", SubscriptionStatus: "active"}); client != platform || err != nil {
		t.Fatal("entitled staff account should use platform AI")
	}
	keys.staff = false
	h = newTestHandler(nil, nil, nil, keys, platform, nil)
	if client, err := h.resolveAllowedAI(ctx, &profile.Profile{ID: testProfileID, PlanID: "pro", SubscriptionStatus: "active"}); client != nil || err != nil {
		t.Fatal("a Pro member without their own key must not use platform AI")
	}
}

func (f fakeProviderKeys) GetActiveAIProviderForProfile(context.Context, string) (profile.AIProviderCredential, bool, error) {
	return f.active, f.activeFound, nil
}

func TestResolveAIClientProviderAndLegacyFallback(t *testing.T) {
	ctx := context.Background()
	legacy := fakeProviderKeys{fakeAIKeys: fakeAIKeys{key: "legacy-owned", ok: true}}
	client, err := ResolveAIClient(ctx, legacy, nil, testProfileID)
	if err != nil || client == nil || client.Provider() != "openai" {
		t.Fatalf("legacy fallback: client=%v err=%v", client, err)
	}
	if allowed, err := newTestHandler(nil, nil, nil, legacy, nil, nil).resolveAllowedAI(ctx, &profile.Profile{ID: testProfileID, PlanID: "free"}); allowed == nil || err != nil {
		t.Fatal("legacy key should allow free BYOK user")
	}

	active := fakeProviderKeys{
		fakeAIKeys: fakeAIKeys{key: "legacy-owned", ok: true},
		active: profile.AIProviderCredential{
			Provider: "anthropic", APIKey: "active-owned", Model: "claude-sonnet-4-6",
		},
		activeFound: true,
	}
	client, err = ResolveAIClient(ctx, active, nil, testProfileID)
	if err != nil || client == nil || client.Provider() != "anthropic" {
		t.Fatalf("active provider: client=%v err=%v", client, err)
	}

	active.active.APIKey = ""
	client, err = ResolveAIClient(ctx, active, nil, testProfileID)
	if client != nil || err == nil || !strings.Contains(err.Error(), "key unavailable") {
		t.Fatalf("empty active credential: client=%v err=%v", client, err)
	}
	if allowed, _ := newTestHandler(nil, nil, nil, active, nil, nil).resolveAllowedAI(ctx, &profile.Profile{ID: testProfileID, PlanID: "free"}); allowed != nil {
		t.Fatal("empty active credential must not unlock shared AI")
	}
}

func TestHandleReviewDeckGatesSharedAIAndBreaksOnSpendGuardErrors(t *testing.T) {
	raw, err := os.ReadFile("preferences_review.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(raw)
	for _, needle := range []string{
		`h.resolveAllowedAI(ctx, p)`,
		`errors.Is(err, aispend.ErrKillSwitch)`,
		`errors.Is(err, aispend.ErrSpendCeiling)`,
	} {
		if !strings.Contains(src, needle) {
			t.Errorf("preferences_review.go missing %q", needle)
		}
	}
}

// ResolveAIClient uses the selected personal provider or platform client.
// Legacy OpenAI keys remain available until a provider selection is saved.
// Callers outside this package use it to share the same routing rules.
func ResolveAIClient(ctx context.Context, profiles AIKeyStore, fallback *resumeopenai.Client, profileID string) (*resumeopenai.Client, error) {
	mode := ModeUser
	if _, ok := profiles.(platformAISettingsLookupStore); !ok {
		mode = ModeBackground
	}
	return ResolveAIFeatureClient(ctx, profiles, fallback, profileID, FeatureResume, mode)
}
