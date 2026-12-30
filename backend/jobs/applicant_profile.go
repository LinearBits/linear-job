package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type impersonationState interface {
	IsImpersonating(context.Context) bool
}

func (h *Handler) handleGetApplicantProfile(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if state, ok := h.auth.(impersonationState); ok && state.IsImpersonating(r.Context()) {
		profile, err := h.repo.GetApplicantProfile(r.Context(), p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"profile": redactForImpersonation(profile)})
		return
	}
	provisioned, err := h.ensureApplyInbox(r.Context(), p.ID)
	if err != nil {
		slog.WarnContext(r.Context(), "jobs: applicant profile apply inbox provisioning failed", "profile", p.ID, "error", err)
		profile, getErr := h.repo.GetApplicantProfile(r.Context(), p.ID)
		if getErr != nil {
			httputil.LogAndWriteErrForRequest(w, r, getErr, http.StatusInternalServerError, "query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"profile": profile})
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"profile": provisioned})
}

func (h *Handler) handlePutApplicantProfile(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var raw json.RawMessage
	if !decodeJSONBody(w, r, &raw) {
		return
	}
	var body ApplicantProfile
	var sent map[string]json.RawMessage
	if json.Unmarshal(raw, &sent) != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	delete(sent, "createdAt")
	delete(sent, "updatedAt")
	for _, field := range []string{"currentSalary", "expectedBonus"} {
		value, sentValue := sent[field]
		if !sentValue {
			continue
		}
		var amount *float64
		if err := json.Unmarshal(value, &amount); err != nil || (amount != nil && (*amount < 0 || *amount > maxSalaryValue)) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Enter a pay amount between 0 and 10,000,000.")
			return
		}
		if amount != nil {
			sent[field], _ = json.Marshal(int(math.Round(*amount)))
		}
	}
	normalized, _ := json.Marshal(sent)
	if json.Unmarshal(normalized, &body) != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	if !validProfileExtra(body.Extra) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "extra must be an object")
		return
	}
	stored, err := h.repo.GetApplicantProfile(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if missingAny(sent, profileExtraKeys) {
		keepOmittedProfileFields(&body, stored, sent)
	}
	keepExtensionExtra(&body, stored)
	keepVaultExtra(&body, stored)
	if msg := normalizeVaultFields(&body); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	storedStartDate := ""
	if stored != nil {
		storedStartDate = stored.StartDate
	}
	if err := normalizeProfileFieldsKeeping(&body, time.Now().UTC(), storedStartDate); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	body.Email = clampLen(strings.TrimSpace(body.Email), maxShortFieldLen)
	body.FullName = clampLen(strings.TrimSpace(body.FullName), maxShortFieldLen)
	body.Phone = clampLen(strings.TrimSpace(body.Phone), maxShortFieldLen)
	body.Location = clampLen(strings.TrimSpace(body.Location), maxShortFieldLen)
	body.Address = clampLen(strings.TrimSpace(body.Address), maxShortFieldLen)
	body.SalaryExpectation = clampLen(strings.TrimSpace(body.SalaryExpectation), maxShortFieldLen)
	body.LinkedInURL = strings.TrimSpace(body.LinkedInURL)
	body.GitHubURL = strings.TrimSpace(body.GitHubURL)
	body.PortfolioURL = strings.TrimSpace(body.PortfolioURL)
	if msg := checkProfileContact(&body, stored); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	body.Gender = clampLen(strings.TrimSpace(body.Gender), maxShortFieldLen)
	body.VeteranStatus = clampLen(strings.TrimSpace(body.VeteranStatus), maxShortFieldLen)
	body.DisabilityStatus = clampLen(strings.TrimSpace(body.DisabilityStatus), maxShortFieldLen)
	saved, err := h.patchApplicantProfile(ctx, p.ID, body, profileWriteFields(sent))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"profile": saved})
}

// checkProfileContact refuses what autofill would paste wrong — a malformed
// email, or a link that is not an http(s) address (a "javascript:" portfolio
// link would land in an employer's form) — and adds https:// to bare links. A
// value the stored profile already holds is left as it is, so an older entry
// never blocks saving another field.
func checkProfileContact(body *ApplicantProfile, stored *ApplicantProfile) string {
	var was ApplicantProfile
	if stored != nil {
		was = *stored
	}
	if body.Email != "" && body.Email != strings.TrimSpace(was.Email) && !validProfileEmail(body.Email) {
		return "Enter an email like name@example.com."
	}
	links := []struct {
		value *string
		was   string
		label string
	}{
		{&body.LinkedInURL, was.LinkedInURL, "LinkedIn"},
		{&body.GitHubURL, was.GitHubURL, "GitHub"},
		{&body.PortfolioURL, was.PortfolioURL, "portfolio"},
	}
	for _, link := range links {
		if *link.value == "" || *link.value == strings.TrimSpace(link.was) {
			continue
		}
		normalized, ok := normalizeProfileURL(*link.value)
		if !ok {
			return "Enter your " + link.label + " link as a web address like https://example.com/you."
		}
		if len(normalized) > 2000 {
			return "Enter a " + link.label + " link of at most 2,000 characters."
		}
		*link.value = normalized
	}
	return ""
}

// handleImportApplicantProfile prefills the autofill vault (plus blank Answer
// Library seeds and ApplyPreferences by default) from a résumé the user owns:
// it fans out already-parsed LLM résumé fields at zero extra token cost and
// fills only blank fields so the user's own edits always win.
func (h *Handler) handleImportApplicantProfile(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	var body struct {
		ResumeID           string `json:"resumeId"`
		IncludeAnswers     *bool  `json:"includeAnswers"`
		IncludePreferences *bool  `json:"includePreferences"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.ResumeID = strings.TrimSpace(body.ResumeID)
	if body.ResumeID == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resumeId required")
		return
	}
	if _, err := database.ParseUUID(body.ResumeID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid resumeId")
		return
	}
	if h.resumes == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume store not available")
		return
	}
	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, body.ResumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "resume not found")
		return
	}
	includeAnswers := true
	if body.IncludeAnswers != nil {
		includeAnswers = *body.IncludeAnswers
	}
	includePreferences := true
	if body.IncludePreferences != nil {
		includePreferences = *body.IncludePreferences
	}
	saved, enrichment, err := h.EnrichFromResumeMapping(ctx, p.ID, body.ResumeID, mapping, ResumeEnrichmentOptions{
		IncludeAnswers:     includeAnswers,
		IncludePreferences: includePreferences,
		Force:              true,
	})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"profile":    saved,
		"imported":   true,
		"enrichment": enrichment,
	})
}

// resumeContact holds the identity fields we lift out of a résumé mapping.
type resumeContact struct {
	name, email, phone, location, linkedin, github, portfolio string
}

// contactFromResumeMapping parses the résumé mapping's contact block (kept as a
// local shape so jobs doesn't depend on the resume package's types) and
// routes links to LinkedIn / GitHub / portfolio by host.
func contactFromResumeMapping(raw json.RawMessage) resumeContact {
	var shape struct {
		Contact struct {
			Name     string   `json:"name"`
			Email    string   `json:"email"`
			Phone    string   `json:"phone"`
			Location string   `json:"location"`
			Links    []string `json:"links"`
		} `json:"contact"`
	}
	out := resumeContact{}
	if len(raw) == 0 || json.Unmarshal(raw, &shape) != nil {
		return out
	}
	c := shape.Contact
	out.name = strings.TrimSpace(c.Name)
	out.email = strings.TrimSpace(c.Email)
	out.phone = strings.TrimSpace(c.Phone)
	out.location = strings.TrimSpace(c.Location)
	for _, link := range c.Links {
		link = strings.TrimSpace(link)
		if link == "" {
			continue
		}
		lower := strings.ToLower(link)
		switch {
		case strings.Contains(lower, "linkedin.") && out.linkedin == "":
			out.linkedin = link
		case strings.Contains(lower, "github.") && out.github == "":
			out.github = link
		case out.portfolio == "":
			out.portfolio = link
		}
	}
	return out
}

func redactForImpersonation(p *ApplicantProfile) *ApplicantProfile {
	if p == nil {
		return nil
	}
	out := *p
	out.Gender, out.VeteranStatus, out.DisabilityStatus = "", "", ""
	out.RaceEthnicity, out.SexualOrientation, out.Transgender, out.Nationality = "", "", "", ""
	out.DateOfBirth, out.Address, out.AddressLine2, out.PostalCode = "", "", "", ""
	out.CurrentSalary, out.ExpectedBonus, out.SalaryExpectation = nil, nil, ""
	return &out
}
