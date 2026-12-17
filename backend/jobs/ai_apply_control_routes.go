package jobs

import "github.com/LinearBits/linear-job/access"

// registerAIApplyControlRoutes mounts the candidate's controls over AI Apply
// (answer approval, page captures, batch actions, analytics, readiness) and withdrawal by email.
func (h *Handler) registerAIApplyControlRoutes(mux access.Router) {
	mux.HandleFunc("POST /api/jobs/ai-apply/runs/{id}/approve", h.handleApproveAIApplyRun)
	mux.HandleFunc("POST /api/jobs/ai-apply/runs/batch", h.handleBatchAIApplyRuns)
	mux.HandleFunc("GET /api/jobs/ai-apply/analytics", h.handleAIApplyAnalytics)
	mux.HandleFunc("GET /api/jobs/ai-apply/readiness", h.handleAIApplyReadiness)
	mux.HandleFunc("GET /api/jobs/ai-apply/runs/{id}/screenshots/{shotId}", h.handleAIApplyScreenshot)
	mux.HandleFunc("GET /api/jobs/applications/{id}/withdraw-email", h.handleWithdrawApplicationByEmail)
	mux.HandleFunc("POST /api/jobs/applications/{id}/withdraw-email", h.handleWithdrawApplicationByEmail)
	mux.HandleFunc("POST /api/extension/v1/ai-apply/runs/{id}/proof", h.handleRunnerProofScreenshot)
}
