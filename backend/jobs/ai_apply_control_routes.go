package jobs

import (
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// registerAIApplyControlRoutes mounts the candidate's controls over AI Apply
// (answer approval, page captures, batch actions, analytics, readiness) and withdrawal by email.
func (h *Handler) registerAIApplyControlRoutes(mux access.Router) {
	mux.HandleFunc("GET /api/jobs/ai-apply/runs/{id}", h.handleGetAIApplyRun)
	mux.HandleFunc("GET /api/jobs/ai-apply/runs/{id}/submitted-resume", h.handleSubmittedResume)
	mux.HandleFunc("POST /api/jobs/ai-apply/runs/{id}/approve", h.handleApproveAIApplyRun)
	mux.HandleFunc("POST /api/jobs/ai-apply/runs/{id}/answer", h.handleAnswerAIApplyRun)
	mux.HandleFunc("POST /api/jobs/ai-apply/runs/batch", h.handleBatchAIApplyRuns)
	mux.HandleFunc("GET /api/jobs/ai-apply/analytics", h.handleAIApplyAnalytics)
	mux.HandleFunc("GET /api/jobs/ai-apply/readiness", h.handleAIApplyReadiness)
	mux.HandleFunc("GET /api/jobs/ai-apply/runs/{id}/screenshots/{shotId}", h.handleAIApplyScreenshot)
	mux.HandleFunc("GET /api/jobs/applications/{id}/withdraw-email", h.handleWithdrawApplicationByEmail)
	mux.HandleFunc("POST /api/jobs/applications/{id}/withdraw-email", h.handleWithdrawApplicationByEmail)
	mux.HandleFunc("POST /api/extension/v1/ai-apply/runs/{id}/proof", h.handleRunnerProofScreenshot)
}

// aiApplyRunFromPath loads the caller's run named in the path. Every write on a
// run is the candidate's own act, so a support session may only read.
func (h *Handler) aiApplyRunFromPath(w http.ResponseWriter, r *http.Request) (*jobcontract.Profile, aiApplyStore, *AIApplyRun, bool) {
	p, ok := h.requireSignedIn(w, r)
	if !ok || r.Method != http.MethodGet && h.refuseWhileImpersonating(w, r) {
		return nil, nil, nil, false
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return nil, nil, nil, false
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid run id")
		return nil, nil, nil, false
	}
	run, err := store.GetAIApplyRun(r.Context(), p.ID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "run query failed")
		return nil, nil, nil, false
	}
	if run == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return nil, nil, nil, false
	}
	return p, store, run, true
}

func (h *Handler) handleGetAIApplyRun(w http.ResponseWriter, r *http.Request) {
	_, _, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, run)
}
