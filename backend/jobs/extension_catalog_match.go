package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/pgtext"
)

const (
	catalogMatchTimeout     = 3 * time.Second
	maxCatalogPostFieldLen  = 300
	catalogMatchBodyMaxSize = 16 << 10
)

// catalogMatchStore answers whether a posting is already in the catalog.
type catalogMatchStore interface {
	MatchCatalogJob(ctx context.Context, profileID string, in CatalogMatchInput) (CatalogMatch, error)
}

// handleExtensionCatalogMatch is POST /api/extension/v1/catalog/match: before
// the user saves a posting, the Companion asks whether the catalog already
// lists it, so the save links the rich catalog row instead of a bare clip.
func (h *Handler) handleExtensionCatalogMatch(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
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
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, catalogMatchBodyMaxSize)).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	in := CatalogMatchInput{
		Title:    clampLen(strings.TrimSpace(body.Title), maxTitleLen),
		Company:  clampLen(strings.TrimSpace(body.Company), maxTitleLen),
		Location: clampLen(strings.TrimSpace(body.Location), maxShortFieldLen),
	}
	pageURL := strings.TrimSpace(body.URL)
	var pageCanonical string
	if pageURL != "" {
		canonical, err := canonicalizeExtensionURL(pageURL)
		if err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "valid http(s) url required")
			return
		}
		pageCanonical = canonical
		in.PageURLs = catalogApplyURLForms(pageURL, canonical)
	}
	if pageURL == "" && (in.Title == "" || in.Company == "") {
		httputil.WriteErr(w, http.StatusBadRequest, "url or title and company required")
		return
	}
	// The apply link is scraped from the page; one that is not a usable
	// http(s) URL just does not take part in the match.
	applyURL := extensionApplyURL(body.ApplyURL)
	if applyURL != "" {
		in.ApplyURLs = catalogApplyURLForms(strings.TrimSpace(body.ApplyURL), applyURL)
	}
	externalJobID := strings.TrimSpace(body.ExternalJobID)
	if len(externalJobID) > maxShortFieldLen {
		httputil.WriteErr(w, http.StatusBadRequest, "externalJobId is too long")
		return
	}
	if provider := normalizeExtensionATS(body.ATS); catalogATSProvider(provider) && externalJobID != "" {
		in.ATSProvider = provider
		in.ExternalJobID = externalJobID
		in.BoardToken = catalogBoardToken(pageCanonical, applyURL, provider)
	}

	store, ok := h.repo.(catalogMatchStore)
	if !ok || store == nil {
		match := noCatalogMatch()
		match.Unavailable = true
		httputil.WriteJSON(w, http.StatusOK, match)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), catalogMatchTimeout)
	defer cancel()
	match, err := store.MatchCatalogJob(ctx, profileID, in)
	if err != nil {
		// A failed lookup must not become evidence of a missing posting.
		slog.Warn("jobs: extension catalog match failed", "error", err)
		match := noCatalogMatch()
		match.Unavailable = true
		httputil.WriteJSON(w, http.StatusOK, match)
		return
	}
	if match.Confidence == "" {
		match.Confidence = "none"
	}
	if match.Candidates == nil {
		match.Candidates = []CatalogMatchRole{}
	}
	if match.CompanyRoles == nil {
		match.CompanyRoles = []CatalogMatchRole{}
	}
	httputil.WriteJSON(w, http.StatusOK, match)
}

// catalogApplyURLForms returns the catalog's canonical_apply_url forms of a
// URL: ingest's canonicalization of the raw link (what ingest stored) and of
// the extension-sanitized one, de-duplicated.
func catalogApplyURLForms(raw, sanitized string) []string {
	forms := make([]string, 0, 2)
	for _, candidate := range []string{raw, sanitized} {
		form := ingest.CanonicalizeApplyURL(candidate)
		if form == "" {
			continue
		}
		duplicate := false
		for _, existing := range forms {
			duplicate = duplicate || existing == form
		}
		if !duplicate {
			forms = append(forms, form)
		}
	}
	return forms
}

// catalogATSProvider reports whether ingest keys catalog rows by this
// provider's posting id. Job boards and aggregators use their own ids.
func catalogATSProvider(provider string) bool {
	switch provider {
	case "", "generic", "linkedin", "indeed", "glassdoor", "ziprecruiter", "dice", "wellfound", "handshake":
		return false
	default:
		return true
	}
}

// catalogBoardToken is the tenant segment of the page URL ("acme" for
// jobs.lever.co/acme/…), used only to break ties between employers that share
// an ATS posting id.
func catalogBoardToken(pageURL, applyURL, provider string) string {
	tenant := extensionIdentityTenant(pageURL, applyURL, provider)
	if _, token, found := strings.Cut(tenant, "/"); found {
		return token
	}
	return ""
}

// catalogPostFields are the LinkedIn-style post details the Companion may
// attach to a capture; only these keys, only strings.
var catalogPostFields = []string{"kind", "author", "authorHeadline", "authorUrl", "url", "postedAgo"}

// sanitizeCapturePost keeps the known string fields of a "post" object, each
// capped; URL fields must be http(s) and are stripped of tracking and secret
// parameters. Anything else yields nil.
func sanitizeCapturePost(raw json.RawMessage) map[string]string {
	if len(raw) == 0 {
		return nil
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal(raw, &object); err != nil || object == nil {
		return nil
	}
	out := make(map[string]string, len(catalogPostFields))
	for _, key := range catalogPostFields {
		value, present := object[key]
		if !present {
			continue
		}
		var text string
		if err := json.Unmarshal(value, &text); err != nil {
			continue
		}
		text = strings.TrimSpace(pgtext.Text(text))
		if text == "" {
			continue
		}
		if key == "authorUrl" || key == "url" {
			canonical, err := canonicalizeExtensionURL(text)
			if err != nil || len(canonical) > maxCatalogPostFieldLen {
				continue
			}
			text = canonical
		} else {
			text = clampLen(text, maxCatalogPostFieldLen)
		}
		out[key] = text
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
