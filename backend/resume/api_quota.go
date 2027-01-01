package resume

import (
	"context"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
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
	limit, err := h.sourceLimit(WithSourceLimit(ctx, h.profileSourceLimit(ctx, p)), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]int{"limit": limit})
}

func (h *Handler) profileSourceLimit(ctx context.Context, p *jobcontract.Profile) int {
	limit := sourceLimitForProfile(p)
	if h.engine == nil || p == nil || p.IsAnonymous || p.HasStaffEntitlements() {
		return limit
	}
	configured := h.engine.MeterLimit(ctx, access.Options(p), access.MeterResumeSlots)
	if configured == jobcontract.Unlimited {
		return OwnerMaxResumesPerOwner
	}
	if configured > 0 {
		return configured
	}
	return limit
}

func sourceLimitForProfile(p *jobcontract.Profile) int {
	if p == nil || p.IsAnonymous {
		return MaxResumesPerOwner
	}
	if p.HasStaffEntitlements() && !p.IsSuspended() {
		return OwnerMaxResumesPerOwner
	}
	if jobcontract.EffectivePlanIDAt(p.PlanID, p.SubscriptionStatus, p.CurrentPeriodEnd, time.Now()) == "pro" {
		return ProMaxResumesPerOwner
	}
	return MaxResumesPerOwner
}
