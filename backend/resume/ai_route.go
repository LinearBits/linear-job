package resume

import (
	"log/slog"
	"net/http"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// Sources reported by GET /api/resumes/ai-route.
const (
	aiRouteSourceBYOK     = "byok"
	aiRouteSourcePlatform = "platform"
	aiRouteSourceNone     = "none"
)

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

	client, err := h.resolveAIClient(ctx, p.ID)
	if err != nil {
		slog.Warn("resume: resolve AI route", "profile_id", p.ID, "err", err)
		httputil.WriteJSON(w, http.StatusOK, route)
		return
	}
	if client == nil || !client.Enabled() {
		httputil.WriteJSON(w, http.StatusOK, route)
		return
	}
	// Mirror requireAIResumeAccess: a personal key unlocks the tools on its
	// own; the platform client also needs the AI résumé entitlement.
	if code, _ := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteJSON(w, http.StatusOK, route)
		return
	}
	source := aiRouteSourceBYOK
	if !client.IsPersonal() {
		source = aiRouteSourcePlatform
		if !access.Has(ctx, h.engine, p, entitlement.FlagAIResume) {
			httputil.WriteJSON(w, http.StatusOK, route)
			return
		}
	}
	route.Available = true
	route.Source = source
	route.Provider = client.Provider()
	route.Model = client.Model()
	httputil.WriteJSON(w, http.StatusOK, route)
}
