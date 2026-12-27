package jobs

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobparse"
)

const (
	extensionTokenLifetime     = 180 * 24 * time.Hour
	maxExtensionURLLength      = 4096
	maxExtensionDetectionBytes = 8192
)

type extensionDataStore interface {
	CreateExtensionDevice(ctx context.Context, profileID, name, tokenHash, tokenPrefix string, scopes []string, expiresAt time.Time) (ExtensionDevice, error)
	ListExtensionDevices(ctx context.Context, profileID string) ([]ExtensionDevice, error)
	RevokeExtensionDevice(ctx context.Context, profileID, id string) (bool, error)
	// AuthenticateExtensionToken resolves an active token to its profile and
	// stored scopes.
	AuthenticateExtensionToken(ctx context.Context, tokenHash string) (profileID string, scopes []string, ok bool, err error)
	FindExtensionCapture(ctx context.Context, profileID string, lookup ExtensionCaptureLookup) (*ExtensionCaptureRecord, error)
	UpsertExtensionCapture(ctx context.Context, profileID string, input ExtensionCaptureInput) (ExtensionCaptureRecord, bool, error)
}

func (h *Handler) extensionStore(w http.ResponseWriter) (extensionDataStore, bool) {
	store, ok := h.repo.(extensionDataStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "extension service unavailable")
		return nil, false
	}
	return store, true
}

func extensionTokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func newExtensionToken() (string, string, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", "", err
	}
	token := "ljx_" + base64.RawURLEncoding.EncodeToString(secret)
	prefix := token
	if len(prefix) > 12 {
		prefix = prefix[:12]
	}
	return token, prefix, nil
}

func (h *Handler) handleCreateExtensionToken(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	// The token authenticates the AI Apply runner and the companion API on its
	// own, so minting one for an impersonated member would bypass every
	// session-side impersonation guard.
	if h.refuseCredentialWhileImpersonating(w, r) {
		return
	}
	store, ok := h.extensionStore(w)
	if !ok {
		return
	}
	var body struct {
		Name    string `json:"name"`
		AIApply bool   `json:"aiApply"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	body.Name = extensionDeviceName(body.Name)
	token, prefix, err := newExtensionToken()
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "token creation failed")
		return
	}
	scopes := h.extensionTokenScopes(r.Context(), p, body.AIApply)
	device, err := store.CreateExtensionDevice(r.Context(), p.ID, body.Name, extensionTokenHash(token), prefix, scopes, time.Now().UTC().Add(extensionTokenLifetime))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "token creation failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"token": token, "device": device})
	h.notifyExtensionConnected(p.ID, device)
}

func (h *Handler) handleListExtensionTokens(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	store, ok := h.extensionStore(w)
	if !ok {
		return
	}
	devices, err := store.ListExtensionDevices(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"devices": devices})
}

func (h *Handler) handleRevokeExtensionToken(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseConnectionChangeWhileImpersonating(w, r) {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	store, ok := h.extensionStore(w)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid connection id")
		return
	}
	revoked, err := store.RevokeExtensionDevice(r.Context(), p.ID, id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "revoke failed")
		return
	}
	if !revoked {
		httputil.WriteErr(w, http.StatusNotFound, "connection not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// extensionBearerToken reads an extension token from the Authorization header.
func extensionBearerToken(r *http.Request) (string, bool) {
	parts := strings.Fields(strings.TrimSpace(r.Header.Get("Authorization")))
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || !strings.HasPrefix(parts[1], "ljx_") || len(parts[1]) > 128 {
		return "", false
	}
	return parts[1], true
}

// ExtensionTokenProfile resolves the profile behind the request's extension
// token. present is false when the request carries no extension token; ok is
// false when it carries one that is unknown, expired or revoked.
func (h *Handler) ExtensionTokenProfile(ctx context.Context, r *http.Request) (profileID string, present, ok bool, err error) {
	token, present := extensionBearerToken(r)
	if !present {
		return "", false, false, nil
	}
	store, supported := h.repo.(extensionDataStore)
	if !supported {
		return "", true, false, nil
	}
	profileID, _, ok, err = store.AuthenticateExtensionToken(ctx, extensionTokenHash(token))
	return profileID, true, ok, err
}

// requireExtensionProfile authenticates the extension token and checks it
// holds the scope the matched route requires (extensionRouteScope).
func (h *Handler) requireExtensionProfile(w http.ResponseWriter, r *http.Request) (string, bool) {
	conn, ok := h.requireExtensionConnection(w, r)
	return conn.ProfileID, ok
}

func (h *Handler) handleExtensionBootstrap(w http.ResponseWriter, r *http.Request) {
	conn, ok := h.requireExtensionConnection(w, r)
	if !ok {
		return
	}
	profileID, scopes := conn.ProfileID, conn.Scopes
	resp := map[string]any{
		"apiVersion": "2026-11-11",
		"connected":  true,
		"scopes":     scopes,
	}
	h.addExtensionBootstrapConnection(r.Context(), conn, resp)
	if !h.addExtensionBootstrapVault(w, r.Context(), profileID, scopes, resp) {
		return
	}
	if h.repo != nil {
		if prefs, prefErr := h.repo.GetApplyPreferences(r.Context(), profileID); prefErr == nil {
			resp["preferences"] = prefs
		}
		if unread, unreadErr := h.repo.CountEmailUnread(r.Context(), profileID); unreadErr == nil {
			resp["unreadMailCount"] = unread
		}
		if counts, countsErr := h.repo.ApplicationStats(r.Context(), profileID); countsErr == nil {
			resp["applicationCounts"] = counts
		}
	}
	if activeID, activeVariantID, found, resErr := h.preferredExtensionResumeSelection(r.Context(), profileID); resErr == nil && found {
		resp["activeResumeId"] = activeID
		if activeVariantID != "" {
			resp["activeResumeVariantId"] = activeVariantID
		}
		if mainResume := h.buildMainResumeSnapshot(r.Context(), profileID, activeID, activeVariantID); mainResume != nil {
			resp["mainResume"] = mainResume
		}
	}
	h.enrichExtensionBootstrap(r.Context(), profileID, planTimezone(r), resp)
	if payload, merr := json.Marshal(resp); merr == nil {
		etag := `W/"` + hashSecret(string(payload))[:16] + `"`
		w.Header().Set("ETag", etag)
		w.Header().Set("Cache-Control", "private, no-cache")
		w.Header().Set("Vary", "Authorization")
		if ifNoneMatchMatches(r.Header.Get("If-None-Match"), etag) {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
}

func ifNoneMatchMatches(header, etag string) bool {
	if header == "" || etag == "" {
		return false
	}
	norm := strings.TrimPrefix(strings.TrimSpace(etag), "W/")
	for _, part := range strings.Split(header, ",") {
		cand := strings.TrimSpace(part)
		if cand == "*" || strings.TrimPrefix(cand, "W/") == norm {
			return true
		}
	}
	return false
}

func applicantProfileForApplication(profile ApplicantProfile) ApplicantProfile {
	profile.Email = profile.ApplyInboxAddress
	return profile
}

func (h *Handler) handleExtensionApplicationStatus(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	store, ok := h.extensionStore(w)
	if !ok {
		return
	}
	var body struct {
		URL           string `json:"url"`
		ApplyURL      string `json:"applyUrl"`
		ATS           string `json:"ats"`
		ExternalJobID string `json:"externalJobId"`
		Title         string `json:"title"`
		Company       string `json:"company"`
		Location      string `json:"location"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	sourceURL := strings.TrimSpace(body.URL)
	canonicalURL, err := canonicalizeExtensionURL(sourceURL)
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "valid http(s) url required")
		return
	}
	atsProvider := normalizeExtensionATS(body.ATS)
	externalJobID := strings.TrimSpace(body.ExternalJobID)
	if len(externalJobID) > maxShortFieldLen {
		httputil.WriteErr(w, http.StatusBadRequest, "externalJobId is too long")
		return
	}
	externalJobID = extensionExternalJobID(atsProvider, externalJobID)
	lookup := ExtensionCaptureLookup{
		SourceURL:     canonicalURL,
		CanonicalURL:  canonicalURL,
		ATSProvider:   atsProvider,
		ATSTenant:     extensionIdentityTenant(canonicalURL, extensionApplyURL(body.ApplyURL), atsProvider),
		ExternalJobID: externalJobID,
	}
	lookup.describe(body.Title, body.Company, body.Location)
	record, err := store.FindExtensionCapture(r.Context(), profileID, lookup)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if record == nil {
		resp := map[string]any{"tracked": false, "status": "untracked"}
		if possible := possibleDuplicate(r.Context(), store, profileID, lookup); possible != nil {
			resp["possibleDuplicate"] = possible
		}
		httputil.WriteJSON(w, http.StatusOK, resp)
		return
	}
	application, err := h.repo.GetApplication(r.Context(), record.ApplicationID, profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if application == nil {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"tracked": false, "status": "untracked"})
		return
	}
	httputil.WriteJSON(w, http.StatusOK, extensionStatusResponse(application, record))
}

func (h *Handler) handleUpsertExtensionApplication(w http.ResponseWriter, r *http.Request) {
	conn, ok := h.requireExtensionConnection(w, r)
	if !ok {
		return
	}
	h.upsertApplicationByURL(w, r, extensionWriter(conn))
}

// handleUpsertApplicationByURL is the extension's capture for a signed-in
// session: pasting a careers link into the pipeline saves the same record the
// Job Companion would.
func (h *Handler) handleUpsertApplicationByURL(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	h.upsertApplicationByURL(w, r, applicationWriter{ProfileID: p.ID, Source: ApplicationChangeSourceWeb})
}

func (h *Handler) upsertApplicationByURL(w http.ResponseWriter, r *http.Request, writer applicationWriter) {
	profileID := writer.ProfileID
	store, ok := h.extensionStore(w)
	if !ok {
		return
	}
	var body extensionUpsertRequest
	if !decodeExtensionUpsert(w, r, &body) {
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
		httputil.WriteErr(w, http.StatusBadRequest, "url is too long")
		return
	}
	canonicalURL, err := canonicalizeExtensionURL(body.URL)
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "valid http(s) url required")
		return
	}
	parsed, _ := url.Parse(canonicalURL)
	if candidate := strings.TrimSpace(body.CanonicalURL); candidate != "" {
		if normalized, candidateErr := canonicalizeExtensionURL(candidate); candidateErr == nil {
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
	body.ClientEventID = strings.TrimSpace(body.ClientEventID)
	if len(body.ClientEventID) > 120 {
		httputil.WriteErr(w, http.StatusBadRequest, "clientEventId is too long")
		return
	}
	body.ExternalJobID = strings.TrimSpace(body.ExternalJobID)
	if len(body.ExternalJobID) > maxShortFieldLen {
		httputil.WriteErr(w, http.StatusBadRequest, "externalJobId is too long")
		return
	}
	body.ATS = normalizeExtensionATS(body.ATS)
	body.ExternalJobID = extensionExternalJobID(body.ATS, body.ExternalJobID)
	body.URL = canonicalURL
	if body.Status == "" {
		body.Status = "saved"
	}
	if body.Status != "saved" && body.Status != "in_progress" && body.Status != "applied" {
		httputil.WriteErr(w, http.StatusBadRequest, "status must be saved, in_progress, or applied")
		return
	}
	detection, ok := extensionDetection(body.Detection)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid detection payload")
		return
	}
	body.Detection = detection
	// catalogJobId comes from POST /catalog/match; a malformed id is ignored,
	// and the repository ignores one the caller may not see.
	catalogJobID := strings.TrimSpace(body.CatalogJobID)
	if _, uuidErr := database.ParseUUID(catalogJobID); uuidErr != nil {
		catalogJobID = ""
	}
	attachID := h.extensionAttachTarget(r.Context(), profileID, body.ApplicationID)
	captureFields := make(map[string]any, 8)
	applyURL := extensionApplyURL(body.ApplyURL)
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
		RefreshOnly:      body.RefreshOnly,
		SourceURL:        body.URL,
		CanonicalURL:     canonicalURL,
		ATSProvider:      body.ATS,
		ATSTenant:        extensionIdentityTenant(canonicalURL, applyURL, body.ATS),
		ExternalJobID:    body.ExternalJobID,
		ClientEventID:    body.ClientEventID,
		Title:            body.Title,
		Company:          body.Company,
		Location:         body.Location,
		Description:      body.Description,
		Status:           body.Status,
		AppliedAt:        body.AppliedAt,
		CapturePayload:   capturePayload,
		DetectionPayload: body.Detection,
		CatalogJobID:     catalogJobID,
		ApplicationID:    attachID,
		Separate:         body.Separate,
		Reserve:          h.reserveCapture(profileID),
	}
	// The stage before this capture, so a saved→applied change lands on the
	// application's timeline like every other stage move.
	prevStatus, edits, err := h.prepareExtensionCapture(r.Context(), store, profileID, capture.lookup(), attachID, body)
	if writeDailyJobLimit(w, err) {
		return
	}
	possible := possibleDuplicate(r.Context(), store, profileID, capture.lookup())
	record, created, err := store.UpsertExtensionCapture(r.Context(), profileID, capture)
	if writeDailyJobLimit(w, err) {
		return
	}
	if errors.Is(err, errExtensionRefreshUntracked) {
		httputil.WriteErr(w, http.StatusNotFound, "save this job before refreshing its details")
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	h.applyExtensionUpsertLeadFields(r.Context(), profileID, record.ApplicationID, body, edits)
	application, err := h.repo.GetApplication(r.Context(), record.ApplicationID, profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if application == nil {
		httputil.WriteErr(w, http.StatusInternalServerError, "save failed")
		return
	}
	h.recordApplicationWriter(r.Context(), writer, application.ID)
	if created {
		h.recordWriterStageEvent(r.Context(), writer, application.ID, "", application.Status, trackedStageNote(application.Status))
	} else if prevStatus != "" && prevStatus != application.Status {
		h.recordWriterStageEvent(r.Context(), writer, application.ID, prevStatus, application.Status, movedStageNote(application.Status))
	}
	chosenResumeID, wroteResume := "", false
	if !body.RefreshOnly {
		// The website sends a résumé only when the member picked one there.
		resumeID, variantID := extensionResumeChoice(application, body.ResumeID, body.ResumeVariantID, body.ResumeChosen || writer.Source == ApplicationChangeSourceWeb)
		chosenResumeID, wroteResume = h.applyResumeSelection(r.Context(), profileID, application.ID, application.ResumeID, resumeID, variantID, body.ResumeChosen, JobMatchData{
			ID:          application.JobID,
			Title:       firstNonBlank(body.Title, application.JobTitle),
			CompanyName: firstNonBlank(body.Company, application.JobCompany),
			Description: body.Description,
		})
	}
	if wroteResume {
		if refreshed, rerr := h.repo.GetApplication(r.Context(), application.ID, profileID); rerr == nil && refreshed != nil {
			application = refreshed
		}
	}
	h.publishApplication(profileID, application, writer.Source)
	resp := map[string]any{
		"status":      application.Status,
		"application": application,
		"capture":     record,
		"created":     created,
		"matchedBy":   record.MatchedBy,
	}
	if created && possible != nil {
		resp["possibleDuplicate"] = possible
	}
	if chosenResumeID != "" {
		resp["chosenResumeId"] = chosenResumeID
	}
	if kept := edits.conflicts(application); len(kept) > 0 {
		resp["conflicts"] = kept
	}
	// Match-on-capture: score the clipped job against the profile's active résumé
	// so the popup can show fit at capture time. Absent when there is no résumé or
	// no description to score — never rendered as a zero.
	if score, verdict := h.captureMatchScore(r.Context(), profileID, application.JobID, body.Title, body.Company, body.Description); score != nil {
		resp["matchScore"] = *score
		if verdict != "" {
			resp["matchVerdict"] = verdict
		}
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
}

// extensionApplyURL canonicalizes a scraped employer apply link, or "" when it
// is not a usable http(s) URL.
func extensionApplyURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	canonical, err := canonicalizeExtensionURL(raw)
	if err != nil {
		return ""
	}
	return canonical
}

func normalizeExtensionATS(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	switch value {
	case "greenhouse", "lever", "ashby", "workday", "smartrecruiters", "icims", "taleo",
		"bamboohr", "workable", "rippling", "gem", "jobvite", "jazzhr", "recruitee",
		"personio", "pinpoint", "dover", "breezy", "successfactors",
		"linkedin", "indeed", "glassdoor", "ziprecruiter", "dice", "wellfound", "handshake":
		return value
	default:
		return "generic"
	}
}

// extensionExternalJobID is the posting id a capture may be matched by. Older
// extensions send a path word such as "career" for these two providers, which
// every role of the employer would share.
func extensionExternalJobID(ats, id string) string {
	switch {
	case ats == "generic":
		return ""
	case (ats == "successfactors" || ats == "ziprecruiter") && !strings.ContainsAny(id, "0123456789"):
		return ""
	}
	return id
}

func canonicalizeExtensionURL(raw string) (string, error) {
	canonical, err := applymail.CanonicalizeExtensionURL(raw)
	return jobparse.BoardAdURL(canonical), err
}

func extensionJSONObject(raw json.RawMessage) bool {
	var object map[string]json.RawMessage
	return json.Unmarshal(raw, &object) == nil && object != nil
}

// extensionDetection checks a capture's detection object and makes it
// storable: a page string carrying a NUL, or half an emoji cut by the
// extension, arrives as an escape the jsonb column refuses.
func extensionDetection(raw json.RawMessage) (json.RawMessage, bool) {
	if len(raw) == 0 {
		return json.RawMessage(`{}`), true
	}
	if len(raw) > maxExtensionDetectionBytes || !extensionJSONObject(raw) {
		return nil, false
	}
	safe, err := database.JSONBSafe(raw)
	return safe, err == nil
}

// extensionIdentityTenant is the ATS tenant behind a capture's identity. A job
// board page (a LinkedIn post or job that links the employer's ATS) says
// nothing about the tenant, so the employer apply link supplies it there;
// otherwise the page URL does, as before.
func extensionIdentityTenant(pageURL, applyURL, atsProvider string) string {
	if applyURL != "" && jobparse.IsATSProvider(atsProvider) && extensionJobBoardHost(pageURL) {
		if ref, ok := jobparse.ParseATSBoardURL(applyURL); ok && ref.Provider == atsProvider {
			if tenant := extensionATSTenant(applyURL, atsProvider); tenant != "" {
				return tenant
			}
		}
	}
	return extensionATSTenant(pageURL, atsProvider)
}

func extensionJobBoardHost(rawURL string) bool {
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	host := strings.TrimPrefix(strings.ToLower(parsed.Hostname()), "www.")
	for _, board := range []string{"linkedin.com", "indeed.com", "glassdoor.com", "ziprecruiter.com", "dice.com", "wellfound.com", "angel.co", "joinhandshake.com"} {
		if host == board || strings.HasSuffix(host, "."+board) {
			return true
		}
	}
	return false
}

func extensionATSTenant(rawURL, atsProvider string) string {
	if atsProvider == "" || atsProvider == "generic" {
		return ""
	}
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Hostname() == "" {
		return ""
	}
	host := strings.TrimPrefix(strings.ToLower(parsed.Hostname()), "www.")
	if atsProvider == "workday" {
		return host
	}
	if atsProvider == "greenhouse" {
		if board := strings.TrimSpace(parsed.Query().Get("for")); board != "" {
			return host + "/" + strings.ToLower(board)
		}
	}
	parts := strings.FieldsFunc(parsed.EscapedPath(), func(r rune) bool { return r == '/' })
	if len(parts) == 0 {
		return host
	}
	first, err := url.PathUnescape(parts[0])
	if err != nil {
		first = parts[0]
	}
	return host + "/" + strings.ToLower(first)
}

// captureMatchScore scores a just-clipped job against the profile's active
// résumé so the extension popup can show fit at capture time. Returns (nil, "")
// when there is no résumé or nothing to score — an absent score must render as
// missing, never as a zero.
func (h *Handler) captureMatchScore(ctx context.Context, profileID, jobID, title, company, description string) (*int, string) {
	if h.resumes == nil || strings.TrimSpace(description) == "" {
		return nil, ""
	}
	resumeID, mapping, found, err := h.resolveExtensionResumeMapping(ctx, profileID, "", "")
	if err != nil || !found || !resumeHasEvidence(mapping) {
		return nil, ""
	}
	res := h.scoreFitOne(ctx, resumeID, mapping, JobMatchData{
		ID:          jobID,
		Title:       title,
		Description: description,
		CompanyName: company,
	})
	score := res.Score
	return &score, res.Verdict
}
