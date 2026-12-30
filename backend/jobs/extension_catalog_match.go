package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/pgtext"

	"github.com/LinearBits/linear-job/internal/jobparse"
)

const (
	maxCatalogMatchBodyBytes   = 16 << 10
	catalogMatchTimeout        = 3 * time.Second
	catalogMatchMaxPreview     = 280
	catalogMatchMaxCandidates  = 3
	catalogMatchMaxCompanyRole = 4
)

var catalogMatchBoardProviders = map[string]bool{
	"linkedin":     true,
	"indeed":       true,
	"glassdoor":    true,
	"ziprecruiter": true,
	"dice":         true,
	"wellfound":    true,
	"handshake":    true,
	"generic":      true,
}

type catalogMatchQuery struct {
	URL           string
	CanonicalURL  string
	ApplyURL      string
	CanonApplyURL string
	ATS           string
	Tenant        string
	ExternalJobID string
	Title         string
	Company       string
	Location      string
}

type catalogMatchJob struct {
	ID                 string     `json:"id"`
	Title              string     `json:"title"`
	Company            string     `json:"company"`
	CompanyID          string     `json:"companyId"`
	Location           string     `json:"location"`
	Remote             bool       `json:"remote"`
	WorkMode           string     `json:"workMode"`
	EmploymentType     string     `json:"employmentType"`
	Seniority          string     `json:"seniority"`
	SalaryMin          *int       `json:"salaryMin"`
	SalaryMax          *int       `json:"salaryMax"`
	SalaryCurrency     *string    `json:"salaryCurrency"`
	SalaryPeriod       *string    `json:"salaryPeriod"`
	PostedAt           *time.Time `json:"postedAt"`
	LastSeenAt         time.Time  `json:"lastSeenAt"`
	ApplyURL           string     `json:"applyUrl"`
	Source             string     `json:"source"`
	Origin             string     `json:"origin"`
	Skills             []string   `json:"skills"`
	Status             string     `json:"status"`
	DescriptionPreview string     `json:"descriptionPreview"`
}

type catalogMatchCompany struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Slug      string `json:"slug"`
	LogoURL   string `json:"logoUrl"`
	OpenRoles int    `json:"openRoles"`
}

type catalogMatchCompanyRole struct {
	ID       string     `json:"id"`
	Title    string     `json:"title"`
	Location string     `json:"location"`
	PostedAt *time.Time `json:"postedAt"`
}

type catalogMatchResponse struct {
	Matched      bool                      `json:"matched"`
	Confidence   string                    `json:"confidence"`
	MatchedBy    string                    `json:"matchedBy,omitempty"`
	Job          *catalogMatchJob          `json:"job"`
	Candidates   []catalogMatchJob         `json:"candidates"`
	Company      *catalogMatchCompany      `json:"company"`
	CompanyRoles []catalogMatchCompanyRole `json:"companyRoles"`
	Unavailable  bool                      `json:"unavailable,omitempty"`
}

type extensionCatalogMatcher interface {
	MatchCatalogPosting(ctx context.Context, profileID string, query catalogMatchQuery) (catalogMatchResponse, error)
}

func catalogMatchMiss(unavailable bool) catalogMatchResponse {
	return catalogMatchResponse{
		Matched:      false,
		Confidence:   "none",
		Job:          nil,
		Candidates:   []catalogMatchJob{},
		Company:      nil,
		CompanyRoles: []catalogMatchCompanyRole{},
		Unavailable:  unavailable,
	}
}

func normalizeCatalogMatchATS(raw string) string {
	ats := normalizeExtensionATS(raw)
	if catalogMatchBoardProviders[ats] || !jobparse.IsATSProvider(ats) {
		return ""
	}
	return ats
}

func normalizeCatalogTitle(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return ""
	}
	s = nonAlnumRunRe.ReplaceAllString(s, " ")
	return strings.TrimSpace(s)
}

// catalogTitleMatchRank returns 1 for an exact normalized title match, 2 for a
// word-boundary containment match where both normalized titles are at least 6
// characters long, or 0 for no match.
func catalogTitleMatchRank(queryTitle, candidateTitle string) int {
	q := normalizeCatalogTitle(queryTitle)
	c := normalizeCatalogTitle(candidateTitle)
	if q == "" || c == "" {
		return 0
	}
	if q == c {
		return 1
	}
	if utf8.RuneCountInString(q) < 6 || utf8.RuneCountInString(c) < 6 {
		return 0
	}
	pq := " " + q + " "
	pc := " " + c + " "
	if strings.Contains(pc, pq) || strings.Contains(pq, pc) {
		return 2
	}
	return 0
}

func catalogDescriptionPreview(raw string) string {
	text := strings.TrimSpace(jobparse.NormalizeDescription(raw))
	if text == "" {
		return ""
	}
	runes := []rune(text)
	if len(runes) <= catalogMatchMaxPreview {
		return text
	}
	limit := catalogMatchMaxPreview - 1
	cut := limit
	for cut > limit/2 && runes[cut] != ' ' && runes[cut] != '\n' && runes[cut] != '\t' {
		cut--
	}
	if cut <= limit/2 {
		cut = limit
	}
	return strings.TrimRight(string(runes[:cut]), " \t\n,.;:") + "…"
}

func validCatalogSalaryPeriod(unit string) bool {
	switch unit {
	case "hour", "day", "week", "fortnight", "month", "year":
		return true
	default:
		return false
	}
}

func catalogMatchSalary(compMin, compMax *int32, compCurrency, compUnit string, salMin, salMax *int32, salCurrency string) (outMin, outMax *int, outCurr, outPeriod *string) {
	pos := func(v *int32) *int {
		if v == nil || *v <= 0 {
			return nil
		}
		n := int(*v)
		return &n
	}
	nonEmpty := func(s string) *string {
		t := strings.TrimSpace(s)
		if t == "" {
			return nil
		}
		return &t
	}
	unit := strings.ToLower(strings.TrimSpace(compUnit))
	cMin, cMax := pos(compMin), pos(compMax)
	if validCatalogSalaryPeriod(unit) && (cMin != nil || cMax != nil) {
		p := unit
		return cMin, cMax, nonEmpty(firstNonBlank(compCurrency, salCurrency)), &p
	}
	sMin, sMax := pos(salMin), pos(salMax)
	if sMin != nil || sMax != nil {
		p := "year"
		return sMin, sMax, nonEmpty(firstNonBlank(salCurrency, compCurrency)), &p
	}
	return nil, nil, nil, nil
}

// handleExtensionCatalogMatch serves POST /api/extension/v1/catalog/match.
// It checks ATS-ingested public catalog postings plus the caller's own saved
// clips (never another member's clips) with a strict 3-second budget.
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
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxCatalogMatchBodyBytes))
	if err := dec.Decode(&body); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "", "request body too large")
			return
		}
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	for _, field := range []*string{&body.URL, &body.ApplyURL, &body.ATS, &body.ExternalJobID, &body.Title, &body.Company, &body.Location} {
		*field = pgtext.Text(*field)
	}

	rawURL := strings.TrimSpace(body.URL)
	title := clampLen(strings.TrimSpace(body.Title), maxTitleLen)
	company := clampLen(strings.TrimSpace(body.Company), maxTitleLen)
	location := clampLen(strings.TrimSpace(body.Location), maxShortFieldLen)
	if rawURL == "" && (title == "" || company == "") {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "url, or both title and company, required")
		return
	}

	query := catalogMatchQuery{
		Title:    title,
		Company:  company,
		Location: location,
	}
	if rawURL != "" {
		if len(rawURL) > maxExtensionURLLength {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid url")
			return
		}
		normalized, err := canonicalizeExtensionURL(rawURL)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid url")
			return
		}
		query.URL = normalized
		query.CanonicalURL = jobparse.CanonicalizeApplyURL(normalized)
	}
	if applyRaw := strings.TrimSpace(body.ApplyURL); applyRaw != "" && len(applyRaw) <= maxExtensionURLLength {
		if normalized := extensionApplyURL(applyRaw); normalized != "" {
			query.ApplyURL = normalized
			query.CanonApplyURL = jobparse.CanonicalizeApplyURL(normalized)
		}
	}
	if ats := normalizeCatalogMatchATS(body.ATS); ats != "" {
		if extID := extensionExternalJobID(ats, clampLen(strings.TrimSpace(body.ExternalJobID), maxShortFieldLen)); extID != "" {
			query.ATS = ats
			query.ExternalJobID = extID
			query.Tenant = extensionIdentityTenant(query.URL, query.ApplyURL, ats)
		}
	}

	matcher := h.storesView().extensionCatalogMatcher
	ok = matcher != nil
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, catalogMatchMiss(true))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), catalogMatchTimeout)
	defer cancel()

	resp, err := matcher.MatchCatalogPosting(ctx, profileID, query)
	if err != nil {
		slog.WarnContext(r.Context(), "jobs: extension catalog match failed", "profile", profileID, "error", err)
		httputil.WriteJSON(w, http.StatusOK, catalogMatchMiss(true))
		return
	}
	if resp.Candidates == nil {
		resp.Candidates = []catalogMatchJob{}
	}
	if resp.CompanyRoles == nil {
		resp.CompanyRoles = []catalogMatchCompanyRole{}
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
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
