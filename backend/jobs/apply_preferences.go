package jobs

import (
	"encoding/json"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
)

var remotePrefValues = map[string]bool{"any": true, "remote": true, "onsite": true, "hybrid": true}

func (h *Handler) handleGetApplyPreferences(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	prefs, role, found, err := h.rolePreferences(r.Context(), p.ID, r.URL.Query().Get(searchRoleQueryName))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "role not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"preferences": prefs, "role": role})
}

func (h *Handler) handlePutApplyPreferences(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var raw json.RawMessage
	if !decodeJSONBody(w, r, &raw) {
		return
	}
	var body ApplyPreferences
	var sent map[string]json.RawMessage
	if json.Unmarshal(raw, &body) != nil || json.Unmarshal(raw, &sent) != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	stored, role, found, err := h.rolePreferences(ctx, p.ID, r.URL.Query().Get(searchRoleQueryName))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "role not found")
		return
	}
	if missingAny(sent, preferenceExtraKeys) {
		keepOmittedPreferenceFields(&body, stored, sent)
	}
	if body.AutopilotEnabled {
		if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
			httputil.WriteErr(w, code, msg)
			return
		}
	}
	// Job-board autopilot is retired in Zero-Crawl Career OS.
	body.AutopilotEnabled = false
	if !remotePrefValues[body.RemotePref] {
		body.RemotePref = "any"
	}
	if body.MatchFloor < 0 || body.MatchFloor > 100 {
		body.MatchFloor = 60
	}
	if body.DailyCap < 0 || body.DailyCap > 50 {
		body.DailyCap = 5
	}
	body.Titles = clampSlice(body.Titles, maxPrefArrayItems, maxPrefItemLen)
	body.Locations = clampSlice(body.Locations, maxPrefArrayItems, maxPrefItemLen)
	body.Sources = clampSlice(body.Sources, maxPrefArrayItems, maxPrefItemLen)
	body.ExcludedCompanies = clampSlice(body.ExcludedCompanies, maxPrefArrayItems, maxPrefItemLen)
	if err := normalizePreferenceFields(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, err.Error())
		return
	}
	fields := preferenceWriteFields(sent)
	merged := stored
	copyJSONFields(&merged, body, fields)
	if role != nil && !role.IsDefault {
		fields = sharedPreferenceWriteFields(fields)
	}
	saved, err := h.patchApplyPreferences(ctx, p.ID, body, fields)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if role != nil && !role.IsDefault {
		targeting := targetingOf(merged)
		store, _ := h.roles()
		if _, err := store.UpdateSearchRole(ctx, p.ID, role.ID, nil, nil, nil, &targeting); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
			return
		}
		saved = withTargeting(saved, targeting)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"preferences": saved, "role": role})
}
