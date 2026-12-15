package resume

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/jobai"
	"github.com/LinearBits/linear-job/internal/resumefocus"
	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

func (h *Handler) handleCustomize(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}

	var body struct {
		Focus          string          `json:"focus"`
		TargetRole     string          `json:"targetRole"`
		Mode           string          `json:"mode"`
		Save           bool            `json:"save"`
		Label          string          `json:"label"`
		JobID          string          `json:"jobId"`
		JobTitle       string          `json:"jobTitle"`
		JobCompany     string          `json:"jobCompany"`
		JobDescription string          `json:"jobDescription"`
		Fresh          bool            `json:"fresh"`
		Hosted         bool            `json:"hosted"`
		Mapping        json.RawMessage `json:"mapping"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGoExtractorFileBytes)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	if body.Hosted && (body.Mode != "ai" || body.Save || body.Mapping != nil || body.Fresh) {
		httputil.WriteErr(w, http.StatusBadRequest, "hosted tailoring previews a draft for review")
		return
	}
	if body.Mapping != nil {
		if !body.Save {
			httputil.WriteErr(w, http.StatusBadRequest, "mapping requires save=true")
			return
		}
		mapping, ok := storableResumeMapping(body.Mapping)
		if !ok {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid mapping")
			return
		}
		body.Mapping = mapping
	}
	focus := strings.ToLower(strings.TrimSpace(body.Focus))
	if focus == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "focus required")
		return
	}
	targetRole := strings.TrimSpace(body.TargetRole)
	jobDescription := clampRunes(strings.TrimSpace(body.JobDescription), maxCustomizeJobDescriptionRunes)
	mode := strings.ToLower(strings.TrimSpace(body.Mode))
	if mode != "ai" {
		mode = "rules"
	}
	if body.Hosted && jobDescription == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "add the job description for a hosted draft")
		return
	}

	if body.Mapping != nil {
		if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
			httputil.WriteErr(w, code, msg)
			return
		}
	} else if mode == "ai" && !body.Hosted {
		if code, msg := h.requireAIResumeAccess(ctx, p); code != 0 {
			httputil.WriteErr(w, code, msg)
			return
		}
	} else if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	var hostedClient *resumeopenai.Client
	if body.Hosted {
		hostedClient = h.hostedDraftClient(ctx, p)
		if hostedClient == nil {
			httputil.WriteErr(w, http.StatusNotFound, "hosted résumé drafts unavailable")
			return
		}
		focus = clampRunes(focus, maxBulletContextChars)
		targetRole = clampRunes(targetRole, maxBulletContextChars)
	}

	resume, err := h.repo.GetResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	if resume.OwnerProfileID != p.ID && !resume.IsPublic {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	// A non-owner may preview a rule-based reorder of a public résumé, but must
	// not trigger a billable AI rewrite or persist a variant against a résumé
	// they do not own.
	owns := resume.OwnerProfileID == p.ID
	if !owns {
		if mode == "ai" {
			httputil.WriteErr(w, http.StatusForbidden, "ai customize requires resume ownership")
			return
		}
		if body.Save {
			httputil.WriteErr(w, http.StatusForbidden, "cannot save a variant on a resume you do not own")
			return
		}
	}

	var customized json.RawMessage
	var aiResult map[string]any
	if body.Mapping != nil {
		if !json.Valid(body.Mapping) {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid mapping json")
			return
		}
		customized = sanitizeMappingSourceStyle(body.Mapping)
	} else {
		switch mode {
		case "ai":
			trimmedMapping := bytes.TrimSpace(resume.Mapping)
			if len(trimmedMapping) == 0 || string(trimmedMapping) == "null" || string(trimmedMapping) == "{}" {
				httputil.WriteErr(w, http.StatusBadRequest, "resume mapping is empty")
				return
			}
			aiClient := hostedClient
			var hosted *profile.Profile
			if body.Hosted {
				hosted = p
			} else {
				aiClient, err = h.resolveAIClient(ctx, p.ID)
				if err != nil {
					httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
					return
				}
			}
			if aiClient == nil || !aiClient.Enabled() {
				httputil.WriteErr(w, http.StatusServiceUnavailable, errAINotConfigured)
				return
			}
			tailored, savings, cached, err := h.tailorResumeWithRAG(ctx, p.ID, resume, aiClient, focus, targetRole, jobDescription, body.Fresh, hosted)
			if err != nil {
				if body.Hosted {
					h.WriteHostedDraftError(w, err)
					return
				}
				status, msg := resumeopenai.ErrorResponse(err, "ai rewrite failed")
				httputil.LogAndWriteErr(w, err, status, msg)
				return
			}
			customized = tailored
			aiResult = map[string]any{
				"tokenSavings": savings,
				"cached":       cached,
				"provider":     aiClient.Provider(),
				"model":        aiClient.Model(),
			}
			if body.Hosted {
				if allowance, err := h.hostedDraftAllowance(ctx, p); err == nil {
					aiResult["hostedDrafts"] = allowance
				}
			}
		default:
			customized, err = resumefocus.ReorderMappingForFocus(resume.Mapping, focus)
			if err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "customize failed")
				return
			}
		}
	}

	// Non-owner previews get the same PII redaction as the public GET so the
	// reorder preview can't be used to read another user's contact details.
	if !owns {
		customized = redactContactForPublic(customized)
	}

	resp := map[string]any{
		"resumeId":   resume.ID,
		"focus":      focus,
		"targetRole": targetRole,
		"mode":       mode,
		"mapping":    customized,
	}
	for key, value := range aiResult {
		resp[key] = value
	}

	if body.Save {
		label := strings.TrimSpace(body.Label)
		if label == "" {
			label = focus
			if targetRole != "" {
				label = focus + " — " + targetRole
			}
		}
		job := VariantJob{
			ID:      strings.TrimSpace(body.JobID),
			Title:   strings.TrimSpace(body.JobTitle),
			Company: strings.TrimSpace(body.JobCompany),
		}
		variant, err := h.repo.CreateResumeVariant(ctx, resume.ID, p.ID, label, focus, targetRole, mode, customized, job)
		if errors.Is(err, ErrVariantLimit) {
			writeVariantLimit(w)
			return
		}
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save variant failed")
			return
		}
		if variant == nil {
			httputil.WriteErr(w, http.StatusNotFound, "not found")
			return
		}
		resp["variant"] = variant
	}

	httputil.WriteJSON(w, http.StatusOK, resp)
}

// maxCustomizeJobDescriptionRunes bounds the posting text an AI tailor reads;
// the posting shapes the retrieval query and the prompt, never the variant.
const maxCustomizeJobDescriptionRunes = 8000

// tailorResumeWithRAG tailors resume through the vector-RAG patch path that AI
// edit uses: retrieve the chunks relevant to the focus, role and posting, send
// only those as a patch context, and apply the patch to the stored mapping, so
// untouched sections and contact details never round-trip through the model.
func (h *Handler) tailorResumeWithRAG(
	ctx context.Context,
	profileID string,
	resume *Resume,
	ai *resumeopenai.Client,
	focus, targetRole, jobDescription string,
	fresh bool,
	hosted *profile.Profile,
) (json.RawMessage, TokenSavingsStats, bool, error) {
	var origMapping Mapping
	_ = json.Unmarshal(resume.Mapping, &origMapping)
	chunks := h.loadEmbeddedChunks(ctx, resume)
	query := strings.TrimSpace(strings.Join([]string{focus, targetRole, jobDescription}, " "))
	selected, tokenSavings := SelectRelevantChunks(resume.Mapping, chunks, query, "", "", 0, true)
	patchCtx := BuildChunkPatchContext(origMapping, selected)
	cacheRequest := resumeAICacheRequest{
		Operation: aiCacheOpCustomize, Provider: ai.Provider(), Model: ai.Model(),
		Focus: focus, TargetRole: targetRole, JobDescription: jobDescription,
		Chunks: selected, Payload: patchCtx,
	}
	if hosted != nil {
		cacheRequest.Scope = "hosted_job_draft"
	}
	cacheKey := resumeAICacheKey(cacheRequest)
	var tailored json.RawMessage
	call := func(ctx context.Context) (json.RawMessage, error) {
		return jobai.PatchResumeChunks(ctx, ai, "tailor", patchCtx, "", focus, targetRole, jobDescription, "")
	}
	finish := func(raw json.RawMessage) error {
		patched, _, applyErr := ApplyResumePatchOrFullMapping(origMapping, raw, false)
		if applyErr != nil {
			return applyErr
		}
		encoded, marshalErr := json.Marshal(patched)
		if marshalErr != nil {
			return marshalErr
		}
		tailored = resumefocus.PreservePresentationMetadata(resume.Mapping, encoded)
		return nil
	}
	var cached bool
	var err error
	if hosted != nil {
		cached, err = h.runHostedDraft(ctx, hosted, resume.ID, ai, cacheKey, call, finish)
	} else {
		cached, err = h.runCachedResumeAI(ctx, profileID, resume.ID, ai, aiCacheOpCustomize, cacheKey, fresh,
			func() (json.RawMessage, error) { return call(ctx) }, finish)
	}
	if err != nil {
		return nil, TokenSavingsStats{}, false, err
	}
	return tailored, tokenSavings, cached, nil
}

const maxBulletChars = 2000

// maxBulletContextChars bounds the role/company/focus hints interpolated into the
// rewrite prompt.
const maxBulletContextChars = 200

// handleRewriteBullet rewrites a single experience/project bullet via the AI
// client. Like AI customize it is owner-only and gated behind the ai_resume
// entitlement (a billable AI call). The bullet text is supplied in the body so
// the editor can rewrite unsaved edits; the {id} is used only to enforce
// ownership before spending an AI call.
func (h *Handler) handleRewriteBullet(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireAIResumeAccess(r.Context(), p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}

	var body struct {
		Text    string `json:"text"`
		Role    string `json:"role"`
		Company string `json:"company"`
		Focus   string `json:"focus"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGoExtractorFileBytes)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	text := strings.TrimSpace(body.Text)
	if text == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "text required")
		return
	}
	text = clampRunes(text, maxBulletChars)
	// The context fields are interpolated straight into the prompt, so bound them
	// too — otherwise a caller could push an arbitrarily large payload to the LLM.
	body.Role = clampRunes(strings.TrimSpace(body.Role), maxBulletContextChars)
	body.Company = clampRunes(strings.TrimSpace(body.Company), maxBulletContextChars)
	body.Focus = clampRunes(strings.TrimSpace(body.Focus), maxBulletContextChars)

	resume, err := h.repo.GetResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	// Owner-only: a non-owner must not trigger a billable AI call against a
	// résumé they don't own (a "not found" hides existence, mirroring GET).
	if resume == nil || resume.OwnerProfileID != p.ID {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}

	ai, err := h.resolveAIClient(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if ai == nil || !ai.Enabled() {
		httputil.WriteErr(w, http.StatusServiceUnavailable, errAINotConfigured)
		return
	}
	start := time.Now()
	rewritten, err := jobai.RewriteBullet(ctx, ai, text, body.Role, body.Company, body.Focus)
	durationMs := int(time.Since(start).Milliseconds())
	if recorder, ok := h.profiles.(aiUsageRecorder); ok {
		status := "ok"
		errMsg := ""
		if err != nil {
			status = "error"
			errMsg = err.Error()
		}
		_ = recorder.RecordAIUsageEvent(ctx, profile.AIUsageEvent{
			ProfileID:    p.ID,
			Feature:      profile.FeatureResume,
			Provider:     ai.Provider(),
			Model:        ai.Model(),
			Status:       status,
			LatencyMs:    durationMs,
			ErrorMessage: errMsg,
		})
	}
	if err != nil {
		status, msg := resumeopenai.ErrorResponse(err, "bullet rewrite failed")
		httputil.LogAndWriteErr(w, err, status, msg)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"rewritten": strings.TrimSpace(rewritten)})
}

func writeVariantLimit(w http.ResponseWriter) {
	httputil.WriteErr(w, http.StatusConflict, fmt.Sprintf(
		"you can keep up to %d saved versions of a résumé; delete one first", maxSavedVariantsPerResume))
}
