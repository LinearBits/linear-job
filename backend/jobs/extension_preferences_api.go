package jobs

import (
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

var errTooManyExcludedCompanies = errors.New("too many excluded companies")

// handleExtensionPatchExcludedCompanies adds and removes companies on the
// member's skip list. The extension sends what changed rather than the whole
// list, so a list edited in Linear Jobs meanwhile keeps those edits.
func (h *Handler) handleExtensionPatchExcludedCompanies(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	if h.repo == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "preferences unavailable")
		return
	}
	var body struct {
		Add    []string `json:"add"`
		Remove []string `json:"remove"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	saved, err := h.editApplyPreferences(r.Context(), profileID, func(prefs *ApplyPreferences) (bool, error) {
		companies, changed := patchedCompanies(prefs.ExcludedCompanies, body.Add, body.Remove)
		if len(companies) > maxPrefArrayItems && len(companies) > len(prefs.ExcludedCompanies) {
			return false, errTooManyExcludedCompanies
		}
		prefs.ExcludedCompanies = companies
		return changed, nil
	})
	if errors.Is(err, errTooManyExcludedCompanies) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", fmt.Sprintf("You can skip up to %d companies. Remove one first.", maxPrefArrayItems))
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "failed to save skipped companies")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"excludedCompanies": nonNilSlice(saved.ExcludedCompanies)})
}

// patchedCompanies returns the list with remove taken out and add put at the
// end, ignoring case and repeats, and whether that differs from stored.
func patchedCompanies(stored, add, remove []string) ([]string, bool) {
	has := func(list []string, name string) bool {
		return slices.ContainsFunc(list, func(other string) bool {
			return strings.EqualFold(strings.TrimSpace(other), name)
		})
	}
	out := make([]string, 0, len(stored)+len(add))
	for _, name := range stored {
		if !has(remove, strings.TrimSpace(name)) {
			out = append(out, name)
		}
	}
	changed := len(out) != len(stored)
	for _, name := range add {
		if name = clampLen(strings.TrimSpace(name), maxPrefItemLen); name != "" && !has(out, name) {
			out = append(out, name)
			changed = true
		}
	}
	return out, changed
}
