package resume

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/llm"

	"github.com/LinearBits/linear-job/access"
)

// Sources reported by GET /api/resumes/ai-route.
const (
	aiRouteSourceBYOK     = "byok"
	aiRouteSourcePlatform = "platform"
	aiRouteSourceNone     = "none"
)

var (
	errAIProviderDisabled      = errors.New("AI provider is disabled by the platform administrator")
	errAIProviderNotConfigured = errors.New("requested AI provider is not configured")
)

func writeAIRouteErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, errAIProviderDisabled):
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", err.Error())
	case errors.Is(err, errAIProviderNotConfigured):
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", err.Error())
	default:
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
	}
}

// resumeAIRoute says which AI the studio's interactive calls (feature
// "resume", user mode) would use. It never carries a key.
type resumeAIRoute struct {
	Available    bool                   `json:"available"`
	Source       string                 `json:"source"`
	Provider     string                 `json:"provider"`
	Model        string                 `json:"model"`
	Staff        bool                   `json:"staff"`
	HostedDrafts *entitlement.Allowance `json:"hostedDrafts,omitempty"`
}

// The route indicator and the upload handlers must agree. A plan entitlement
// alone is never a credential. The resolver enforces platform eligibility.
func (h *Handler) resumeParseClient(ctx context.Context, p *entitlement.Profile) (*llm.Client, error) {
	client, err := h.resolveAIClient(ctx, p.ID)
	if err != nil || !client.Enabled() {
		return nil, err
	}
	if !client.IsPersonal() && !access.Has(ctx, h.engine, p, entitlement.FlagAIResume) {
		return nil, nil
	}
	return client, nil
}

func (h *Handler) requireResumeParseClient(w http.ResponseWriter, r *http.Request, p *entitlement.Profile) *llm.Client {
	client, err := h.resumeParseClient(r.Context(), p)
	if err != nil {
		writeResumeExtractionErr(w, extractionOutcome{http.StatusServiceUnavailable, "resume_ai_unavailable",
			"Could not check your AI provider. Try again or check Settings → AI."})
		return nil
	}
	if client == nil {
		writeResumeExtractionErr(w, extractionOutcome{http.StatusForbidden, "resume_ai_key_required",
			"Connect an LLM API key in Settings → AI to read a résumé."})
		return nil
	}
	return client
}

// handleGetAIRoute answers from the same resolver and entitlement gate the AI
// routes use, without calling a provider. Guests get 200 with nothing
// available, so the studio can render one shape for everyone.
func (h *Handler) handleGetAIRoute(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	route := resumeAIRoute{Source: aiRouteSourceNone}
	w.Header().Set("Cache-Control", "no-store")
	if h.auth == nil {
		httputil.WriteJSON(w, http.StatusOK, route)
		return
	}
	p, code, _ := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 || p == nil || p.IsAnonymous {
		httputil.WriteJSON(w, http.StatusOK, route)
		return
	}
	route.Staff = p.HasStaffEntitlements()
	route.HostedDrafts = h.HostedDraftUsage(ctx, p)

	if code, _ := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteJSON(w, http.StatusOK, route)
		return
	}
	client, err := h.resumeParseClient(ctx, p)
	if err != nil {
		slog.WarnContext(r.Context(), "resume: resolve AI route", "profile_id", p.ID, "err", err)
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "Could not check your AI provider. Try again.")
		return
	}
	if client == nil {
		httputil.WriteJSON(w, http.StatusOK, route)
		return
	}
	source := aiRouteSourceBYOK
	if !client.IsPersonal() {
		source = aiRouteSourcePlatform
	}
	route.Available = true
	route.Source = source
	route.Provider = client.Provider()
	route.Model = client.Model()
	httputil.WriteJSON(w, http.StatusOK, route)
}

func (h *Handler) resolveAIClientWithOverride(ctx context.Context, profileID, providerOverride, modelOverride string) (*llm.Client, error) {
	providerOverride = strings.ToLower(strings.TrimSpace(providerOverride))
	modelOverride = strings.TrimSpace(modelOverride)
	if providerOverride != "" && providerOverride != "default" && h.profiles != nil {
		if settingsStore, ok := h.profiles.(interface {
			GetPlatformAISettings(ctx context.Context) (entitlement.PlatformAISettings, error)
		}); ok {
			settings, err := settingsStore.GetPlatformAISettings(ctx)
			if err != nil {
				return nil, err
			}
			for _, disabled := range settings.DisabledProviders {
				if strings.EqualFold(strings.TrimSpace(disabled), providerOverride) {
					return nil, fmt.Errorf("%w: %s", errAIProviderDisabled, providerOverride)
				}
			}
		}
		if lookup, ok := h.profiles.(aiSpecificProviderLookup); ok {
			cred, configured, err := lookup.GetAIProviderForProfile(ctx, profileID, providerOverride)
			if err != nil {
				return nil, err
			}
			if !configured || (strings.TrimSpace(cred.APIKey) == "" && !llm.IsKeyOptionalProvider(cred.Provider)) {
				return nil, fmt.Errorf("%w: %s", errAIProviderNotConfigured, providerOverride)
			}
			model := modelOverride
			if model == "" {
				model = cred.Model
			}
			return llm.NewClientForProviderWithConfig(llm.ProviderConfig{
				Provider:   cred.Provider,
				APIKey:     cred.APIKey,
				Model:      model,
				BaseURL:    cred.BaseURL,
				AllowLocal: llm.LocalEndpointsAllowed(),
			})
		}
		return nil, fmt.Errorf("%w: %s", errAIProviderNotConfigured, providerOverride)
	}
	client, err := h.resolveAIFeatureClient(ctx, profileID, entitlement.FeatureResume)
	if err != nil || client == nil {
		return client, err
	}
	if modelOverride != "" {
		client = client.WithModel(modelOverride)
	}
	return client, nil
}
