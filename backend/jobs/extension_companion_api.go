package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

const maxBatchStatusItems = 80

type extensionResumeCatalogSource interface {
	ExtensionResumeCatalog(ctx context.Context, ownerID string) (json.RawMessage, error)
	ResumeVariantMappingForOwner(ctx context.Context, variantID, ownerID string) (json.RawMessage, bool, error)
}

func (h *Handler) preferredExtensionResumeSelection(ctx context.Context, profileID string) (resumeID, variantID string, found bool, err error) {
	if h.resumes == nil {
		return "", "", false, nil
	}
	if h.repo != nil {
		if p, perr := h.repo.GetApplicantProfile(ctx, profileID); perr == nil && p != nil && len(p.Extra) > 0 {
			var extra map[string]any
			if json.Unmarshal(p.Extra, &extra) == nil {
				prefResume, _ := extra["activeResumeId"].(string)
				prefVariant, _ := extra["activeResumeVariantId"].(string)
				prefResume = strings.TrimSpace(prefResume)
				prefVariant = strings.TrimSpace(prefVariant)
				if prefResume != "" {
					if _, uerr := database.ParseUUID(prefResume); uerr == nil {
						if _, ok, rerr := h.resumes.ResumeMappingForOwner(ctx, prefResume, profileID); rerr == nil && ok {
							validVariant := ""
							if prefVariant != "" {
								if _, verr := database.ParseUUID(prefVariant); verr == nil {
									if owned, oerr := h.resumes.ResumeVariantOwnedBy(ctx, prefVariant, profileID); oerr == nil && owned {
										validVariant = prefVariant
									}
								}
							}
							return prefResume, validVariant, true, nil
						}
					}
				}
			}
		}
	}
	latestID, ok, lerr := h.resumes.LatestResumeIDForOwner(ctx, profileID)
	if lerr != nil || !ok || latestID == "" {
		return "", "", false, lerr
	}
	return latestID, "", true, nil
}

func (h *Handler) resolveExtensionResumeMapping(ctx context.Context, profileID, resumeID, variantID string) (string, json.RawMessage, bool, error) {
	if h.resumes == nil {
		return "", nil, false, nil
	}
	variantID = strings.TrimSpace(variantID)
	resumeID = strings.TrimSpace(resumeID)
	if resumeID == "" && variantID == "" {
		prefResume, prefVariant, found, err := h.preferredExtensionResumeSelection(ctx, profileID)
		if err != nil || !found {
			return "", nil, false, err
		}
		resumeID = prefResume
		variantID = prefVariant
	}
	if variantID != "" {
		if _, err := database.ParseUUID(variantID); err != nil {
			return "", nil, false, nil
		}
		if cat, ok := h.resumes.(extensionResumeCatalogSource); ok {
			mapping, found, err := cat.ResumeVariantMappingForOwner(ctx, variantID, profileID)
			if err != nil || !found {
				return "", nil, found, err
			}
			return resumeID, mapping, true, nil
		}
	}
	if resumeID == "" {
		latestID, _, found, err := h.preferredExtensionResumeSelection(ctx, profileID)
		if err != nil || !found || latestID == "" {
			return "", nil, false, err
		}
		resumeID = latestID
	} else if _, err := database.ParseUUID(resumeID); err != nil {
		return "", nil, false, nil
	}
	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, resumeID, profileID)
	return resumeID, mapping, found, err
}

// handleExtensionListApplications returns the signed-in token's recent pipeline
// items, aggregate status counts, and upcoming interview events.
func (h *Handler) handleExtensionListApplications(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	query := r.URL.Query()
	limit := 25
	if raw := strings.TrimSpace(query.Get("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			limit = min(n, 100)
		}
	}
	statusFilter := strings.ToLower(strings.TrimSpace(query.Get("status")))
	if statusFilter == "all" {
		statusFilter = ""
	}
	if statusFilter != "" && !applicationStatuses[statusFilter] {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid status")
		return
	}
	searchQuery := strings.ToLower(clampLen(strings.TrimSpace(query.Get("q")), maxDirectoryQueryLen))
	page, err := h.repo.ListApplications(r.Context(), profileID, limit, 0, statusFilter, searchQuery)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	counts, err := h.repo.ApplicationStats(r.Context(), profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	interviews, err := h.repo.ListInterviewEvents(r.Context(), profileID, false)
	if err != nil {
		slog.Warn("jobs: extension interview events lookup failed", "profile", profileID, "error", err)
		interviews = []InterviewEvent{}
	}
	if interviews == nil {
		interviews = []InterviewEvent{}
	}
	apps := page.Applications
	if apps == nil {
		apps = []Application{}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"items":           apps,
		"applications":    apps,
		"total":           page.Total,
		"counts":          counts,
		"interviewEvents": interviews,
	})
}

// handleExtensionPatchApplication updates status, private candidate notes, and
// optional résumé / variant links on an existing tracked application.
func (h *Handler) handleExtensionPatchApplication(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid application id")
		return
	}
	var body extensionPatchApplicationBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	var upd ApplicationUpdate
	if msg := applyLeadPatchPayload(&upd, body.applicationLeadPatchPayload); msg != "" {
		httputil.WriteErr(w, http.StatusBadRequest, msg)
		return
	}
	if body.Status != nil {
		st := strings.ToLower(strings.TrimSpace(*body.Status))
		if !applicationStatuses[st] {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid status")
			return
		}
		upd.Status = &st
	}
	if body.Notes != nil {
		notes := clampLen(strings.TrimSpace(*body.Notes), maxCoverLetterLen)
		upd.Notes = &notes
	}
	if len(body.ResumeID) > 0 {
		upd.SetResume = true
		if string(body.ResumeID) != "null" {
			var rid string
			if err := json.Unmarshal(body.ResumeID, &rid); err != nil {
				httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
				return
			}
			rid = strings.TrimSpace(rid)
			if rid != "" {
				if _, err := database.ParseUUID(rid); err != nil {
					httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
					return
				}
				if h.resumes == nil {
					httputil.WriteErr(w, http.StatusServiceUnavailable, "resume store not available")
					return
				}
				_, found, err := h.resumes.ResumeMappingForOwner(r.Context(), rid, profileID)
				if err != nil {
					httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "resume lookup failed")
					return
				}
				if !found {
					httputil.WriteErr(w, http.StatusNotFound, "resume not found")
					return
				}
				upd.ResumeID = &rid
			}
		}
	}
	if len(body.ResumeVariantID) > 0 {
		upd.SetResumeVariant = true
		if string(body.ResumeVariantID) != "null" {
			var vid string
			if err := json.Unmarshal(body.ResumeVariantID, &vid); err != nil {
				httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeVariantId")
				return
			}
			vid = strings.TrimSpace(vid)
			if vid != "" {
				if _, err := database.ParseUUID(vid); err != nil {
					httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeVariantId")
					return
				}
				if h.resumes == nil {
					httputil.WriteErr(w, http.StatusServiceUnavailable, "resume store not available")
					return
				}
				owned, err := h.resumes.ResumeVariantOwnedBy(r.Context(), vid, profileID)
				if err != nil {
					httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "resume variant lookup failed")
					return
				}
				if !owned {
					httputil.WriteErr(w, http.StatusNotFound, "resume variant not found")
					return
				}
				upd.ResumeVariantID = &vid
			}
		}
	}
	prevStatus, allowed := h.validateApplicationStageChange(w, r, id, profileID, upd.Status)
	if !allowed {
		return
	}
	updated, err := h.repo.UpdateApplication(r.Context(), id, profileID, upd)
	if errors.Is(err, errApplicationResumeSelection) {
		httputil.WriteErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	if updated == nil {
		httputil.WriteErr(w, http.StatusNotFound, "application not found")
		return
	}
	if from := lockedPreviousStatus(updated, prevStatus); upd.Status != nil && from != updated.Status {
		h.recordApplicationStageEvent(r.Context(), updated.ID, profileID, "stage_change", from, updated.Status, movedStageNote(updated.Status))
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"status":      updated.Status,
		"application": updated,
	})
}

// handleExtensionBatchStatus resolves tracked pipeline status for up to 80 job
// cards in a single request to power feed badges on job boards.
func (h *Handler) handleExtensionBatchStatus(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	store, ok := h.extensionStore(w)
	if !ok {
		return
	}
	var body struct {
		Items []struct {
			Key           string `json:"key"`
			URL           string `json:"url"`
			ATS           string `json:"ats"`
			ExternalJobID string `json:"externalJobId"`
		} `json:"items"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10)).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	if len(body.Items) > maxBatchStatusItems {
		body.Items = body.Items[:maxBatchStatusItems]
	}
	matches := make(map[string]any, len(body.Items))
	type batchEntry struct {
		key    string
		lookup ExtensionCaptureLookup
	}
	entries := make([]batchEntry, len(body.Items))
	lookups := make([]ExtensionCaptureLookup, len(body.Items))
	validIdx := make([]int, 0, len(body.Items))
	for i, item := range body.Items {
		key := clampLen(strings.TrimSpace(item.Key), 160)
		if key == "" {
			key = strconv.Itoa(i)
		}
		canonicalURL, err := canonicalizeExtensionURL(strings.TrimSpace(item.URL))
		if err != nil {
			continue
		}
		ats := normalizeExtensionATS(item.ATS)
		extID := clampLen(strings.TrimSpace(item.ExternalJobID), maxShortFieldLen)
		if ats == "generic" {
			extID = ""
		}
		lookup := ExtensionCaptureLookup{
			SourceURL:     canonicalURL,
			CanonicalURL:  canonicalURL,
			ATSProvider:   ats,
			ATSTenant:     extensionATSTenant(canonicalURL, ats),
			ExternalJobID: extID,
		}
		entries[i] = batchEntry{key: key, lookup: lookup}
		lookups[i] = lookup
		validIdx = append(validIdx, i)
	}
	if batchStore, ok := store.(interface {
		LookupExtensionBatchStatuses(ctx context.Context, profileID string, lookups []ExtensionCaptureLookup) (map[int]extensionBatchStatusMatch, error)
	}); ok {
		resolved, err := batchStore.LookupExtensionBatchStatuses(r.Context(), profileID, lookups)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "batch lookup failed")
			return
		}
		for _, i := range validIdx {
			match, found := resolved[i]
			if !found {
				continue
			}
			matches[entries[i].key] = map[string]any{
				"tracked":       true,
				"status":        match.Status,
				"applicationId": match.ApplicationID,
				"updatedAt":     match.UpdatedAt,
			}
		}
	} else {
		for _, i := range validIdx {
			rec, err := store.FindExtensionCapture(r.Context(), profileID, entries[i].lookup)
			if err != nil || rec == nil {
				continue
			}
			app, err := h.repo.GetApplication(r.Context(), rec.ApplicationID, profileID)
			if err != nil || app == nil {
				continue
			}
			matches[entries[i].key] = map[string]any{
				"tracked":       true,
				"status":        app.Status,
				"applicationId": app.ID,
				"updatedAt":     app.UpdatedAt,
			}
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"matches": matches})
}

// handleExtensionListResumes returns the owner's uploaded résumés and tailored
// variants so the extension can switch active variants and download files.
func (h *Handler) handleExtensionListResumes(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	if h.resumes == nil {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"activeResumeId": "", "activeResumeVariantId": "", "resumes": []any{}})
		return
	}
	activeID, activeVariantID, _, _ := h.preferredExtensionResumeSelection(r.Context(), profileID)
	if cat, ok := h.resumes.(extensionResumeCatalogSource); ok {
		raw, err := cat.ExtensionResumeCatalog(r.Context(), profileID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "resume catalog query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"activeResumeId":        activeID,
			"activeResumeVariantId": activeVariantID,
			"resumes":               raw,
		})
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"activeResumeId":        activeID,
		"activeResumeVariantId": activeVariantID,
		"resumes":               []any{},
	})
}

// handleExtensionSetActiveResume persists the candidate's preferred active
// résumé (and optional tailored variant) inside ApplicantProfile.Extra so
// extension scoring, downloads, and bootstrap stay synchronized across tabs.
func (h *Handler) handleExtensionSetActiveResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	if h.resumes == nil || h.repo == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "resume service unavailable")
		return
	}
	var body struct {
		ResumeID  string `json:"resumeId"`
		VariantID string `json:"variantId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	resumeID := strings.TrimSpace(body.ResumeID)
	variantID := strings.TrimSpace(body.VariantID)
	if resumeID == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "resumeId required")
		return
	}
	if _, err := database.ParseUUID(resumeID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
		return
	}
	if _, found, err := h.resumes.ResumeMappingForOwner(ctx, resumeID, profileID); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "resume lookup failed")
		return
	} else if !found {
		httputil.WriteErr(w, http.StatusNotFound, "resume not found")
		return
	}
	if variantID != "" {
		if _, err := database.ParseUUID(variantID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid variantId")
			return
		}
		owned, err := h.resumes.ResumeVariantOwnedBy(ctx, variantID, profileID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "variant lookup failed")
			return
		}
		if !owned {
			httputil.WriteErr(w, http.StatusNotFound, "resume variant not found")
			return
		}
	}

	existing, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "profile lookup failed")
		return
	}
	merged := ApplicantProfile{}
	if existing != nil {
		merged = *existing
	}
	extra := map[string]any{}
	if len(merged.Extra) > 0 {
		_ = json.Unmarshal(merged.Extra, &extra)
		if extra == nil {
			extra = map[string]any{}
		}
	}
	extra["activeResumeId"] = resumeID
	if variantID != "" {
		extra["activeResumeVariantId"] = variantID
	} else {
		delete(extra, "activeResumeVariantId")
	}
	encodedExtra, err := json.Marshal(extra)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	merged.Extra = encodedExtra
	if _, err := h.repo.UpsertApplicantProfile(ctx, profileID, merged); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":                    true,
		"activeResumeId":        resumeID,
		"activeResumeVariantId": variantID,
	})
}

// handleExtensionDownloadResume streams the owner's résumé file or rendered
// variant document (PDF/DOCX) for instant 1-click download or attachment.
func (h *Handler) handleExtensionDownloadResume(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	if h.resumes == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "resume service unavailable")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	variantID := strings.TrimSpace(r.URL.Query().Get("variantId"))
	if id == "latest" {
		latest, prefVariant, found, err := h.preferredExtensionResumeSelection(r.Context(), profileID)
		if err != nil || !found || latest == "" {
			httputil.WriteErr(w, http.StatusNotFound, "no active resume")
			return
		}
		id = latest
		if variantID == "" && prefVariant != "" {
			variantID = prefVariant
		}
	} else if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid resume id")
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
			httputil.WriteErr(w, http.StatusBadRequest, "invalid variantId")
			return
		}
		filename, contentType, data, found, err = h.resumes.ResumeDocumentForVariant(r.Context(), variantID, profileID, format)
	} else {
		filename, contentType, data, found, err = h.resumeApplicationDocument(r.Context(), id, profileID, format)
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "resume download failed")
		return
	}
	if !found || len(data) == 0 || isResumePlaceholder(filename) {
		httputil.WriteErr(w, http.StatusNotFound, "resume file not found")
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
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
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
	if err := json.NewDecoder(io.LimitReader(r.Body, maxATSScoreBody)).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	jd := clampChars(firstNonBlank(body.JobDescription, body.Description), maxJDChars)
	if jd == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "jobDescription required")
		return
	}
	resolvedID, mapping, found, err := h.resolveExtensionResumeMapping(r.Context(), profileID, body.ResumeID, body.VariantID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "resume lookup failed")
		return
	}
	if !found || len(mapping) == 0 {
		httputil.WriteErr(w, http.StatusNotFound, "upload a resume in Linear Job first")
		return
	}
	result := evaluateJobMatch(mapping, JobMatchData{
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
