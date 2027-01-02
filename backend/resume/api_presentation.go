package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type resumePresentationUpdater interface {
	UpdateResumePresentation(ctx context.Context, id, ownerID, templateID string, presentation json.RawMessage) (*Resume, bool, error)
}

type resumeVariantTemplateUpdater interface {
	UpdateResumeVariantTemplate(ctx context.Context, resumeID, variantID, ownerID, templateID string, presentation json.RawMessage) (*ResumeVariant, bool, error)
}

var _ resumeVariantTemplateUpdater = (*Repository)(nil)

// handleUpdateResumePresentation updates only templateId and presentation on a
// base résumé without touching content_hash, section_hashes, raw_text, or
// resume_chunks — so restyling costs 0 tokens and never invalidates tailor cache.
func (h *Handler) handleUpdateResumePresentation(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	var body struct {
		TemplateID   string          `json:"templateId"`
		Presentation json.RawMessage `json:"presentation"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGoExtractorFileBytes)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSONBodyErr(w, r, err, "invalid json")
		return
	}
	hasPres := len(body.Presentation) > 0 && string(body.Presentation) != "null"
	if hasPres {
		safePres, ok := validateAndSanitizePresentation(body.Presentation)
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid presentation")
			return
		}
		body.Presentation = safePres
	}
	body.TemplateID = strings.TrimSpace(body.TemplateID)
	if body.TemplateID == "" && !hasPres {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "templateId or presentation required")
		return
	}

	store, ok := h.repo.(resumePresentationUpdater)
	if !ok {
		// Fallback for minimal fake stores in tests.
		existing, err := h.repo.GetResume(ctx, resumeID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if existing == nil || existing.OwnerProfileID != p.ID {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
		updatedMapping, err := applyPresentationToMapping(existing.Mapping, body.TemplateID, body.Presentation)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid presentation")
			return
		}
		updated, found, err := h.repo.UpdateResume(ctx, resumeID, p.ID, nil, sanitizeMappingSourceStyle(updatedMapping), nil, nil)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
			return
		}
		if !found || updated == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, updated)
		return
	}
	updated, found, err := store.UpdateResumePresentation(ctx, resumeID, p.ID, body.TemplateID, sanitizePresentationJSON(body.Presentation))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !found || updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, updated)
}

// handleUpdateVariantTemplate sets or clears a variant's template/presentation
// override at 0 tokens. Pass inheritTemplate:true (or empty templateId and null
// presentation) to reset the variant to inherit its parent résumé's look.
func (h *Handler) handleUpdateVariantTemplate(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	variantID := r.PathValue("variantID")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	store, ok := h.repo.(resumeVariantTemplateUpdater)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusNotImplemented, "", "variant template updates unavailable")
		return
	}
	var body struct {
		TemplateID      string          `json:"templateId"`
		Presentation    json.RawMessage `json:"presentation"`
		InheritTemplate bool            `json:"inheritTemplate"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGoExtractorFileBytes)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSONBodyErr(w, r, err, "invalid json")
		return
	}
	templateID := strings.TrimSpace(body.TemplateID)
	presentation := body.Presentation
	if body.InheritTemplate {
		templateID = ""
		presentation = nil
	} else {
		hasPres := len(presentation) > 0 && string(presentation) != "null"
		if hasPres {
			safePres, ok := validateAndSanitizePresentation(presentation)
			if !ok {
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid presentation")
				return
			}
			presentation = safePres
		}
		if templateID == "" && !hasPres {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "templateId, presentation, or inheritTemplate: true is required")
			return
		}
	}
	variant, found, err := store.UpdateResumeVariantTemplate(ctx, resumeID, variantID, p.ID, templateID, sanitizePresentationJSON(presentation))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update variant template failed")
		return
	}
	if !found || variant == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, variant)
}

func validateAndSanitizePresentation(raw json.RawMessage) (json.RawMessage, bool) {
	if !isJSONObject(raw) {
		return nil, false
	}
	safeRaw, err := database.JSONBSafe(raw)
	if err != nil {
		return nil, false
	}
	var pres ResumePresentation
	if err := json.Unmarshal(safeRaw, &pres); err != nil {
		return nil, false
	}
	if !validResumePresentation(&pres) {
		return nil, false
	}
	return sanitizePresentationJSON(safeRaw), true
}

func sanitizePresentationJSON(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	wrapped, err := json.Marshal(map[string]json.RawMessage{"presentation": raw})
	if err != nil {
		return nil
	}
	clean := sanitizeMappingSourceStyle(wrapped)
	var out struct {
		Presentation json.RawMessage `json:"presentation"`
	}
	if err := json.Unmarshal(clean, &out); err != nil {
		return nil
	}
	if len(out.Presentation) == 0 || string(out.Presentation) == "null" {
		return nil
	}
	return out.Presentation
}
