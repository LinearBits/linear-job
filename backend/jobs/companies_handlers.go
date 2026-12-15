package jobs

import (
	"context"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"net/http"
	"regexp"
	"strings"
	"time"
)

func (h *Handler) handleMatch(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}

	var body struct {
		ResumeID string   `json:"resumeId"`
		JobIDs   []string `json:"jobIds"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.ResumeID = strings.TrimSpace(body.ResumeID)
	if body.ResumeID == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "resumeId required")
		return
	}
	if _, err := database.ParseUUID(body.ResumeID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
		return
	}
	if len(body.JobIDs) > matchJobIDsCap {
		httputil.WriteErr(w, http.StatusBadRequest, "too many jobIds (max 100)")
		return
	}
	if _, err := database.ParseUUIDs(body.JobIDs); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid jobIds")
		return
	}

	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, body.ResumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "resume not found")
		return
	}

	matches := map[string]MatchResult{}
	if len(body.JobIDs) > 0 {
		jobs, err := h.listJobsForMatch(ctx, body.JobIDs, p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		// This path keeps scoring live rather than reading back the stored
		// score, because the response carries fields the table does not keep
		// (summary, recommendations, role terms). scoreFits blends in the
		// vector score the board stored, so the live score matches the board's.
		// The write exists only so the score can be filtered, sorted and
		// counted in SQL later, so it is detached — the caller must not wait on
		// it or see it fail; a lexicon-only result never replaces a blended row.
		matches = h.scoreFits(ctx, body.ResumeID, mapping, jobs)
		h.persistMatchScoresDetached(ctx, body.ResumeID, matches)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"matches": matches})
}

var companySlugRe = regexp.MustCompile(`[^a-z0-9]+`)

func slugifyCompanyName(name string) string {
	s := companySlugRe.ReplaceAllString(strings.ToLower(name), "-")
	return strings.Trim(s, "-")
}

func (h *Handler) handleCreateCompany(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}

	var body struct {
		Name        string `json:"name"`
		ATSProvider string `json:"atsProvider"`
		BoardToken  string `json:"boardToken"`
		CareersURL  string `json:"careersUrl"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.Name = strings.TrimSpace(body.Name)
	body.ATSProvider = strings.TrimSpace(body.ATSProvider)
	body.BoardToken = strings.TrimSpace(body.BoardToken)
	body.CareersURL = strings.TrimSpace(body.CareersURL)

	// Paste either a direct ATS board URL or any company website / careers URL
	// to discover the highest-priority legal ATS, RSS, sitemap, or JSON-LD feed.
	resolvedCareersURL := body.CareersURL
	if body.CareersURL != "" && (body.ATSProvider == "" || body.BoardToken == "") {
		if ref, ok := ingest.ParseATSBoardURL(body.CareersURL); ok {
			if body.ATSProvider == "" {
				body.ATSProvider = ref.Provider
			}
			if body.BoardToken == "" {
				body.BoardToken = ref.Token
			}
			if body.Name == "" {
				body.Name = ref.NameHint
			}
		} else {
			dctx, cancel := context.WithTimeout(ctx, 12*time.Second)
			discovered, derr := ingest.DiscoverCompanyCareerSource(dctx, body.CareersURL)
			cancel()
			if derr != nil {
				httputil.WriteErr(w, http.StatusBadRequest, "could not discover public careers feed at careersUrl: "+derr.Error())
				return
			}
			if body.ATSProvider == "" {
				body.ATSProvider = discovered.Provider
			}
			if body.BoardToken == "" {
				body.BoardToken = discovered.BoardToken
			}
			if body.Name == "" {
				body.Name = discovered.CompanyName
			}
			if discovered.CareersURL != "" {
				resolvedCareersURL = discovered.CareersURL
			}
		}
	}

	if body.Name == "" || body.BoardToken == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "name and boardToken required (or a recognizable careersUrl)")
		return
	}
	if !ingest.IsATSProvider(body.ATSProvider) {
		httputil.WriteErr(w, http.StatusBadRequest, "unsupported atsProvider")
		return
	}
	if !ingest.ValidBoardToken(body.ATSProvider, body.BoardToken) {
		httputil.WriteErr(w, http.StatusBadRequest, "boardToken must be a valid public board identifier")
		return
	}
	if slugifyCompanyName(body.Name) == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "name must contain letters or digits")
		return
	}

	company, err := h.upsertCompanySafeSlug(ctx, body.Name, resolvedCareersURL, body.ATSProvider, body.BoardToken)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"company": toCompanyResponse(company)})
}

func (h *Handler) handleUpdateCompany(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}

	var body struct {
		Name        *string `json:"name"`
		ATSProvider *string `json:"atsProvider"`
		BoardToken  *string `json:"boardToken"`
		PollEnabled *bool   `json:"pollEnabled"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	upd, msg := companyUpdateFromBody(body.Name, body.ATSProvider, body.BoardToken, body.PollEnabled)
	if msg != "" {
		httputil.WriteErr(w, http.StatusBadRequest, msg)
		return
	}
	// A change to only the provider or only the token is checked against the
	// board's stored other half, so no path saves a token the provider's
	// fetcher would refuse.
	if (upd.ATSProvider == nil) != (upd.BoardToken == nil) {
		current, err := h.repo.GetCompany(ctx, id)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		if current == nil {
			httputil.WriteErr(w, http.StatusNotFound, "not found")
			return
		}
		provider, token := current.ATSProvider, current.BoardToken
		if upd.ATSProvider != nil {
			provider = *upd.ATSProvider
		}
		if upd.BoardToken != nil {
			token = *upd.BoardToken
		}
		if !ingest.ValidBoardToken(provider, token) {
			httputil.WriteErr(w, http.StatusBadRequest, "boardToken must be a valid public board identifier")
			return
		}
	}

	updated, err := h.repo.UpdateCompany(ctx, id, upd)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !updated {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	company, err := h.repo.GetCompany(ctx, id)
	if err != nil || company == nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"company": toCompanyResponse(*company)})
}

// companyUpdateFromBody trims and validates an operator edit. At least one
// field must be present; a present name or token must not be blank.
func companyUpdateFromBody(name, provider, token *string, pollEnabled *bool) (CompanyUpdate, string) {
	if name == nil && provider == nil && token == nil && pollEnabled == nil {
		return CompanyUpdate{}, "nothing to update"
	}
	upd := CompanyUpdate{PollEnabled: pollEnabled}
	if name != nil {
		v := strings.TrimSpace(*name)
		if v == "" {
			return CompanyUpdate{}, "name must not be empty"
		}
		upd.Name = &v
	}
	if provider != nil {
		v := strings.TrimSpace(*provider)
		if !ingest.IsATSProvider(v) {
			return CompanyUpdate{}, "unsupported atsProvider"
		}
		upd.ATSProvider = &v
	}
	if token != nil {
		v := strings.TrimSpace(*token)
		if v == "" {
			return CompanyUpdate{}, "boardToken must not be empty"
		}
		if upd.ATSProvider != nil && !ingest.ValidBoardToken(*upd.ATSProvider, v) {
			return CompanyUpdate{}, "boardToken must be a valid public board identifier"
		}
		upd.BoardToken = &v
	}
	return upd, ""
}

func (h *Handler) handleDeleteCompany(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	deleted, err := h.repo.DeleteCompany(r.Context(), id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
