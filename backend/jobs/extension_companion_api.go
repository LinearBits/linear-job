package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const maxBatchStatusItems = 80

type extensionResumeCatalogSource interface {
	ExtensionResumeCatalog(ctx context.Context, ownerID string) (json.RawMessage, error)
	ResumeVariantMappingForOwner(ctx context.Context, variantID, ownerID string) (json.RawMessage, bool, error)
}

type extensionVariantParentStore interface {
	ResumeVariantParentID(ctx context.Context, variantID, ownerID string) (resumeID string, found bool, err error)
}

func (h *Handler) variantParentResumeID(ctx context.Context, variantID, ownerID string) (resumeID string, checked bool, found bool, err error) {
	if h.resumes == nil || variantID == "" {
		return "", false, false, nil
	}
	if store, ok := h.resumes.(extensionVariantParentStore); ok {
		parentID, okFound, perr := store.ResumeVariantParentID(ctx, variantID, ownerID)
		return parentID, true, okFound, perr
	}
	return "", false, false, nil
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
									if parentID, checked, parentFound, perr := h.variantParentResumeID(ctx, prefVariant, profileID); perr == nil && checked {
										if parentFound && parentID == prefResume {
											validVariant = prefVariant
										}
									} else if owned, oerr := h.resumes.ResumeVariantOwnedBy(ctx, prefVariant, profileID); oerr == nil && owned {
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
			return "", nil, false, nil //nolint:nilerr // malformed UUID treated as missing variant
		}
		if parentID, checked, parentFound, perr := h.variantParentResumeID(ctx, variantID, profileID); perr != nil {
			return "", nil, false, perr
		} else if checked {
			if !parentFound {
				return "", nil, false, nil
			}
			if resumeID == "" {
				resumeID = parentID
			} else if parentID != resumeID {
				return "", nil, false, nil
			}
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
		return "", nil, false, nil //nolint:nilerr // malformed UUID treated as missing resume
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid status")
		return
	}
	searchQuery := strings.ToLower(clampLen(strings.TrimSpace(query.Get("q")), maxDirectoryQueryLen))
	page, err := h.repo.ListApplications(r.Context(), profileID, limit, 0, statusFilter, searchQuery)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	counts, err := h.repo.ApplicationStats(r.Context(), profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	interviews, err := h.repo.ListInterviewEvents(r.Context(), profileID, false)
	if err != nil {
		slog.WarnContext(r.Context(), "jobs: extension interview events lookup failed", "profile", profileID, "error", err)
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
	conn, ok := h.requireExtensionConnection(w, r)
	if !ok {
		return
	}
	profileID, writer := conn.ProfileID, extensionWriter(conn)
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
		return
	}
	var body extensionPatchApplicationBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.UndoCapture {
		h.undoExtensionCapture(w, r, id, profileID)
		return
	}
	upd := ApplicationUpdate{ExpectedUpdatedAt: body.ExpectedUpdatedAt.at}
	if msg := applyLeadPatchPayload(&upd, body.applicationLeadPatchPayload); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	if body.Status != nil {
		st := strings.ToLower(strings.TrimSpace(*body.Status))
		if !applicationStatuses[st] {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid status")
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
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeId")
				return
			}
			rid = strings.TrimSpace(rid)
			if rid != "" {
				if _, err := database.ParseUUID(rid); err != nil {
					httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeId")
					return
				}
				if h.resumes == nil {
					httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume store not available")
					return
				}
				_, found, err := h.resumes.ResumeMappingForOwner(r.Context(), rid, profileID)
				if err != nil {
					httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "resume lookup failed")
					return
				}
				if !found {
					httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "resume not found")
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
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeVariantId")
				return
			}
			vid = strings.TrimSpace(vid)
			if vid != "" {
				if _, err := database.ParseUUID(vid); err != nil {
					httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeVariantId")
					return
				}
				if h.resumes == nil {
					httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume store not available")
					return
				}
				targetResumeID := ""
				if upd.SetResume {
					if upd.ResumeID == nil {
						httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resumeVariantId requires a matching resumeId")
						return
					}
					targetResumeID = *upd.ResumeID
				} else if existing, gerr := h.repo.GetApplication(r.Context(), id, profileID); gerr != nil {
					httputil.LogAndWriteErrForRequest(w, r, gerr, http.StatusInternalServerError, "application lookup failed")
					return
				} else if existing != nil && existing.ResumeID != nil {
					targetResumeID = strings.TrimSpace(*existing.ResumeID)
				}
				if parentID, checked, parentFound, perr := h.variantParentResumeID(r.Context(), vid, profileID); perr != nil {
					httputil.LogAndWriteErrForRequest(w, r, perr, http.StatusInternalServerError, "resume variant lookup failed")
					return
				} else if checked {
					if !parentFound {
						httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "resume variant not found")
						return
					}
					if targetResumeID != "" && parentID != targetResumeID {
						httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resumeVariantId does not belong to resumeId")
						return
					}
				} else {
					owned, err := h.resumes.ResumeVariantOwnedBy(r.Context(), vid, profileID)
					if err != nil {
						httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "resume variant lookup failed")
						return
					}
					if !owned {
						httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "resume variant not found")
						return
					}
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
	if h.writeApplicationUpdateError(w, r, id, profileID, err) {
		return
	}
	if updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	}
	h.recordApplicationWriter(r.Context(), writer, updated.ID)
	if from := lockedPreviousStatus(updated, prevStatus); upd.Status != nil && from != updated.Status {
		h.recordWriterStageEvent(r.Context(), writer, updated.ID, from, updated.Status, movedStageNote(updated.Status))
	}
	h.publishApplication(profileID, updated, writer.Source)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"status":      updated.Status,
		"application": updated,
	})
}

// handleExtensionBatchStatus resolves tracked pipeline status for up to 80 job
// cards in a single request to power feed badges on job boards. With share set,
// the cards also count toward the open roles of the employer whose careers page
// they are on.
func (h *Handler) handleExtensionBatchStatus(w http.ResponseWriter, r *http.Request) {
	conn, ok := h.requireExtensionConnection(w, r)
	if !ok {
		return
	}
	profileID := conn.ProfileID
	store, ok := h.extensionStore(w)
	if !ok {
		return
	}
	type batchItemInput struct {
		Key           string `json:"key"`
		URL           string `json:"url"`
		ATS           string `json:"ats"`
		ExternalJobID string `json:"externalJobId"`
		Title         string `json:"title"`
		Company       string `json:"company"`
		Location      string `json:"location"`
	}
	var body struct {
		Items []batchItemInput `json:"items"`
		URLs  []string         `json:"urls"`
		Share bool             `json:"share"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10)).Decode(&body); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	if len(body.Items) == 0 && len(body.URLs) > 0 {
		body.Items = make([]batchItemInput, 0, min(len(body.URLs), maxBatchStatusItems))
		for _, rawURL := range body.URLs {
			u := strings.TrimSpace(rawURL)
			if u == "" {
				continue
			}
			body.Items = append(body.Items, batchItemInput{Key: u, URL: u})
			if len(body.Items) >= maxBatchStatusItems {
				break
			}
		}
	}
	if len(body.Items) > maxBatchStatusItems {
		body.Items = body.Items[:maxBatchStatusItems]
	}
	if body.Share && slices.Contains(conn.Scopes, scopeApplicationsWrite) {
		listings := make([]sharedListing, len(body.Items))
		for i, item := range body.Items {
			listings[i] = sharedListing{URL: item.URL, Title: item.Title, Location: item.Location}
		}
		h.shareListings(profileID, listings)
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
		extID := extensionExternalJobID(ats, clampLen(strings.TrimSpace(item.ExternalJobID), maxShortFieldLen))
		lookup := ExtensionCaptureLookup{
			SourceURL:     canonicalURL,
			CanonicalURL:  canonicalURL,
			ATSProvider:   ats,
			ATSTenant:     extensionATSTenant(canonicalURL, ats),
			ExternalJobID: extID,
		}
		lookup.describe(item.Title, item.Company, item.Location)
		entries[i] = batchEntry{key: key, lookup: lookup}
		lookups[i] = lookup
		validIdx = append(validIdx, i)
	}
	if batchStore, ok := store.(interface {
		LookupExtensionBatchStatuses(ctx context.Context, profileID string, lookups []ExtensionCaptureLookup) (map[int]extensionBatchStatusMatch, error)
	}); ok {
		resolved, err := batchStore.LookupExtensionBatchStatuses(r.Context(), profileID, lookups)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "batch lookup failed")
			return
		}
		for _, i := range validIdx {
			match, found := resolved[i]
			if !found {
				continue
			}
			matches[entries[i].key] = match.payload()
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
			matches[entries[i].key] = extensionBatchMatchOf(app).payload()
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
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "resume catalog query failed")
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

// handleSetActiveResume lets the signed-in web app persist the user's Main
// Résumé (activeResumeId / optional activeResumeVariantId) so Job Companion
// and Linear Jobs share one source of truth.
func (h *Handler) handleSetActiveResume(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	h.setActiveResumeForProfile(w, r, p.ID)
}

// handleExtensionSetActiveResume persists the candidate's preferred active
// résumé (and optional tailored variant) inside ApplicantProfile.Extra so
// extension scoring, downloads, and bootstrap stay synchronized across tabs.
func (h *Handler) handleExtensionSetActiveResume(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	h.setActiveResumeForProfile(w, r, profileID)
}

func (h *Handler) setActiveResumeForProfile(w http.ResponseWriter, r *http.Request, profileID string) {
	ctx := r.Context()
	if h.resumes == nil || h.repo == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume service unavailable")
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resumeId required")
		return
	}
	if _, err := database.ParseUUID(resumeID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeId")
		return
	}
	if _, found, err := h.resumes.ResumeMappingForOwner(ctx, resumeID, profileID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "resume lookup failed")
		return
	} else if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "resume not found")
		return
	}
	if variantID != "" {
		if _, err := database.ParseUUID(variantID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid variantId")
			return
		}
		if parentID, checked, parentFound, perr := h.variantParentResumeID(ctx, variantID, profileID); perr != nil {
			httputil.LogAndWriteErrForRequest(w, r, perr, http.StatusInternalServerError, "variant lookup failed")
			return
		} else if checked {
			if !parentFound {
				httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "resume variant not found")
				return
			}
			if parentID != resumeID {
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "variantId does not belong to resumeId")
				return
			}
		} else {
			owned, err := h.resumes.ResumeVariantOwnedBy(ctx, variantID, profileID)
			if err != nil {
				httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "variant lookup failed")
				return
			}
			if !owned {
				httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "resume variant not found")
				return
			}
		}
	}

	set, remove := map[string]string{"activeResumeId": resumeID}, []string{"activeResumeVariantId"}
	if variantID != "" {
		set["activeResumeVariantId"], remove = variantID, nil
	}
	if err := h.setApplicantProfileExtra(ctx, profileID, set, remove); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	resp := map[string]any{
		"ok":                    true,
		"activeResumeId":        resumeID,
		"activeResumeVariantId": variantID,
	}
	if mainResume := h.buildMainResumeSnapshot(ctx, profileID, resumeID, variantID); mainResume != nil {
		resp["mainResume"] = mainResume
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
}
