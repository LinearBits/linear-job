package jobs

import (
	"context"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// setupStatus is how far the candidate is through the guided setup: a résumé,
// target titles, the vault essentials, matching switched on, a connected Job
// Companion, and a first application kit (setupStepOrder). The MCP
// get_setup_status tool and the Get started page share it.
func (h *Handler) setupStatus(ctx context.Context, p *jobcontract.Profile) map[string]any {
	status := map[string]any{"resume": false, "preferences": false, "applyInbox": false,
		"aiApply": false, "aiApplyMode": "", "aiApplyEntitled": h.hasEntitlement(ctx, p, jobcontract.FlagAutoApply),
		"matching": false, "kit": false, "vault": false, "vaultMissing": append([]string{}, vaultEssentials...),
		"companion": false}
	if h.resumes != nil {
		if _, found, err := h.resumes.LatestResumeIDForOwner(ctx, p.ID); err == nil {
			status["resume"] = found
		}
	}
	if prefs, err := h.repo.GetApplyPreferences(ctx, p.ID); err == nil {
		status["preferences"] = len(prefs.Titles) > 0 || len(h.allTargetTitles(ctx, p.ID, prefs)) > 0
		// AI Apply is on in manual mode by default, so the step that needs the
		// candidate is the matching pass that brings it jobs.
		status["matching"] = prefs.AutopilotEnabled
	}
	if vault, err := h.repo.GetApplicantProfile(ctx, p.ID); err == nil {
		if vault != nil {
			status["applyInbox"] = vault.ApplyInboxEnabled && vault.ApplyInboxAddress != ""
		}
		missing := missingVaultEssentials(vault)
		status["vault"], status["vaultMissing"] = len(missing) == 0, missing
	}
	status["companion"] = h.companionPaired(ctx, p.ID, time.Now())
	if store, ok := h.repo.(aiApplyStore); ok {
		if settings, err := store.GetAIApplySettings(ctx, p.ID); err == nil {
			status["aiApply"] = settings.Enabled
			status["aiApplyMode"] = settings.Mode
		}
	}
	if store, ok := h.repo.(kitStore); ok {
		if kits, err := store.ListKits(ctx, p.ID, 1); err == nil {
			status["kit"] = len(kits) > 0
		}
	}
	status["steps"] = setupSteps(status)
	return status
}

func (h *Handler) handleSetupStatus(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"status": h.setupStatus(r.Context(), p)})
}
