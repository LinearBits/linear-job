package jobs

import (
	"context"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

type emailApplyRepairStore interface {
	CountCanceledRetryingEmailApplies(ctx context.Context) (int, error)
	RepairCanceledRetryingEmailApplies(ctx context.Context) (int, error)
}

func (h *Handler) handleAdminRepairCanceledEmailApplies(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	store := h.storesView().emailApplyRepairStore
	if store == nil || (isDBChecked(h.repo) && !storeHasDB(h.repo)) {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	dryRun := r.URL.Query().Get("dryRun") == "true" || r.URL.Query().Get("dryRun") == "1"
	if dryRun {
		count, err := store.CountCanceledRetryingEmailApplies(r.Context())
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "repair count failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"dryRun": true, "wouldRepair": count})
		return
	}
	repaired, err := store.RepairCanceledRetryingEmailApplies(r.Context())
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "repair failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]int{"repaired": repaired})
}
