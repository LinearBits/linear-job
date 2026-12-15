package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// routeProfiles is a persistent-looking profiles store: it answers the staff
// question, so the resolver applies the staff-only platform rule.
type routeProfiles struct {
	staff          bool
	active         profile.AIProviderCredential
	activeFound    bool
	platformToggle bool
}

func (*routeProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (p *routeProfiles) GetActiveAIProviderForProfile(context.Context, string) (profile.AIProviderCredential, bool, error) {
	return p.active, p.activeFound, nil
}

func (p *routeProfiles) GetPlatformAISettings(context.Context) (profile.PlatformAISettings, error) {
	return profile.PlatformAISettings{PlatformFallbackEnabled: p.platformToggle}, nil
}

func (p *routeProfiles) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return p.staff, nil
}

func getAIRoute(t *testing.T, h *Handler) (resumeAIRoute, string) {
	t.Helper()
	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/ai-route", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	var raw map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("decode: %v", err)
	}
	for _, field := range []string{"available", "source", "provider", "model", "staff"} {
		if _, ok := raw[field]; !ok {
			t.Fatalf("response is missing %q: %s", field, rec.Body.String())
		}
	}
	if len(raw) != 5 {
		t.Fatalf("response carries extra fields: %s", rec.Body.String())
	}
	var route resumeAIRoute
	_ = json.Unmarshal(rec.Body.Bytes(), &route)
	return route, rec.Body.String()
}

func TestAIRouteGuestSeesNothing(t *testing.T) {
	platform := resumeopenai.NewClientWithKey("platform-key")
	h := newTestHandler(&fakeStore{}, &routeProfiles{staff: true}, fakeAuth{p: anonProfile("anon")}, platform)
	route, _ := getAIRoute(t, h)
	if route.Available || route.Source != aiRouteSourceNone || route.Staff || route.Provider != "" || route.Model != "" {
		t.Fatalf("guest route = %+v", route)
	}
}

func TestAIRouteMemberWithOwnKeyIsBYOK(t *testing.T) {
	platform := resumeopenai.NewClientWithKey("platform-key")
	profiles := &routeProfiles{
		active:      profile.AIProviderCredential{Provider: "anthropic", APIKey: "member-secret-key", Model: "claude-sonnet-4-6"},
		activeFound: true,
	}
	free := &profile.Profile{ID: ownerID, PlanID: "free"}
	h := newTestHandler(&fakeStore{}, profiles, fakeAuth{p: free}, platform)
	route, body := getAIRoute(t, h)
	want := resumeAIRoute{Available: true, Source: aiRouteSourceBYOK, Provider: "anthropic", Model: "claude-sonnet-4-6"}
	if route != want {
		t.Fatalf("route = %+v, want %+v", route, want)
	}
	if strings.Contains(body, "member-secret-key") || strings.Contains(body, "platform-key") {
		t.Fatalf("route leaked a key: %s", body)
	}
}

func TestAIRouteStaffUsesPlatform(t *testing.T) {
	platform := resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o-mini")
	owner := &profile.Profile{ID: ownerID, AdminRole: profile.RoleOwner}
	h := newTestHandler(&fakeStore{}, &routeProfiles{staff: true}, fakeAuth{p: owner}, platform)
	route, body := getAIRoute(t, h)
	want := resumeAIRoute{Available: true, Source: aiRouteSourcePlatform, Provider: "openai", Model: "gpt-4o-mini", Staff: true}
	if route != want {
		t.Fatalf("route = %+v, want %+v", route, want)
	}
	if strings.Contains(body, "platform-key") {
		t.Fatalf("route leaked the platform key: %s", body)
	}
}

// A paying member without a key gets no platform AI, whatever the old admin
// fallback toggle says.
func TestAIRouteMemberWithoutKeyHasNoPlatform(t *testing.T) {
	platform := resumeopenai.NewClientWithKey("platform-key")
	h := newTestHandler(&fakeStore{}, &routeProfiles{platformToggle: true}, fakeAuth{p: paidProfile(ownerID)}, platform)
	route, _ := getAIRoute(t, h)
	if route.Available || route.Source != aiRouteSourceNone || route.Staff {
		t.Fatalf("member without key route = %+v, want none", route)
	}
}

// /api/resumes/ai-route sits under /api/resumes/{id}; the literal must win.
func TestAIRouteIsNotCapturedByTheResumeIDPattern(t *testing.T) {
	store := &fakeStore{resume: &Resume{ID: "ai-route", OwnerProfileID: ownerID, Mapping: fullMapping(t)}}
	h := newTestHandler(store, &routeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	_, body := getAIRoute(t, h)
	if strings.Contains(body, "Jane") {
		t.Fatalf("ai-route was served as a résumé lookup: %s", body)
	}
}

// Members without a key hit the BYOK message on every AI route.
func TestAINotConfiguredTellsMembersToBringAKey(t *testing.T) {
	platform := resumeopenai.NewClientWithKey("platform-key")
	store := &fakeStore{resume: ownedTailorResume(t)}
	h := newTestHandler(store, &routeProfiles{platformToggle: true}, fakeAuth{p: paidProfile(ownerID)}, platform)
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/ai/polish", strings.NewReader(`{"focus":"impact"}`)))
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "Settings → AI") {
		t.Fatalf("status = %d body = %s, want 503 with the BYOK message", rec.Code, rec.Body.String())
	}
}
