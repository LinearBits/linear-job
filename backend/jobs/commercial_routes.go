package jobs

import "github.com/LinearBits/linear-job/access"

// registerCommercialFeatureRoutes wires the commercial workflow, analytics,
// closed-loop learning, and extension intelligence routes.
func (h *Handler) registerCommercialFeatureRoutes(mux access.Router) {
	// Pipeline velocity, follow-up cadence queue & executive weekly report (#1, #4, #11).
	mux.HandleFunc("GET /api/jobs/analytics/velocity", h.handlePipelineVelocity)
	mux.HandleFunc("GET /api/jobs/pipeline/follow-up-queue", h.handleListFollowUpQueue)
	mux.HandleFunc("POST /api/jobs/follow-ups/act", h.handleFollowUpAction)
	mux.HandleFunc("GET /api/jobs/fast-track/daily-plan", h.handleDailyBattlePlan)
	mux.HandleFunc("POST /api/jobs/fast-track/playbook", h.handleRoleFastTrackPlaybook)
	mux.HandleFunc("GET /api/jobs/reports/weekly", h.handleWeeklyCareerReport)

	// AI Apply re-apply cooldown guard, ATS reliability & batch preflight auto-fix (#2, #8).
	mux.HandleFunc("POST /api/jobs/ai-apply/reapply-check", h.handleCheckReapplyConflicts)
	mux.HandleFunc("GET /api/jobs/ai-apply/ats-health", h.handleAIApplyATSHealth)
	mux.HandleFunc("POST /api/jobs/ai-apply/preflight/autofix", h.handleAIApplyPreflightAutofix)

	// Apply Inbox structured action extractor (#3).
	mux.HandleFunc("GET /api/jobs/mail/threads/{id}/extracted-actions", h.handleGetMailExtractedActions)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/apply-action", h.handleApplyMailExtractedAction)

	// Referral & Networking CRM (#5).
	mux.HandleFunc("GET /api/jobs/network/overview", h.handleNetworkOverview)
	mux.HandleFunc("POST /api/jobs/contacts/{id}/quick-outreach", h.handleQuickContactOutreach)

	// Offer linking & negotiation workbench (#7).
	mux.HandleFunc("GET /api/jobs/applications/{id}/offer", h.handleGetApplicationOffer)
	mux.HandleFunc("POST /api/jobs/offers/negotiation-plan", h.handleNegotiationPlan)

	// Answer library conflict/staleness auditor & rich extension job fit (#9).
	mux.HandleFunc("GET /api/jobs/answers/audit", h.handleAuditAnswers)
	mux.HandleFunc("POST /api/extension/v1/job-fit", h.handleExtensionJobFit)

	// Saved search webhook test delivery (#10).
	mux.HandleFunc("POST /api/jobs/saved-searches/{id}/test-webhook", h.handleTestSavedSearchWebhook)

	// Multi-round interview loop tracker & practice session debrief sync (#16, #18).
	mux.HandleFunc("GET /api/jobs/interviews/loops", h.handleListInterviewLoops)
	mux.HandleFunc("POST /api/jobs/applications/{id}/prep-from-session", h.handleSavePrepFromSession)

	// Day-1 Career Launchpad wizard (#20).
	mux.HandleFunc("POST /api/jobs/launchpad", h.handleCareerLaunchpad)
}
