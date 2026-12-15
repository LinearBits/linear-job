package resume

import (
	"context"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

type credentialResolverProfiles struct {
	active        profile.AIProviderCredential
	activeFound   bool
	legacyKey     string
	legacyReads   int
	savedProvider bool
	staff         bool
}

func (p *credentialResolverProfiles) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return p.staff, nil
}

func (p *credentialResolverProfiles) GetActiveAIProviderForProfile(
	context.Context, string,
) (profile.AIProviderCredential, bool, error) {
	return p.active, p.activeFound, nil
}

func (p *credentialResolverProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	p.legacyReads++
	return p.legacyKey, p.legacyKey != "", nil
}

func (p *credentialResolverProfiles) ListAIProviderIntegrations(context.Context, string) ([]profile.AIProviderIntegrationStatus, error) {
	if p.savedProvider {
		return []profile.AIProviderIntegrationStatus{{Provider: "openai", Configured: true}}, nil
	}
	return nil, nil
}

func TestResolveAIClientRespectsPlatformSelection(t *testing.T) {
	profiles := &credentialResolverProfiles{legacyKey: "legacy-key", savedProvider: true, staff: true}
	platform := resumeopenai.NewClientWithKey("platform-key")
	client, err := (&Handler{profiles: profiles, ai: platform}).resolveAIClient(context.Background(), "profile-id")
	if err != nil || client != platform || profiles.legacyReads != 0 {
		t.Fatalf("platform selection: client=%v legacy reads=%d err=%v", client, profiles.legacyReads, err)
	}
	profiles.staff = false
	if client, err := (&Handler{profiles: profiles, ai: platform}).resolveAIClient(context.Background(), "profile-id"); err != nil || client != nil {
		t.Fatalf("member platform selection: client=%v err=%v", client, err)
	}
}

func TestResolveAIClientUsesActiveProvider(t *testing.T) {
	profiles := &credentialResolverProfiles{
		active: profile.AIProviderCredential{
			Provider: "anthropic", APIKey: "test-key", Model: "claude-sonnet-4-6",
		},
		activeFound: true,
		legacyKey:   "legacy-key",
	}
	client, err := (&Handler{profiles: profiles}).resolveAIClient(context.Background(), "profile-id")
	if err != nil || client == nil {
		t.Fatalf("resolve active provider: client=%v err=%v", client, err)
	}
	if client.Provider() != "anthropic" || client.Model() != "claude-sonnet-4-6" {
		t.Fatalf("unexpected active provider: %s %s", client.Provider(), client.Model())
	}
	if profiles.legacyReads != 0 {
		t.Fatalf("read legacy key despite active provider: %d", profiles.legacyReads)
	}
}

func TestResolveAIClientFallsBackToLegacyProfileKey(t *testing.T) {
	profiles := &credentialResolverProfiles{legacyKey: "legacy-key"}
	client, err := (&Handler{profiles: profiles}).resolveAIClient(context.Background(), "profile-id")
	if err != nil || client == nil || !client.Enabled() {
		t.Fatalf("resolve legacy key: client=%v err=%v", client, err)
	}
	if client.Provider() != "openai" || profiles.legacyReads != 1 {
		t.Fatalf("legacy fallback: provider=%s reads=%d", client.Provider(), profiles.legacyReads)
	}
}

func TestResolveAIClientRejectsEmptyActiveProviderKey(t *testing.T) {
	profiles := &credentialResolverProfiles{
		active:      profile.AIProviderCredential{Provider: "openai"},
		activeFound: true,
		legacyKey:   "legacy-key",
	}
	client, err := (&Handler{profiles: profiles}).resolveAIClient(context.Background(), "profile-id")
	if client != nil || err == nil || !strings.Contains(err.Error(), "key unavailable") {
		t.Fatalf("expected unavailable active key: client=%v err=%v", client, err)
	}
	if profiles.legacyReads != 0 {
		t.Fatalf("read legacy key after invalid active provider: %d", profiles.legacyReads)
	}
}
