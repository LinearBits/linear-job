package resume

import (
	"context"
	"net/http"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// SetEntitlementEngine wires résumé feature gates to Pad's plan catalog.
func (h *Handler) SetEntitlementEngine(e jobcontract.EntitlementEngine) {
	h.engine = e
}

func (h *Handler) requireResumesAccess(ctx context.Context, p *jobcontract.Profile) (int, string) {
	if code, msg := requireSignedIn(p); code != 0 {
		return code, msg
	}
	return access.Require(ctx, h.engine, p, jobcontract.FlagResumes)
}

func (h *Handler) requireAIResumeAccess(ctx context.Context, p *jobcontract.Profile) (int, string) {
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		return code, msg
	}
	if access.Has(ctx, h.engine, p, jobcontract.FlagAIResume) {
		return 0, ""
	}
	if client, err := h.resolveAIFeatureClient(ctx, p.ID, jobcontract.FeatureResume, jobcontract.ModeUser); err == nil && client != nil && client.IsPersonal() {
		return 0, ""
	}
	code, msg := access.Require(ctx, h.engine, p, jobcontract.FlagAIResume)
	if code == http.StatusForbidden {
		// No plan includes the platform's AI, so the way in is the member's own
		// provider key: say that, not "not included in any plan yet".
		return code, aiKeyRequiredMessage
	}
	return code, msg
}

// aiKeyRequiredMessage is the refusal a member without their own AI key sees.
const aiKeyRequiredMessage = "AI résumé tools run on your own provider key. Add one in Settings → AI, then try again."

// aiResumeEnabled reports whether p's résumé work may spend AI.
func (h *Handler) aiResumeEnabled(ctx context.Context, p *jobcontract.Profile) bool {
	if access.Has(ctx, h.engine, p, jobcontract.FlagAIResume) {
		return true
	}
	if client, err := h.resolveAIFeatureClient(ctx, p.ID, jobcontract.FeatureResume, jobcontract.ModeUser); err == nil && client != nil && client.IsPersonal() {
		return true
	}
	return false
}

// aiIndexingEnabled reports whether a mapping save should queue the provider
// embedding pass. The save already wrote local chunks, so without a client
// (a member with no key, now that the platform key is staff-only) the pass
// would only mark the résumé "processing" and rewrite the same chunks.
func (h *Handler) aiIndexingEnabled(ctx context.Context, p *jobcontract.Profile) bool {
	client, err := h.resolveAIFeatureClient(ctx, p.ID, jobcontract.FeatureResume, jobcontract.ModeUser)
	if err != nil || client == nil || !client.Enabled() {
		return false
	}
	return client.IsPersonal() || access.Has(ctx, h.engine, p, jobcontract.FlagAIResume)
}
