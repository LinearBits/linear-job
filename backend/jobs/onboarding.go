package jobs

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// setupStatus is how far the candidate is through the guided setup: a résumé,
// target titles, the vault essentials, AI Apply enabled, a connected Job
// Companion, and a first application kit (setupStepOrder). The MCP
// get_setup_status tool and the Get started page share it.
func (h *Handler) setupStatus(ctx context.Context, p *jobcontract.Profile) map[string]any {
	entitled := h.hasEntitlement(ctx, p, jobcontract.FlagAutoApply)
	status := map[string]any{"resume": false, "preferences": false, "applyInbox": false,
		"aiApply": false, "aiApplyMode": "", "aiApplyEntitled": entitled,
		"matching": false, "kit": false, "vault": false, "vaultMissing": append([]string{}, vaultEssentials...),
		"companion": false}
	if h.resumes != nil {
		if _, found, err := h.resumes.LatestResumeIDForOwner(ctx, p.ID); err == nil {
			status["resume"] = found
		}
	}
	if h.repo != nil {
		if prefs, err := h.repo.GetApplyPreferences(ctx, p.ID); err == nil {
			titles := prefs.Titles
			if len(titles) == 0 {
				if titles, err = h.allTargetTitles(ctx, p.ID, prefs); err != nil {
					slog.WarnContext(ctx, "jobs: setup status role titles unavailable", "profile", p.ID, "error", err)
				}
			}
			status["preferences"] = len(titles) > 0
		}
		if vault, err := h.repo.GetApplicantProfile(ctx, p.ID); err == nil {
			if vault != nil {
				status["applyInbox"] = vault.ApplyInboxEnabled && vault.ApplyInboxAddress != ""
			}
			missing := missingVaultEssentials(vault)
			status["vault"], status["vaultMissing"] = len(missing) == 0, missing
		}
	}
	status["companion"] = h.companionPaired(ctx, p.ID, time.Now())
	if store := h.storesView().aiApplyStore; store != nil {
		if settings, err := store.GetAIApplySettings(ctx, p.ID); err == nil {
			status["aiApply"] = settings.Enabled
			status["matching"] = settings.Enabled && entitled
			status["aiApplyMode"] = settings.Mode
		}
	}
	if store := h.storesView().kitStore; store != nil {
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
