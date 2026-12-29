package jobs

import (
	"context"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

type emailApplyRepairStore interface {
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
	repaired, err := store.RepairCanceledRetryingEmailApplies(r.Context())
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "repair failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]int{"repaired": repaired})
}
