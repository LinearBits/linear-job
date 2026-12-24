package jobs

import (
	"context"
	"net/http"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// Feature access states for GET /api/jobs/access.
const (
	featureGranted     = "granted"     // the account holds it
	featureUpgrade     = "upgrade"     // a plan grants it; the account's does not
	featureUnavailable = "unavailable" // no plan grants it yet; upgrading would not help
	featureSignIn      = "signin"      // a guest; signing in comes first
	featureUnknown     = "unknown"     // the plan could not be read; ask again
)

// FeatureAccess is one Jobs feature gate as the server enforces it.
type FeatureAccess struct {
	Allowed bool   `json:"allowed"`
	State   string `json:"state"`
	Message string `json:"message,omitempty"`
}

// jobsFeatures are the gates the Jobs UI shows: ai_resume (AI résumé tools:
// cover-letter generation, ATS score, résumé AI rewrite), auto_apply,
// resumes and jobtrace.
var jobsFeatures = []string{
	jobcontract.FlagAIResume, jobcontract.FlagAutoApply, jobcontract.FlagResumes, jobcontract.FlagJobtrace,
}

// handleFeatureAccess answers the Jobs feature gates for the caller, so the
// UI's locked states read the server's decision (and its reason) instead of a
// client-side guess. A guest gets every feature in the "signin" state.
func (h *Handler) handleFeatureAccess(w http.ResponseWriter, r *http.Request) {
	var p *jobcontract.Profile
	if h.auth != nil {
		if session, code, _ := h.auth.ProfileFromRequest(r.Context(), r); code == 0 && session != nil && !session.IsAnonymous {
			p = session
		}
	}
	w.Header().Set("Cache-Control", "private, no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"features": h.featureAccess(r.Context(), p)})
}

// featureAccess is every Jobs feature gate for p; nil p is a guest.
func (h *Handler) featureAccess(ctx context.Context, p *jobcontract.Profile) map[string]FeatureAccess {
	features := make(map[string]FeatureAccess, len(jobsFeatures))
	for _, flag := range jobsFeatures {
		if p == nil {
			features[flag] = FeatureAccess{State: featureSignIn, Message: "sign in required"}
			continue
		}
		if flag == jobcontract.FlagAIResume {
			if ai, err := h.resolveAIFeatureClient(ctx, p.ID, FeatureResume, ModeUser); err == nil && ai != nil && ai.Enabled() && ai.IsPersonal() {
				features[flag] = FeatureAccess{Allowed: true, State: featureGranted}
				continue
			}
		}
		features[flag] = featureAccessFrom(access.Require(ctx, h.engine, p, flag))
	}
	return features
}

func featureAccessFrom(code int, message string) FeatureAccess {
	switch code {
	case 0:
		return FeatureAccess{Allowed: true, State: featureGranted}
	case http.StatusPaymentRequired:
		return FeatureAccess{State: featureUpgrade, Message: message}
	case http.StatusForbidden:
		return FeatureAccess{State: featureUnavailable, Message: message}
	default:
		return FeatureAccess{State: featureUnknown, Message: "access could not be checked"}
	}
}
