package resume

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

func (h *Handler) handleInferResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireAIResumeAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}

	var body struct {
		Audience   string `json:"audience"`
		TargetRole string `json:"targetRole"`
		Provider   string `json:"provider"`
		Model      string `json:"model"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16*1024)).Decode(&body); err != nil {
		writeJSONBodyErr(w, r, err, "invalid request body")
		return
	}

	resume, err := h.repo.GetResumeForOwner(ctx, resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	trimmedMapping := bytes.TrimSpace(resume.Mapping)
	if len(trimmedMapping) == 0 || string(trimmedMapping) == "null" || string(trimmedMapping) == "{}" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resume mapping is empty")
		return
	}
	// The whole résumé goes into one prompt.
	if len(trimmedMapping) > maxTranslateMappingBytes {
		httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "", "this résumé is too long to analyze in one go; shorten it first")
		return
	}

	ai, err := h.resolveAIClientWithOverride(ctx, p.ID, body.Provider, body.Model)
	if err != nil {
		writeAIRouteErr(w, r, err)
		return
	}
	if ai == nil || !ai.Enabled() {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", errAINotConfigured)
		return
	}

	start := time.Now()
	inference, err := ai.InferResumeMeanings(ctx, resume.Mapping, clampRunes(strings.TrimSpace(body.Audience), 200), clampRunes(strings.TrimSpace(body.TargetRole), 200))
	h.recordResumeAIUsage(ctx, p.ID, ai, start, err)
	if err != nil {
		status, errMsg := resumeopenai.ErrorResponse(err, "semantic inference failed")
		httputil.LogAndWriteErrForRequest(w, r, err, status, errMsg)
		return
	}

	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"resumeId":  resumeID,
		"inference": inference,
		"provider":  ai.Provider(),
		"model":     ai.Model(),
	})
}
