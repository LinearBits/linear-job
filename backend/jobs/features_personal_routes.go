package jobs

import "github.com/LinearBits/linear-job/access"

// registerPersonalFeatureRoutes mounts the user-owned Career OS routes:
// application timeline, follow-up reminders, pipeline nudges, offers & comp
// calculator, interview prep notes, pipeline exports, and conversion funnel.
func (h *Handler) registerPersonalFeatureRoutes(mux access.Router) {
	mux.HandleFunc("GET /api/jobs/applications/{id}/timeline", h.handleListApplicationTimeline)
	mux.HandleFunc("POST /api/jobs/applications/{id}/timeline", h.handleCreateApplicationTimelineEvent)
	mux.HandleFunc("GET /api/jobs/applications/{id}/reminders", h.handleListApplicationReminders)
	mux.HandleFunc("POST /api/jobs/applications/{id}/reminders", h.handleCreateApplicationReminder)
	mux.HandleFunc("POST /api/jobs/reminders/{id}/complete", h.handleCompleteReminder)
	mux.HandleFunc("GET /api/jobs/pipeline/nudges", h.handlePipelineNudges)
	mux.HandleFunc("GET /api/jobs/offers", h.handleListOffers)
	mux.HandleFunc("POST /api/jobs/offers", h.handleCreateOffer)
	mux.HandleFunc("PATCH /api/jobs/offers/{id}", h.handleUpdateOffer)
	mux.HandleFunc("DELETE /api/jobs/offers/{id}", h.handleDeleteOffer)
	mux.HandleFunc("GET /api/jobs/applications/{id}/prep", h.handleListInterviewPrep)
	mux.HandleFunc("POST /api/jobs/applications/{id}/prep", h.handleCreateInterviewPrep)
	mux.HandleFunc("GET /api/jobs/prep", h.handleListAllInterviewPrep)
	mux.HandleFunc("PATCH /api/jobs/prep/{id}", h.handleUpdateInterviewPrep)
	mux.HandleFunc("DELETE /api/jobs/prep/{id}", h.handleDeleteInterviewPrep)
	mux.HandleFunc("GET /api/jobs/applications/export", h.handleExportApplications)
	mux.HandleFunc("GET /api/jobs/analytics/funnel", h.handleAnalyticsFunnel)
}
