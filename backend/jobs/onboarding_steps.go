package jobs

import (
	"context"
	"strings"
	"time"
)

// setupStepOrder is the guided setup, in order: what the Get started page
// walks through and what get_setup_status reports as steps. The vault
// essentials come before matching so AI Apply's first runs do not hand back
// on "authorized to work", and the Companion before the first kit so runs
// have a browser to fill forms in.
var setupStepOrder = []string{"resume", "preferences", "vault", "matching", "companion", "kit"}

// vaultEssentials are the applicant-profile answers nearly every application
// form asks for, named by their applicant-profile JSON keys.
var vaultEssentials = []string{"workAuthorized", "needsSponsorship", "phone", "location"}

// missingVaultEssentials lists the essentials the vault does not answer yet,
// in vaultEssentials order. "No" is an answer; only a missing one counts.
func missingVaultEssentials(v *ApplicantProfile) []string {
	if v == nil {
		return append([]string{}, vaultEssentials...)
	}
	answered := map[string]bool{
		"workAuthorized":   v.WorkAuthorized != nil,
		"needsSponsorship": v.NeedsSponsorship != nil,
		"phone":            strings.TrimSpace(v.Phone) != "",
		"location":         strings.TrimSpace(v.Location) != "" || strings.TrimSpace(v.City) != "",
	}
	missing := []string{}
	for _, key := range vaultEssentials {
		if !answered[key] {
			missing = append(missing, key)
		}
	}
	return missing
}

// onboardingDeviceStore reads the profile's live Job Companion keys; handler
// fakes may leave it out.
type onboardingDeviceStore interface {
	ListExtensionDevices(ctx context.Context, profileID string) ([]ExtensionDevice, error)
}

var _ onboardingDeviceStore = (*Repository)(nil)

// companionPaired reports whether a Job Companion has connected: a live key
// it has used. A key minted but never used (a copy-paste key not pasted yet)
// does not count.
func (h *Handler) companionPaired(ctx context.Context, profileID string, now time.Time) bool {
	store := h.storesView().onboardingDeviceStore
	ok := store != nil
	if !ok {
		return false
	}
	devices, err := store.ListExtensionDevices(ctx, profileID)
	if err != nil {
		return false
	}
	for _, d := range devices {
		if d.LastUsedAt != nil && d.ExpiresAt.After(now) {
			return true
		}
	}
	return false
}

// setupSteps is the ordered step list with each step's completion, read from
// a setup status map.
func setupSteps(status map[string]any) []map[string]any {
	steps := make([]map[string]any, 0, len(setupStepOrder))
	for _, id := range setupStepOrder {
		done, _ := status[id].(bool)
		steps = append(steps, map[string]any{"id": id, "done": done})
	}
	return steps
}
