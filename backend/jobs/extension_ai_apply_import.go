package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/pgtext"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobparse"
)

// applyResumeSelection validates an explicit resume/variant selection or,
// when omitted on a new application, picks the best-matching résumé version
// for the job automatically. wrote reports whether it changed the row (and so
// its updatedAt); a selection the row already holds writes nothing.
func (h *Handler) applyResumeSelection(ctx context.Context, profileID, appID string, currentResumeID *string, explicitResumeID, explicitVariantID string, chosen bool, job JobMatchData) (chosenResumeID string, wrote bool) {
	if h.resumes == nil {
		return "", false
	}
	resID := strings.TrimSpace(explicitResumeID)
	varID := strings.TrimSpace(explicitVariantID)
	update := ApplicationUpdate{}

	if resID != "" {
		if _, err := database.ParseUUID(resID); err == nil {
			if _, ok, rerr := h.resumes.ResumeMappingForOwner(ctx, resID, profileID); rerr == nil && ok {
				update.SetResume = true
				update.ResumeID = &resID
				// A base the person picked replaces a version linked to it.
				update.SetResumeVariant = chosen && varID == ""
				chosenResumeID = resID
			}
		}
	}
	if varID != "" {
		if _, err := database.ParseUUID(varID); err == nil {
			targetResumeID := resID
			if targetResumeID == "" && currentResumeID != nil {
				targetResumeID = strings.TrimSpace(*currentResumeID)
			}
			if parentID, checked, parentFound, perr := h.variantParentResumeID(ctx, varID, profileID); perr == nil && checked {
				if parentFound && (targetResumeID == "" || parentID == targetResumeID) {
					update.SetResumeVariant = true
					update.ResumeVariantID = &varID
				}
			} else if perr == nil {
				if owned, oerr := h.resumes.ResumeVariantOwnedBy(ctx, varID, profileID); oerr == nil && owned {
					update.SetResumeVariant = true
					update.ResumeVariantID = &varID
				}
			}
		}
	}
	// If no explicit résumé or variant was requested and the application has
	// none yet, auto-select the best-matching résumé across the candidate's
	// tracks. A chosen variant already carries its base résumé.
	if !update.SetResume && !update.SetResumeVariant && (currentResumeID == nil || strings.TrimSpace(*currentResumeID) == "") {
		rec := h.recommendResumesForJob(ctx, profileID, job)
		if rec.RecommendedResumeID != "" {
			id := rec.RecommendedResumeID
			update.SetResume = true
			update.ResumeID = &id
			chosenResumeID = id
		}
	}
	if (update.SetResume || update.SetResumeVariant) && resumeSelectionChanges(ctx, h.repo, appID, profileID, update) {
		if _, err := h.repo.UpdateApplication(ctx, appID, profileID, update); err != nil {
			slog.WarnContext(ctx, "jobs: extension import résumé selection failed", "application", appID, "error", err)
			return strings.TrimSpace(derefOr(currentResumeID, "")), false
		}
		wrote = true
	}
	if chosenResumeID == "" && currentResumeID != nil {
		chosenResumeID = strings.TrimSpace(*currentResumeID)
	}
	return chosenResumeID, wrote
}

// extensionResumeChoice is the résumé a capture may apply. Job Companion
// versions without the resumeChosen marker send the default résumé with every
// capture, so unmarked ids only fill an application that has none.
func extensionResumeChoice(app *Application, resumeID, variantID string, chosen bool) (string, string) {
	linked := strings.TrimSpace(derefOr(app.ResumeID, "")+derefOr(app.ResumeVariantID, "")) != ""
	if linked && !chosen {
		return "", ""
	}
	return resumeID, variantID
}

// resumeSelectionChanges reports whether update sets a résumé or variant the
// application does not already hold. An unreadable row counts as a change.
func resumeSelectionChanges(ctx context.Context, repo Store, appID, profileID string, update ApplicationUpdate) bool {
	current, err := repo.GetApplication(ctx, appID, profileID)
	if err != nil || current == nil {
		return true
	}
	same := func(have, want *string) bool {
		return strings.TrimSpace(derefOr(have, "")) == strings.TrimSpace(derefOr(want, ""))
	}
	return (update.SetResume && !same(current.ResumeID, update.ResumeID)) ||
		(update.SetResumeVariant && !same(current.ResumeVariantID, update.ResumeVariantID))
}

// handleExtensionImportAndQueueAIApply atomically imports an external posting
// captured by the Job Companion Chrome extension into the candidate's pipeline,
// binds the chosen or best-matching résumé version, ensures AI Apply is active,
// and queues an AI Apply run in one step.
func (h *Handler) handleExtensionImportAndQueueAIApply(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	conn, ok := h.requireExtensionConnection(w, r)
	if !ok {
		return
	}
	profileID := conn.ProfileID
	extStore, ok := h.extensionStore(w, r)
	if !ok {
		return
	}
	aiStore, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	p, err := h.profileByID(ctx, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "profile lookup failed")
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}

	var body struct {
		ClientEventID   string          `json:"clientEventId"`
		URL             string          `json:"url"`
		CanonicalURL    string          `json:"canonicalUrl"`
		ATS             string          `json:"ats"`
		ExternalJobID   string          `json:"externalJobId"`
		Title           string          `json:"title"`
		Company         string          `json:"company"`
		CompanyURL      string          `json:"companyUrl"`
		Location        string          `json:"location"`
		Description     string          `json:"description"`
		Snapshot        string          `json:"snapshot"`
		Notes           *string         `json:"notes"`
		Detection       json.RawMessage `json:"detection"`
		CatalogJobID    string          `json:"catalogJobId"`
		ApplyURL        string          `json:"applyUrl"`
		Post            json.RawMessage `json:"post"`
		ResumeID        string          `json:"resumeId"`
		ResumeVariantID string          `json:"resumeVariantId"`
		ResumeChosen    bool            `json:"resumeChosen"`
		// ObservedUpdatedAt is the version the notes were written against; a
		// newer row keeps its own.
		ObservedUpdatedAt applicationVersion `json:"observedUpdatedAt"`
		// ConfirmNotSubmitted overrides the possible-previous-submit refusal.
		ConfirmNotSubmitted bool `json:"confirmNotSubmitted"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&body); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "", "request body too large")
			return
		}
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	// Page text can carry a NUL, which the text and jsonb columns refuse.
	for _, field := range []*string{&body.Title, &body.Company, &body.Location, &body.Description, &body.Snapshot, &body.ClientEventID, &body.ExternalJobID, body.Notes} {
		if field != nil {
			*field = pgtext.Text(*field)
		}
	}
	body.URL = strings.TrimSpace(body.URL)
	if len(body.URL) > maxExtensionURLLength {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "url is too long")
		return
	}
	canonicalURL, err := canonicalizeExtensionURL(body.URL)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "valid http(s) url required")
		return
	}
	parsed, _ := url.Parse(canonicalURL)
	if candidate := strings.TrimSpace(body.CanonicalURL); candidate != "" {
		if normalized, cerr := canonicalizeExtensionURL(candidate); cerr == nil {
			candidateURL, _ := url.Parse(normalized)
			if parsed != nil && candidateURL != nil && strings.EqualFold(parsed.Hostname(), candidateURL.Hostname()) {
				canonicalURL = normalized
			}
		}
	}
	body.Title = clampLen(strings.TrimSpace(body.Title), maxTitleLen)
	body.Company = clampLen(strings.TrimSpace(body.Company), maxTitleLen)
	body.Location = clampLen(strings.TrimSpace(body.Location), maxShortFieldLen)
	body.Description = clampLen(jobparse.NormalizeDescription(body.Description), maxCoverLetterLen)
	body.ClientEventID = clampLen(strings.TrimSpace(body.ClientEventID), 120)
	body.ExternalJobID = clampLen(strings.TrimSpace(body.ExternalJobID), maxShortFieldLen)
	body.ATS = normalizeExtensionATS(body.ATS)
	body.ExternalJobID = extensionExternalJobID(body.ATS, body.ExternalJobID)
	detection, ok := extensionDetection(body.Detection)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid detection payload")
		return
	}
	body.Detection = detection
	catalogJobID := strings.TrimSpace(body.CatalogJobID)
	if _, uuidErr := database.ParseUUID(catalogJobID); uuidErr != nil {
		catalogJobID = ""
	}
	applyURL := extensionApplyURL(body.ApplyURL)
	captureFields := make(map[string]any, 8)
	if applyURL != "" {
		captureFields["applyUrl"] = applyURL
	}
	if post := sanitizeCapturePost(body.Post); post != nil {
		captureFields["post"] = post
	}
	if body.Title != "" {
		captureFields["title"] = body.Title
	}
	if body.Company != "" {
		captureFields["company"] = body.Company
	}
	if website := employerWebsite(body.CompanyURL); website != "" {
		captureFields["companyWebsite"] = website
	}
	if body.Location != "" {
		captureFields["location"] = body.Location
	}
	if body.Description != "" {
		captureFields["description"] = body.Description
	}
	if snap := clampLen(strings.TrimSpace(body.Snapshot), maxCoverLetterLen); snap != "" {
		captureFields["snapshot"] = snap
	}
	capturePayload, _ := json.Marshal(captureFields)

	capture := ExtensionCaptureInput{
		SourceURL:        canonicalURL,
		CanonicalURL:     canonicalURL,
		ATSProvider:      body.ATS,
		ATSTenant:        extensionIdentityTenant(canonicalURL, applyURL, body.ATS),
		ExternalJobID:    body.ExternalJobID,
		ClientEventID:    body.ClientEventID,
		Title:            body.Title,
		Company:          body.Company,
		Location:         body.Location,
		Description:      body.Description,
		Status:           "saved",
		CapturePayload:   capturePayload,
		DetectionPayload: body.Detection,
		CatalogJobID:     catalogJobID,
		Reserve:          h.reserveCapture(profileID),
	}
	_, edits, err := h.prepareExtensionCapture(ctx, extStore, profileID, capture.lookup(), "", extensionUpsertRequest{
		Status: "saved", Notes: body.Notes, ClientEventID: body.ClientEventID, ObservedUpdatedAt: body.ObservedUpdatedAt,
	})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "import failed")
		return
	}
	record, created, err := extStore.UpsertExtensionCapture(ctx, profileID, capture)
	if writeDailyJobLimit(w, err) {
		edits.undo()
		return
	}
	if err != nil {
		edits.undo()
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "import failed")
		return
	}
	if edits.pending {
		if _, err := h.repo.UpdateApplication(ctx, record.ApplicationID, profileID, edits.update); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not save notes")
			return
		}
	}
	app, err := h.repo.GetApplication(ctx, record.ApplicationID, profileID)
	if err != nil || app == nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "application lookup failed")
		return
	}
	if created {
		h.recordWriterStageEvent(ctx, extensionWriter(conn), app.ID, "", app.Status, trackedStageNote(app.Status))
	}
	resumeID, variantID := extensionResumeChoice(app, body.ResumeID, body.ResumeVariantID, body.ResumeChosen)
	chosenResumeID, _ := h.applyResumeSelection(ctx, profileID, app.ID, app.ResumeID, resumeID, variantID, body.ResumeChosen, JobMatchData{
		ID:          app.JobID,
		Title:       firstNonBlank(body.Title, app.JobTitle),
		CompanyName: firstNonBlank(body.Company, app.JobCompany),
		Description: body.Description,
	})
	if refreshed, rerr := h.repo.GetApplication(ctx, app.ID, profileID); rerr == nil && refreshed != nil {
		app = refreshed
	}

	if !ensureAIApplyEnabledOrErr(w, r, ctx, aiStore, p.ID) {
		return
	}
	_ = h.releaseExpiredAIApplyRuns(ctx, aiStore, p.ID)
	grant := aiApplyGrantCache{}
	run, runCreated, skip, err := h.queueAIApplyForApplicationWithOptions(ctx, aiStore, p, app.ID, "manual", &grant,
		aiApplyQueueOptions{ConfirmNotSubmitted: body.ConfirmNotSubmitted})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not queue AI Apply")
		return
	}

	resp := map[string]any{
		"status":         app.Status,
		"application":    app,
		"capture":        record,
		"created":        created,
		"runCreated":     runCreated,
		"queued":         skip == nil,
		"chosenResumeId": chosenResumeID,
		"timestamp":      time.Now().UTC(),
	}
	if skip == nil {
		resp["run"] = run
	} else {
		resp["skipped"] = skip
	}
	if score, verdict := h.captureMatchScore(ctx, profileID, app.JobID, firstNonBlank(body.Title, app.JobTitle), firstNonBlank(body.Company, app.JobCompany), body.Description); score != nil {
		resp["matchScore"] = *score
		if verdict != "" {
			resp["matchVerdict"] = verdict
		}
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
}
