package resume

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"

	"github.com/LinearBits/linear-job/internal/jobai"
	"github.com/LinearBits/linear-job/internal/resumefocus"
)

// decodeOptionalAIBody reads an AI request's options. An empty body keeps
// the defaults; a malformed or oversized one is refused rather than run as
// an empty request.
func decodeOptionalAIBody(w http.ResponseWriter, r *http.Request, out any) bool {
	if r.Body == nil {
		return true
	}
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(out)
	if err != nil && !errors.Is(err, io.EOF) {
		writeJSONBodyErr(w, r, err, "invalid request body")
		return false
	}
	return true
}

func mergePresentationMetadata(original, updated json.RawMessage) json.RawMessage {
	var orig, upd Mapping
	if err := json.Unmarshal(original, &orig); err != nil {
		return updated
	}
	updated = resumefocus.PreservePresentationMetadata(original, updated)
	if err := json.Unmarshal(updated, &upd); err != nil {
		return updated
	}
	if upd.Presentation == nil && orig.Presentation != nil {
		upd.Presentation = orig.Presentation
	}
	if upd.Glossary == nil {
		upd.Glossary = orig.Glossary
	}
	if upd.TemplateID == "" && orig.TemplateID != "" {
		upd.TemplateID = orig.TemplateID
	}
	if strings.TrimSpace(upd.Contact.Name) == "" && strings.TrimSpace(orig.Contact.Name) != "" {
		upd.Contact.Name = orig.Contact.Name
	}
	if strings.TrimSpace(upd.Contact.Headline) == "" && strings.TrimSpace(orig.Contact.Headline) != "" {
		upd.Contact.Headline = orig.Contact.Headline
	}
	if strings.TrimSpace(upd.Contact.Tagline) == "" && strings.TrimSpace(orig.Contact.Tagline) != "" {
		upd.Contact.Tagline = orig.Contact.Tagline
	}
	if strings.TrimSpace(upd.Contact.Email) == "" && strings.TrimSpace(orig.Contact.Email) != "" {
		upd.Contact.Email = orig.Contact.Email
	}
	if strings.TrimSpace(upd.Contact.Phone) == "" && strings.TrimSpace(orig.Contact.Phone) != "" {
		upd.Contact.Phone = orig.Contact.Phone
	}
	if strings.TrimSpace(upd.Contact.Location) == "" && strings.TrimSpace(orig.Contact.Location) != "" {
		upd.Contact.Location = orig.Contact.Location
	}
	if len(upd.Contact.Links) == 0 && len(orig.Contact.Links) > 0 {
		upd.Contact.Links = orig.Contact.Links
	}
	if len(upd.Education) == 0 && len(orig.Education) > 0 {
		upd.Education = orig.Education
	}
	if len(upd.Certifications) == 0 && len(orig.Certifications) > 0 {
		upd.Certifications = orig.Certifications
	}
	if len(upd.Awards) == 0 && len(orig.Awards) > 0 {
		upd.Awards = orig.Awards
	}
	if len(upd.Publications) == 0 && len(orig.Publications) > 0 {
		upd.Publications = orig.Publications
	}
	if len(upd.Languages) == 0 && len(orig.Languages) > 0 {
		upd.Languages = orig.Languages
	}
	merged, err := json.Marshal(upd)
	if err != nil {
		return updated
	}
	return merged
}

func (h *Handler) handlePolishResume(w http.ResponseWriter, r *http.Request) {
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
		Focus          string `json:"focus"`
		Scope          string `json:"scope"`
		Section        string `json:"section"`
		TargetRole     string `json:"targetRole"`
		JobDescription string `json:"jobDescription"`
		Provider       string `json:"provider"`
		Model          string `json:"model"`
		TopK           int    `json:"topK"`
		Fresh          bool   `json:"fresh"`
	}
	if !decodeOptionalAIBody(w, r, &body) {
		return
	}

	resume, err := h.repo.GetResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil || resume.OwnerProfileID != p.ID {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	trimmedMapping := bytes.TrimSpace(resume.Mapping)
	if len(trimmedMapping) == 0 || string(trimmedMapping) == "null" || string(trimmedMapping) == "{}" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resume mapping is empty")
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

	var origMapping Mapping
	if err := json.Unmarshal(resume.Mapping, &origMapping); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "invalid resume mapping")
		return
	}
	chunks := h.loadEmbeddedChunks(ctx, resume)
	scope := strings.ToLower(strings.TrimSpace(body.Scope))
	query := strings.TrimSpace(strings.Join([]string{body.Focus, body.TargetRole, body.JobDescription, body.Section}, " "))
	selected, tokenSavings := SelectRelevantChunks(resume.Mapping, chunks, query, scope, body.Section, body.TopK, true)

	var patchCtx json.RawMessage
	payload := []byte(resume.Mapping)
	if scope != "full" {
		patchCtx = BuildChunkPatchContext(origMapping, selected)
		payload = patchCtx
	}
	cacheKey := resumeAICacheKey(resumeAICacheRequest{
		Operation: aiCacheOpPolish, Provider: ai.Provider(), Model: ai.Model(),
		Scope: scope, Section: body.Section, Focus: body.Focus, TargetRole: body.TargetRole,
		JobDescription: body.JobDescription, Chunks: selected, Payload: payload,
	})
	var promptCachedTokens int
	_, _, contentHash, _ := extractResumeStructure(resume.Mapping)
	promptCacheKey := "lb-res-" + resume.ID + "-" + contentHash
	if len(promptCacheKey) > 64 {
		promptCacheKey = promptCacheKey[:64]
	}
	var polished json.RawMessage
	cached, err := h.runCachedResumeAIWithUsage(ctx, p.ID, resume.ID, ai, aiCacheOpPolish, cacheKey, body.Fresh,
		func() (json.RawMessage, int, int, error) {
			if scope == "full" {
				raw, callErr := jobai.PolishResume(ctx, ai, resume.Mapping, body.Focus)
				return raw, 0, 0, callErr
			}
			res, callErr := jobai.PatchResumeChunksCached(
				ctx, ai, "polish", patchCtx, "", body.Focus, body.TargetRole, body.JobDescription, "",
				jobai.PatchResumeOptions{PromptCacheKey: promptCacheKey},
			)
			if callErr != nil {
				return nil, 0, 0, callErr
			}
			promptCachedTokens = res.CachedPromptTokens
			return res.Raw, res.PromptTokens, res.CompletionTokens, nil
		},
		func(raw json.RawMessage) error {
			if scope == "full" {
				var check Mapping
				if err := json.Unmarshal(raw, &check); err != nil {
					return err
				}
				if strings.TrimSpace(check.Summary) == "" && len(check.Experience) == 0 && len(check.Skills) == 0 && len(check.Projects) == 0 {
					return errors.New("ai returned empty resume mapping")
				}
				polished = raw
				return nil
			}
			patched, _, applyErr := ApplyResumePatchOrFullMapping(origMapping, raw, false)
			if applyErr != nil {
				return applyErr
			}
			var marshalErr error
			polished, marshalErr = json.Marshal(patched)
			return marshalErr
		},
	)
	if err != nil {
		status, msg := resumeopenai.ErrorResponse(err, "polish resume failed")
		httputil.LogAndWriteErrForRequest(w, r, err, status, msg)
		return
	}
	if !cached && promptCachedTokens > 0 {
		tokenSavings.PromptCachedTokens = promptCachedTokens
	}

	polished = mergePresentationMetadata(resume.Mapping, polished)
	changes, hasPlaceholders, err := DiffResumeMappings(resume.Mapping, polished)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "diff generation failed")
		return
	}

	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"resumeId":        resumeID,
		"original":        resume.Mapping,
		"mapping":         polished,
		"changes":         changes,
		"hasPlaceholders": hasPlaceholders,
		"tokenSavings":    tokenSavings,
		"provider":        ai.Provider(),
		"model":           ai.Model(),
		"cached":          cached,
	})
}

func (h *Handler) handleEditResume(w http.ResponseWriter, r *http.Request) {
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
		Instruction    string `json:"instruction"`
		Focus          string `json:"focus"`
		Scope          string `json:"scope"`
		Section        string `json:"section"`
		TargetRole     string `json:"targetRole"`
		JobDescription string `json:"jobDescription"`
		Provider       string `json:"provider"`
		Model          string `json:"model"`
		TopK           int    `json:"topK"`
		Fresh          bool   `json:"fresh"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&body); err != nil {
		writeJSONBodyErr(w, r, err, "invalid request body")
		return
	}
	instruction := strings.TrimSpace(body.Instruction)
	if instruction == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "instruction required")
		return
	}
	if len([]rune(instruction)) > 3000 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "instruction exceeds 3000 characters")
		return
	}

	resume, err := h.repo.GetResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil || resume.OwnerProfileID != p.ID {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	trimmedMapping := bytes.TrimSpace(resume.Mapping)
	if len(trimmedMapping) == 0 || string(trimmedMapping) == "null" || string(trimmedMapping) == "{}" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resume mapping is empty")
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

	var origMapping Mapping
	if err := json.Unmarshal(resume.Mapping, &origMapping); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "invalid resume mapping")
		return
	}
	chunks := h.loadEmbeddedChunks(ctx, resume)
	scope := strings.ToLower(strings.TrimSpace(body.Scope))
	query := strings.TrimSpace(strings.Join([]string{instruction, body.Focus, body.TargetRole, body.JobDescription, body.Section}, " "))
	selected, tokenSavings := SelectRelevantChunks(resume.Mapping, chunks, query, scope, body.Section, body.TopK, false)

	patchMode := "edit"
	if strings.TrimSpace(body.JobDescription) != "" {
		patchMode = "tailor"
	}
	var patchCtx json.RawMessage
	payload := []byte(resume.Mapping)
	if scope != "full" {
		patchCtx = BuildChunkPatchContext(origMapping, selected)
		payload = patchCtx
	}
	cacheKey := resumeAICacheKey(resumeAICacheRequest{
		Operation: aiCacheOpEdit, Provider: ai.Provider(), Model: ai.Model(),
		Scope: scope, Section: body.Section, Instruction: instruction, Focus: body.Focus,
		TargetRole: body.TargetRole, JobDescription: body.JobDescription, Chunks: selected, Payload: payload,
	})
	var promptCachedTokens int
	_, _, contentHash, _ := extractResumeStructure(resume.Mapping)
	promptCacheKey := "lb-res-" + resume.ID + "-" + contentHash
	if len(promptCacheKey) > 64 {
		promptCacheKey = promptCacheKey[:64]
	}
	var edited json.RawMessage
	cached, err := h.runCachedResumeAIWithUsage(ctx, p.ID, resume.ID, ai, aiCacheOpEdit, cacheKey, body.Fresh,
		func() (json.RawMessage, int, int, error) {
			if scope == "full" {
				raw, callErr := jobai.EditResume(ctx, ai, resume.Mapping, instruction)
				return raw, 0, 0, callErr
			}
			res, callErr := jobai.PatchResumeChunksCached(
				ctx, ai, patchMode, patchCtx, instruction, body.Focus, body.TargetRole, body.JobDescription, "",
				jobai.PatchResumeOptions{PromptCacheKey: promptCacheKey},
			)
			if callErr != nil {
				return nil, 0, 0, callErr
			}
			promptCachedTokens = res.CachedPromptTokens
			return res.Raw, res.PromptTokens, res.CompletionTokens, nil
		},
		func(raw json.RawMessage) error {
			if scope == "full" {
				var check Mapping
				if err := json.Unmarshal(raw, &check); err != nil {
					return err
				}
				if strings.TrimSpace(check.Summary) == "" && len(check.Experience) == 0 && len(check.Skills) == 0 && len(check.Projects) == 0 {
					return errors.New("ai returned empty resume mapping")
				}
				edited = raw
				return nil
			}
			patched, _, applyErr := ApplyResumePatchOrFullMapping(origMapping, raw, false)
			if applyErr != nil {
				return applyErr
			}
			var marshalErr error
			edited, marshalErr = json.Marshal(patched)
			return marshalErr
		},
	)
	if err != nil {
		status, msg := resumeopenai.ErrorResponse(err, "edit resume failed")
		httputil.LogAndWriteErrForRequest(w, r, err, status, msg)
		return
	}
	if !cached && promptCachedTokens > 0 {
		tokenSavings.PromptCachedTokens = promptCachedTokens
	}

	edited = mergePresentationMetadata(resume.Mapping, edited)
	changes, hasPlaceholders, err := DiffResumeMappings(resume.Mapping, edited)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "diff generation failed")
		return
	}

	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"resumeId":        resumeID,
		"original":        resume.Mapping,
		"mapping":         edited,
		"changes":         changes,
		"hasPlaceholders": hasPlaceholders,
		"tokenSavings":    tokenSavings,
		"provider":        ai.Provider(),
		"model":           ai.Model(),
		"cached":          cached,
	})
}

func (h *Handler) handleRedesignResume(w http.ResponseWriter, r *http.Request) {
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
		Instruction    string `json:"instruction"`
		Goal           string `json:"goal"`
		Focus          string `json:"focus"`
		TargetRole     string `json:"targetRole"`
		JobDescription string `json:"jobDescription"`
		TemplateHint   string `json:"templateHint"`
		Scope          string `json:"scope"`
		Section        string `json:"section"`
		Provider       string `json:"provider"`
		Model          string `json:"model"`
		TopK           int    `json:"topK"`
		Fresh          bool   `json:"fresh"`
	}
	if !decodeOptionalAIBody(w, r, &body) {
		return
	}
	if body.TemplateHint == "" && body.Goal != "" {
		body.TemplateHint = body.Goal
	}

	resume, err := h.repo.GetResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil || resume.OwnerProfileID != p.ID {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	trimmedMapping := bytes.TrimSpace(resume.Mapping)
	if len(trimmedMapping) == 0 || string(trimmedMapping) == "null" || string(trimmedMapping) == "{}" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resume mapping is empty")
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

	var origMapping Mapping
	if err := json.Unmarshal(resume.Mapping, &origMapping); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "invalid resume mapping")
		return
	}
	chunks := h.loadEmbeddedChunks(ctx, resume)
	scope := strings.ToLower(strings.TrimSpace(body.Scope))
	query := strings.TrimSpace(strings.Join([]string{body.Instruction, body.Focus, body.TargetRole, body.JobDescription, body.TemplateHint}, " "))
	selected, tokenSavings := SelectRelevantChunks(resume.Mapping, chunks, query, scope, body.Section, body.TopK, true)
	patchCtx := BuildChunkPatchContextWithTemplate(origMapping, selected)

	redesignInstruction := strings.TrimSpace(body.Instruction)
	if body.TemplateHint != "" {
		redesignInstruction = strings.TrimSpace(redesignInstruction + " Preferred template aesthetic: " + body.TemplateHint)
	}

	cacheKey := resumeAICacheKey(resumeAICacheRequest{
		Operation: aiCacheOpRedesign, Provider: ai.Provider(), Model: ai.Model(),
		Scope: scope, Section: body.Section, Instruction: redesignInstruction, Focus: body.Focus,
		TargetRole: body.TargetRole, JobDescription: body.JobDescription, TemplateHint: body.TemplateHint,
		Chunks: selected, Payload: patchCtx,
	})
	var promptCachedTokens int
	_, _, contentHash, _ := extractResumeStructure(resume.Mapping)
	promptCacheKey := "lb-res-" + resume.ID + "-" + contentHash
	if len(promptCacheKey) > 64 {
		promptCacheKey = promptCacheKey[:64]
	}
	var patched Mapping
	var designRec *ResumeDesignRecommendation
	var redesignedBytes []byte
	cached, err := h.runCachedResumeAIWithUsage(ctx, p.ID, resume.ID, ai, aiCacheOpRedesign, cacheKey, body.Fresh,
		func() (json.RawMessage, int, int, error) {
			res, callErr := jobai.PatchResumeChunksCached(
				ctx, ai, "redesign", patchCtx, redesignInstruction, body.Focus, body.TargetRole, body.JobDescription, body.TemplateHint,
				jobai.PatchResumeOptions{PromptCacheKey: promptCacheKey},
			)
			if callErr != nil {
				return nil, 0, 0, callErr
			}
			promptCachedTokens = res.CachedPromptTokens
			return res.Raw, res.PromptTokens, res.CompletionTokens, nil
		},
		func(raw json.RawMessage) error {
			var applyErr error
			patched, designRec, applyErr = ApplyResumePatchOrFullMapping(origMapping, raw, true)
			if applyErr != nil {
				return applyErr
			}
			fallbackDesign := HeuristicRedesignRecommendation(patched, body.TargetRole, body.Focus, redesignInstruction)
			if designRec == nil || designRec.TemplateID == "" {
				designRec = &fallbackDesign
				applyDesignToMapping(&patched, fallbackDesign)
			} else if designRec.Rationale == "" {
				designRec.Rationale = fallbackDesign.Rationale
			}
			var marshalErr error
			redesignedBytes, marshalErr = json.Marshal(patched)
			return marshalErr
		},
	)
	if err != nil {
		status, msg := resumeopenai.ErrorResponse(err, "redesign resume failed")
		httputil.LogAndWriteErrForRequest(w, r, err, status, msg)
		return
	}
	if !cached && promptCachedTokens > 0 {
		tokenSavings.PromptCachedTokens = promptCachedTokens
	}

	changes, hasPlaceholders, err := DiffResumeMappings(resume.Mapping, redesignedBytes)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "diff generation failed")
		return
	}

	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"resumeId":        resumeID,
		"original":        resume.Mapping,
		"mapping":         json.RawMessage(redesignedBytes),
		"changes":         changes,
		"hasPlaceholders": hasPlaceholders,
		"design":          designRec,
		"tokenSavings":    tokenSavings,
		"provider":        ai.Provider(),
		"model":           ai.Model(),
		"cached":          cached,
	})
}
