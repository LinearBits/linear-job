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

	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"

	"github.com/LinearBits/linear-job/internal/jobai"
	"github.com/LinearBits/linear-job/internal/resumefocus"
)

func (h *Handler) handleCustomize(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}

	var body struct {
		Focus          string          `json:"focus"`
		TargetRole     string          `json:"targetRole"`
		Mode           string          `json:"mode"`
		Depth          string          `json:"depth"`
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
		writeJSONBodyErr(w, r, err, "invalid json")
		return
	}
	if body.Hosted && (body.Mode != "ai" || body.Save || body.Mapping != nil || body.Fresh) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "hosted tailoring previews a draft for review")
		return
	}
	if body.Mapping != nil {
		if !body.Save {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "mapping requires save=true")
			return
		}
		mapping, ok := storableResumeMapping(body.Mapping)
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid mapping")
			return
		}
		body.Mapping = mapping
	}
	focus := strings.ToLower(strings.TrimSpace(body.Focus))
	if focus == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "focus required")
		return
	}
	targetRole := strings.TrimSpace(body.TargetRole)
	jobDescription := clampRunes(strings.TrimSpace(body.JobDescription), maxCustomizeJobDescriptionRunes)
	mode := strings.ToLower(strings.TrimSpace(body.Mode))
	if mode != "ai" {
		mode = "rules"
	}
	depth := strings.ToLower(strings.TrimSpace(body.Depth))
	if depth != "lean" {
		depth = "full"
	}
	targetLabel := strings.TrimSpace(body.Label)
	if targetLabel == "" {
		if targetRole != "" && strings.TrimSpace(body.JobCompany) != "" {
			targetLabel = targetRole + " · " + strings.TrimSpace(body.JobCompany)
		} else if targetRole != "" {
			targetLabel = targetRole
		} else {
			targetLabel = focus
		}
	}
	if body.Hosted && jobDescription == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "add the job description for a hosted draft")
		return
	}

	if body.Mapping != nil {
		if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
			httputil.WriteErrForRequest(w, r, code, "", msg)
			return
		}
	} else if mode == "ai" && !body.Hosted {
		if code, msg := h.requireAIResumeAccess(ctx, p); code != 0 {
			httputil.WriteErrForRequest(w, r, code, "", msg)
			return
		}
	} else if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	var hostedClient *resumeopenai.Client
	if body.Hosted {
		hostedClient = h.hostedDraftClient(ctx, p)
		if hostedClient == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "hosted résumé drafts unavailable")
			return
		}
		focus = clampRunes(focus, maxBulletContextChars)
		targetRole = clampRunes(targetRole, maxBulletContextChars)
	}

	resume, err := h.repo.GetResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if resume.OwnerProfileID != p.ID && !resume.IsPublic {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	// A non-owner may preview a rule-based reorder of a public résumé, but must
	// not trigger a billable AI rewrite or persist a variant against a résumé
	// they do not own.
	owns := resume.OwnerProfileID == p.ID
	if !owns {
		if mode == "ai" {
			httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "ai customize requires resume ownership")
			return
		}
		if body.Save {
			httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "cannot save a variant on a resume you do not own")
			return
		}
	}

	var customized json.RawMessage
	var aiResult map[string]any
	var variantMeta VariantMeta
	if body.Mapping != nil {
		if !json.Valid(body.Mapping) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid mapping json")
			return
		}
		customized = sanitizeMappingSourceStyle(body.Mapping)
		if body.Save {
			baseVer := resume.MappingVersion
			baseTemplate, basePres, baseHash, _ := extractResumeStructure(resume.Mapping)
			custTemplate, custPres, _, _ := extractResumeStructure(customized)
			variantMeta = VariantMeta{
				BaseMappingVersion: &baseVer,
				BaseContentHash:    baseHash,
				BaseMapping:        resume.Mapping,
				Patch:              computeVariantPatch(resume.Mapping, customized),
			}
			if custTemplate != "" && custTemplate != baseTemplate {
				variantMeta.TemplateID = custTemplate
			}
			if len(custPres) > 0 && string(custPres) != "{}" && sha256HexBytes(custPres) != sha256HexBytes(basePres) {
				variantMeta.Presentation = custPres
			}
		}
	} else {
		switch mode {
		case "ai":
			trimmedMapping := bytes.TrimSpace(resume.Mapping)
			if len(trimmedMapping) == 0 || string(trimmedMapping) == "null" || string(trimmedMapping) == "{}" {
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resume mapping is empty")
				return
			}
			aiClient := hostedClient
			var hosted *profile.Profile
			if body.Hosted {
				hosted = p
			} else {
				aiClient, err = h.resolveAIClient(ctx, p.ID)
				if err != nil {
					httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
					return
				}
			}
			if aiClient == nil || !aiClient.Enabled() {
				httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", errAINotConfigured)
				return
			}
			tailored, savings, cached, err := h.tailorResumeWithRAG(ctx, p.ID, resume, aiClient, focus, targetRole, jobDescription, depth, targetLabel, body.Fresh, hosted)
			if err != nil {
				if body.Hosted {
					h.WriteHostedDraftError(w, r, err)
					return
				}
				status, msg := resumeopenai.ErrorResponse(err, "ai rewrite failed")
				httputil.LogAndWriteErrForRequest(w, r, err, status, msg)
				return
			}
			customized = tailored
			baseVer := resume.MappingVersion
			_, _, baseHash, _ := extractResumeStructure(resume.Mapping)
			patch := computeVariantPatch(resume.Mapping, tailored)
			variantMeta = VariantMeta{
				BaseMappingVersion: &baseVer,
				BaseContentHash:    baseHash,
				BaseMapping:        resume.Mapping,
				Patch:              patch,
				SourceCacheKey:     savings.SourceCacheKey,
				Provider:           aiClient.Provider(),
				Model:              aiClient.Model(),
			}
			aiResult = map[string]any{
				"tokenSavings":   savings,
				"cached":         cached,
				"provider":       aiClient.Provider(),
				"model":          aiClient.Model(),
				"patch":          patch,
				"sourceCacheKey": savings.SourceCacheKey,
			}
			if body.Hosted {
				if allowance, err := h.hostedDraftAllowance(ctx, p); err == nil {
					aiResult["hostedDrafts"] = allowance
				}
			}
		default:
			customized, err = resumefocus.ReorderMappingForFocus(resume.Mapping, focus)
			if err != nil {
				httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "customize failed")
				return
			}
			if body.Save {
				baseVer := resume.MappingVersion
				_, _, baseHash, _ := extractResumeStructure(resume.Mapping)
				variantMeta = VariantMeta{
					BaseMappingVersion: &baseVer,
					BaseContentHash:    baseHash,
					BaseMapping:        resume.Mapping,
					Patch:              computeVariantPatch(resume.Mapping, customized),
				}
			}
		}
	}

	// Non-owner previews get the same PII redaction as the public GET so the
	// reorder preview can't be used to read another user's contact details or
	// hidden sections (including via changes[].before).
	baseMapping := resume.Mapping
	if !owns {
		baseMapping = redactContactForPublic(baseMapping)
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

	if changes, _, diffErr := DiffResumeMappings(baseMapping, customized); diffErr == nil && len(changes) > 0 {
		resp["changes"] = changes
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
		var variant *ResumeVariant
		if metaStore, ok := h.repo.(interface {
			CreateResumeVariantWithMeta(ctx context.Context, resumeID, ownerID, label, focus, targetRole, mode string, mapping json.RawMessage, job VariantJob, meta VariantMeta) (*ResumeVariant, error)
		}); ok {
			variant, err = metaStore.CreateResumeVariantWithMeta(ctx, resume.ID, p.ID, label, focus, targetRole, mode, customized, job, variantMeta)
		} else {
			variant, err = h.repo.CreateResumeVariant(ctx, resume.ID, p.ID, label, focus, targetRole, mode, customized, job)
		}
		if errors.Is(err, ErrVariantLimit) {
			writeVariantLimit(w, r)
			return
		}
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save variant failed")
			return
		}
		if variant == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
		resp["variant"] = variant
	}

	httputil.WriteJSON(w, http.StatusOK, resp)
}

// maxCustomizeJobDescriptionRunes bounds the posting text an AI tailor reads;
// the posting shapes the retrieval query and the prompt, never the variant.
const maxCustomizeJobDescriptionRunes = 8000

// tailorResumeWithRAG tailors resume through the multi-layer token-saving path:
//  1. Deterministic JD distillation strips EEO/benefits boilerplate and extracts
//     a canonical skill + requirement fingerprint.
//  2. Exact canonical cache hit serves at 0 tokens even across whitespace/footer noise.
//  3. Aggressive >=85% cross-job similarity auto-reuse serves an existing cached
//     tailoring for the same base résumé revision at 0 tokens unless fresh=true.
//  4. Resume-first provider prompt prefix caching (Anthropic cache_control,
//     OpenAI prompt_cache_key, Gemini implicit prefix) + optional lean-delta
//     scoping keeps repeated same-résumé tailorings dramatically cheaper.
func (h *Handler) tailorResumeWithRAG(
	ctx context.Context,
	profileID string,
	resume *Resume,
	ai *resumeopenai.Client,
	focus, targetRole, jobDescription, depth, targetLabel string,
	fresh bool,
	hosted *profile.Profile,
) (json.RawMessage, TokenSavingsStats, bool, error) {
	if depth != "lean" {
		depth = "full"
	}
	var origMapping Mapping
	if err := json.Unmarshal(resume.Mapping, &origMapping); err != nil {
		return nil, TokenSavingsStats{}, false, fmt.Errorf("decode resume mapping: %w", err)
	}
	chunks := h.loadEmbeddedChunks(ctx, resume)
	// Use career-evidence content hash (excludes contact, templateId, presentation)
	// so fixing a phone number or switching templates never busts tailor reuse or
	// provider prompt-cache keys.
	_, _, resumeHash, _ := extractResumeStructure(resume.Mapping)
	if resumeHash == "" {
		resumeHash = resumeContentFingerprint(chunks, resume.Mapping)
	}

	jdMaxRunes := 2400
	topK := 6
	if depth == "lean" {
		jdMaxRunes = 1600
		topK = 4
	}
	distilled := DistillJobDescription(focus, targetRole, jobDescription, jdMaxRunes)
	query := strings.TrimSpace(strings.Join([]string{focus, targetRole, distilled.Text}, " "))
	selected, tokenSavings := SelectRelevantChunks(resume.Mapping, chunks, query, "", "", topK, true)
	if depth == "lean" && tokenSavings.VectorMode == "vector_rag" {
		tokenSavings.VectorMode = "lean_delta"
	}
	tokenSavings.TailorDepth = depth
	tokenSavings.JDOriginalTokens = distilled.OriginalTokens
	tokenSavings.JDDistilledTokens = distilled.DistilledTokens
	tokenSavings.JDSavedTokens = distilled.SavedTokens

	patchCtx := BuildChunkPatchContext(origMapping, selected)
	cacheScope := "tailor_" + depth
	if hosted != nil {
		cacheScope = "hosted_job_draft_" + depth
	}
	cacheRequest := resumeAICacheRequest{
		Operation: aiCacheOpCustomize, Provider: ai.Provider(), Model: ai.Model(),
		Scope: cacheScope, Focus: focus, TargetRole: targetRole,
		JobDescription: distilled.CanonicalFingerprint,
		Chunks:         selected, Payload: patchCtx,
	}
	cacheKey := resumeAICacheKey(cacheRequest)

	var tailored json.RawMessage
	applyPatch := func(raw json.RawMessage) error {
		patch, _ := unwrapCachedTailorResponse(raw)
		patched, _, applyErr := ApplyResumePatchOrFullMapping(origMapping, patch, false)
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

	// Fast path 1: exact canonical cache hit (0 AI tokens, immune to EEO/whitespace noise).
	if hosted == nil && !fresh {
		if raw, hit := h.cachedAIResponse(ctx, resume.ID, profileID, cacheKey, false); hit {
			if applyErr := applyPatch(raw); applyErr == nil {
				tokenSavings.CacheHitKind = "exact"
				tokenSavings.SourceCacheKey = cacheKey
				tokenSavings.SimilarityPercent = 100
				tokenSavings.SentChunkTokens = 0
				tokenSavings.SavedTokens = tokenSavings.TotalResumeTokens + distilled.OriginalTokens
				tokenSavings.SavedPercent = 100
				return tailored, tokenSavings, true, nil
			}
		}
		// Fast path 2: aggressive >=85% cross-job similarity auto-reuse on the same résumé.
		if simHit, ok := h.findSimilarCachedTailor(ctx, resume.ID, profileID, resumeHash, depth, distilled.Fingerprint); ok {
			if applyErr := applyPatch(simHit.Patch); applyErr == nil {
				tokenSavings.CacheHitKind = "similar"
				tokenSavings.SourceCacheKey = simHit.CacheKey
				tokenSavings.ReusedProvider = simHit.Provider
				tokenSavings.ReusedModel = simHit.Model
				tokenSavings.SimilarityPercent = simHit.SimilarityPercent
				tokenSavings.MatchedFromLabel = simHit.MatchedLabel
				tokenSavings.SentChunkTokens = 0
				tokenSavings.SavedTokens = tokenSavings.TotalResumeTokens + distilled.OriginalTokens
				tokenSavings.SavedPercent = 100
				return tailored, tokenSavings, true, nil
			}
		}
	}

	promptCacheKey := "lb-res-" + resume.ID + "-" + resumeHash
	if len(promptCacheKey) > 64 {
		promptCacheKey = promptCacheKey[:64]
	}

	var promptCachedTokens int
	call := func(ctx context.Context) (json.RawMessage, int, int, error) {
		res, callErr := jobai.PatchResumeChunksCached(
			ctx, ai, "tailor", patchCtx, "", focus, targetRole, distilled.Text, "",
			jobai.PatchResumeOptions{
				PromptCacheKey: promptCacheKey,
				SkillHints:     distilled.Fingerprint.Skills,
				LeanDelta:      depth == "lean",
			},
		)
		if callErr != nil {
			return nil, 0, 0, callErr
		}
		promptCachedTokens = res.CachedPromptTokens
		return wrapCachedTailorResponse(resumeHash, depth, targetLabel, distilled.Fingerprint, res.Raw), res.PromptTokens, res.CompletionTokens, nil
	}

	var cached bool
	var err error
	if hosted != nil {
		cached, err = h.runHostedDraft(ctx, hosted, resume.ID, ai, aiCacheOpCustomize, cacheKey, func(ctx context.Context) (json.RawMessage, error) {
			raw, _, _, callErr := call(ctx)
			return raw, callErr
		}, applyPatch)
	} else {
		cached, err = h.runCachedResumeAIWithUsage(ctx, profileID, resume.ID, ai, aiCacheOpCustomize, cacheKey, fresh,
			func() (json.RawMessage, int, int, error) { return call(ctx) }, applyPatch)
	}
	if err != nil {
		return nil, TokenSavingsStats{}, false, err
	}
	tokenSavings.SourceCacheKey = cacheKey
	if cached {
		tokenSavings.CacheHitKind = "exact"
		tokenSavings.SimilarityPercent = 100
		tokenSavings.SentChunkTokens = 0
		tokenSavings.SavedTokens = tokenSavings.TotalResumeTokens + distilled.OriginalTokens
		tokenSavings.SavedPercent = 100
	} else {
		tokenSavings.PromptCachedTokens = promptCachedTokens
		// Report RAG + JD distillation savings separately from provider prompt-cache
		// hits so overlapping cached tokens are never double-counted in SavedTokens.
		totalBaseline := tokenSavings.TotalResumeTokens + distilled.OriginalTokens
		totalSaved := tokenSavings.SavedTokens + distilled.SavedTokens
		if totalBaseline > 0 {
			if totalSaved > totalBaseline {
				totalSaved = totalBaseline
			}
			tokenSavings.SavedTokens = totalSaved
			tokenSavings.SavedPercent = int(float64(totalSaved)*100.0/float64(totalBaseline) + 0.5)
		}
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
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireAIResumeAccess(r.Context(), p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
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
		writeJSONBodyErr(w, r, err, "invalid json")
		return
	}
	text := strings.TrimSpace(body.Text)
	if text == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "text required")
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
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	// Owner-only: a non-owner must not trigger a billable AI call against a
	// résumé they don't own (a "not found" hides existence, mirroring GET).
	if resume == nil || resume.OwnerProfileID != p.ID {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}

	ai, err := h.resolveAIClient(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if ai == nil || !ai.Enabled() {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", errAINotConfigured)
		return
	}
	start := time.Now()
	rewritten, err := jobai.RewriteBullet(ctx, ai, text, body.Role, body.Company, body.Focus)
	h.recordResumeAIUsage(ctx, p.ID, ai, start, err)
	if err != nil {
		status, msg := resumeopenai.ErrorResponse(err, "bullet rewrite failed")
		httputil.LogAndWriteErrForRequest(w, r, err, status, msg)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"rewritten": strings.TrimSpace(rewritten)})
}

func writeVariantLimit(w http.ResponseWriter, r *http.Request) {
	httputil.WriteErrForRequest(w, r, http.StatusConflict, "", fmt.Sprintf(
		"you can keep up to %d saved versions of a résumé; delete one first", maxSavedVariantsPerResume))
}
