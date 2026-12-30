package jobs

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// handleExtensionUploadResume delegates multipart résumé uploads from Job
// Companion to the résumé handler under the caller's token profile. Requires
// vault:read in addition to the route's applications:write scope.
func (h *Handler) handleExtensionUploadResume(w http.ResponseWriter, r *http.Request) {
	conn, ok := h.requireExtensionConnection(w, r)
	if !ok {
		return
	}
	if !slices.Contains(conn.Scopes, scopeVaultRead) {
		writeInsufficientScope(w, scopeVaultRead)
		return
	}
	if h.resumeUploader == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume upload unavailable")
		return
	}
	h.resumeUploader.ExtensionUploadResume(w, r, conn.ProfileID)
}

// handleExtensionDownloadResume streams the owner's résumé file or rendered
// variant document (PDF/DOCX) for instant 1-click download or attachment.
func (h *Handler) handleExtensionDownloadResume(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	if h.resumes == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume service unavailable")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	variantID := strings.TrimSpace(r.URL.Query().Get("variantId"))
	if id == "latest" {
		latest, prefVariant, found, err := h.preferredExtensionResumeSelection(r.Context(), profileID)
		if err != nil || !found || latest == "" {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "no active resume")
			return
		}
		id = latest
		if variantID == "" && prefVariant != "" {
			variantID = prefVariant
		}
	} else if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resume id")
		return
	}
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format != "docx" {
		format = "pdf"
	}
	var (
		filename    string
		contentType string
		data        []byte
		found       bool
		err         error
	)
	if variantID != "" {
		if _, perr := database.ParseUUID(variantID); perr != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid variantId")
			return
		}
		if parentID, checked, parentFound, perr := h.variantParentResumeID(r.Context(), variantID, profileID); perr != nil {
			httputil.LogAndWriteErrForRequest(w, r, perr, http.StatusInternalServerError, "variant lookup failed")
			return
		} else if checked {
			if !parentFound || parentID != id {
				httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "resume file not found")
				return
			}
		}
		filename, contentType, data, found, err = h.resumes.ResumeDocumentForVariant(r.Context(), variantID, profileID, format)
	} else {
		filename, contentType, data, found, err = h.resumeApplicationDocument(r.Context(), id, profileID, format)
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "resume download failed")
		return
	}
	if !found || len(data) == 0 || isResumePlaceholder(filename) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "resume file not found")
		return
	}
	if contentType == "" {
		contentType = "application/pdf"
	}
	safeName := strings.Map(func(r rune) rune {
		if r == '"' || r == '\\' || r < 32 {
			return '_'
		}
		return r
	}, filename)
	if safeName == "" {
		safeName = "Resume.pdf"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename=%q`, safeName))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data) //nolint:gosec // G705: binary attachment download with explicit Content-Type and nosniff.
}

// handleExtensionATSScore runs the deterministic ATS & keyword gap scorer
// against the selected résumé or variant and the live job description.
func (h *Handler) handleExtensionATSScore(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	var body struct {
		ResumeID       string `json:"resumeId"`
		VariantID      string `json:"variantId"`
		JobTitle       string `json:"jobTitle"`
		Title          string `json:"title"`
		Company        string `json:"company"`
		JobDescription string `json:"jobDescription"`
		Description    string `json:"description"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxATSScoreBody)).Decode(&body); err != nil {
		writeJSONBodyErr(w, r, err)
		return
	}
	jd := clampChars(firstNonBlank(body.JobDescription, body.Description), maxJDChars)
	if jd == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "jobDescription required")
		return
	}
	resolvedID, mapping, found, err := h.resolveExtensionResumeMapping(r.Context(), profileID, body.ResumeID, body.VariantID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "resume lookup failed")
		return
	}
	if !found || len(mapping) == 0 {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "upload a resume in Linear Job first")
		return
	}
	result := h.scoreFitOne(r.Context(), resolvedID, mapping, JobMatchData{
		Title:       clampLen(firstNonBlank(body.JobTitle, body.Title), maxTitleLen),
		CompanyName: clampLen(strings.TrimSpace(body.Company), maxTitleLen),
		Description: jd,
	})
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"resumeId":  resolvedID,
		"variantId": strings.TrimSpace(body.VariantID),
		"match":     result,
	})
}
