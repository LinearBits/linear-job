package resume

import (
	"context"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

type resumeQuotaStore interface {
	ResumeSourceLimit(context.Context, string) (int, error)
}

var _ resumeQuotaStore = (*Repository)(nil)

func (h *Handler) sourceLimit(ctx context.Context, ownerID string) (int, error) {
	if store, ok := h.repo.(resumeQuotaStore); ok {
		return store.ResumeSourceLimit(ctx, ownerID)
	}
	return MaxResumesPerOwner, nil
}

func (h *Handler) handleResumeQuota(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	limit, err := h.sourceLimit(WithSourceLimit(ctx, sourceLimitForProfile(p)), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]int{"limit": limit})
}

func sourceLimitForProfile(p *jobcontract.Profile) int {
	if p == nil || p.IsAnonymous {
		return MaxResumesPerOwner
	}
	if p.ResolvedAdminRole() == jobcontract.RoleOwner && p.AccountStatus == "active" {
		return OwnerMaxResumesPerOwner
	}
	if jobcontract.EffectivePlanIDAt(p.PlanID, p.SubscriptionStatus, p.CurrentPeriodEnd, time.Now()) == "pro" {
		return ProMaxResumesPerOwner
	}
	return MaxResumesPerOwner
}
