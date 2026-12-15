package jobs

import "context"

// autopilotPausedPersisted reads the saved pause: a paused run, or autopilot
// turned off in the preferences.
func (h *Handler) autopilotPausedPersisted(ctx context.Context, profileID string) bool {
	if store, ok := h.repo.(autopilotRunStore); ok {
		if run, err := store.GetAutopilotRun(ctx, profileID); err == nil && run.State == "paused" {
			return true
		}
	}
	if prefs, err := h.repo.GetApplyPreferences(ctx, profileID); err == nil && !prefs.AutopilotEnabled {
		return true
	}
	return false
}

func (h *Handler) persistedAutopilotRun(ctx context.Context, profileID string) AutopilotRun {
	if store, ok := h.repo.(autopilotRunStore); ok {
		if persisted, err := store.GetAutopilotRun(ctx, profileID); err == nil {
			return persisted
		}
	}
	return idleAutopilotRun()
}
