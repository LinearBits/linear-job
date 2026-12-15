package jobs

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// CompanyWatchDTO represents one watched company with active role count.
type CompanyWatchDTO struct {
	ID             string     `json:"id"`
	CompanyID      string     `json:"companyId"`
	CompanyName    string     `json:"companyName,omitempty"`
	CompanySlug    string     `json:"companySlug,omitempty"`
	CompanyLogoURL string     `json:"companyLogoUrl,omitempty"`
	RoleCategories []string   `json:"roleCategories"`
	RemoteOnly     bool       `json:"remoteOnly"`
	Keyword        string     `json:"keyword"`
	Active         bool       `json:"active"`
	ActiveJobs     int        `json:"activeJobs"`
	LastNotifiedAt *time.Time `json:"lastNotifiedAt,omitempty"`
	CreatedAt      time.Time  `json:"createdAt"`
	// EmployerID names the directory card the watched board belongs to;
	// watches sharing it are one watched company. Empty on a fresh upsert.
	EmployerID string `json:"employerId,omitempty"`
}

// WeeklyFunnelPoint tracks one week of application activity.
type WeeklyFunnelPoint struct {
	WeekStart    string `json:"weekStart"`
	Applied      int    `json:"applied"`
	Interviewing int    `json:"interviewing"`
	Offers       int    `json:"offers"`
	Rejected     int    `json:"rejected"`
}

// SearchFunnelDTO summarizes pipeline conversion metrics over a date window.
type SearchFunnelDTO struct {
	WindowDays     int                 `json:"windowDays"`
	TotalTracked   int                 `json:"totalTracked"`
	SavedCount     int                 `json:"savedCount"`
	AppliedCount   int                 `json:"appliedCount"`
	InterviewCount int                 `json:"interviewCount"`
	OfferCount     int                 `json:"offerCount"`
	RejectedCount  int                 `json:"rejectedCount"`
	WithdrawnCount int                 `json:"withdrawnCount"`
	ActiveOffers   int                 `json:"activeOffers"`
	InterviewRate  float64             `json:"interviewRate"`
	OfferRate      float64             `json:"offerRate"`
	WeeklyActivity []WeeklyFunnelPoint `json:"weeklyActivity"`
}

// SourceHealthDTO reports 24-hour ingestion metrics per source.
type SourceHealthDTO struct {
	Source        string     `json:"source"`
	Runs24h       int        `json:"runs24h"`
	ErrorRuns24h  int        `json:"errorRuns24h"`
	Fetched24h    int        `json:"fetched24h"`
	Kept24h       int        `json:"kept24h"`
	Merged24h     int        `json:"merged24h"`
	YieldPct      float64    `json:"yieldPct"`
	AvgDurationMs int        `json:"avgDurationMs"`
	LastPolledAt  *time.Time `json:"lastPolledAt,omitempty"`
}

// CompanySuggestionDTO represents a user-submitted careers board suggestion.
type CompanySuggestionDTO struct {
	ID                string     `json:"id"`
	CompanyName       string     `json:"companyName"`
	CareersURL        string     `json:"careersUrl"`
	DetectedProvider  string     `json:"detectedProvider"`
	DetectedToken     string     `json:"detectedToken"`
	Status            string     `json:"status"`
	Notes             string     `json:"notes"`
	PromotedCompanyID string     `json:"promotedCompanyId,omitempty"`
	DiscoverySummary  string     `json:"discoverySummary,omitempty"`
	LiveJobCount      *int       `json:"liveJobCount,omitempty"`
	CreatedAt         time.Time  `json:"createdAt"`
	ReviewedAt        *time.Time `json:"reviewedAt,omitempty"`
}

// RisingSkillDTO shows growth in mentions between recent vs prior periods.
type RisingSkillDTO struct {
	Skill       string  `json:"skill"`
	RecentCount int     `json:"recentCount"`
	PriorCount  int     `json:"priorCount"`
	GrowthPct   float64 `json:"growthPct"`
}

// HiringHubDTO shows top hiring countries/regions globally.
type HiringHubDTO struct {
	Country     string  `json:"country"`
	ActiveJobs  int     `json:"activeJobs"`
	RemoteJobs  int     `json:"remoteJobs"`
	RemoteShare float64 `json:"remoteShare"`
}

// GlobalTrendsDTO summarizes market momentum across countries and skills.
type GlobalTrendsDTO struct {
	WindowDays          int              `json:"windowDays"`
	Country             string           `json:"country,omitempty"`
	TotalRecentJobs     int              `json:"totalRecentJobs"`
	TotalPriorJobs      int              `json:"totalPriorJobs"`
	VelocityDeltaPct    float64          `json:"velocityDeltaPct"`
	RemoteSharePct      float64          `json:"remoteSharePct"`
	SalaryDisclosurePct float64          `json:"salaryDisclosurePct"`
	RisingSkills        []RisingSkillDTO `json:"risingSkills"`
	TopHubs             []HiringHubDTO   `json:"topHubs"`
}

type featureIntelOpsStore interface {
	ListCompanyWatches(ctx context.Context, profileID string) ([]CompanyWatchDTO, error)
	UpsertCompanyWatch(ctx context.Context, profileID, companyID string, roleCategories []string, remoteOnly bool, keyword string) (CompanyWatchDTO, error)
	DeleteCompanyWatch(ctx context.Context, profileID, companyID string) (bool, error)
	QuerySearchFunnel(ctx context.Context, profileID string, days int) (SearchFunnelDTO, error)
	ListSourceHealthSummary(ctx context.Context) ([]SourceHealthDTO, error)
	CreateCompanySuggestion(ctx context.Context, profileID string, suggestion CompanySuggestionDTO) (CompanySuggestionDTO, error)
	ListCompanySuggestions(ctx context.Context, profileID string) ([]CompanySuggestionDTO, error)
	QueryGlobalTrends(ctx context.Context, days int, country string) (GlobalTrendsDTO, error)
}

func (h *Handler) intelOpsStore() (featureIntelOpsStore, bool) {
	if s, ok := h.repo.(featureIntelOpsStore); ok {
		return s, true
	}
	return nil, false
}

// --- #16 Company Watchlist ---

func (h *Handler) handleListCompanyWatches(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.intelOpsStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	watches, err := store.ListCompanyWatches(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"watches": watches})
}

func (h *Handler) handleUpsertCompanyWatch(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.intelOpsStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body struct {
		CompanyID      string   `json:"companyId"`
		RoleCategories []string `json:"roleCategories"`
		RemoteOnly     bool     `json:"remoteOnly"`
		Keyword        string   `json:"keyword"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	cid := strings.TrimSpace(body.CompanyID)
	if _, err := database.ParseUUID(cid); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid companyId")
		return
	}
	kw := strings.TrimSpace(body.Keyword)
	if utf8.RuneCountInString(kw) > 80 {
		httputil.WriteErr(w, http.StatusBadRequest, "keyword too long")
		return
	}
	cats := make([]string, 0, len(body.RoleCategories))
	for _, c := range body.RoleCategories {
		if trimmed := strings.TrimSpace(c); trimmed != "" {
			cats = append(cats, trimmed)
		}
	}
	watch, err := store.UpsertCompanyWatch(r.Context(), p.ID, cid, cats, body.RemoteOnly, kw)
	if errors.Is(err, errUnknownCompany) || database.IsForeignKeyViolation(err) {
		httputil.WriteErr(w, http.StatusNotFound, "company not found")
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"watch": watch})
}

func (h *Handler) handleDeleteCompanyWatch(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.intelOpsStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	cid := strings.TrimSpace(r.PathValue("companyId"))
	if _, err := database.ParseUUID(cid); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	deleted, err := store.DeleteCompanyWatch(r.Context(), p.ID, cid)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErr(w, http.StatusNotFound, "watch not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// --- #17 Weekly Search Analytics & Conversion Funnel ---

func (h *Handler) handleAnalyticsFunnel(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.intelOpsStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	days := parseBoundedInt(r.URL.Query().Get("days"), 60, 7, 365)
	funnel, err := store.QuerySearchFunnel(r.Context(), p.ID, days)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"funnel": finalizeFunnelRates(funnel)})
}

func finalizeFunnelRates(f SearchFunnelDTO) SearchFunnelDTO {
	progressed := f.AppliedCount + f.InterviewCount + f.OfferCount + f.RejectedCount
	if progressed > 0 {
		reachedInterview := f.InterviewCount + f.OfferCount
		f.InterviewRate = math.Round((float64(reachedInterview)/float64(progressed))*1000) / 10
		f.OfferRate = math.Round((float64(f.OfferCount)/float64(progressed))*1000) / 10
	}
	if f.WeeklyActivity == nil {
		f.WeeklyActivity = []WeeklyFunnelPoint{}
	}
	return f
}

// --- #18 Live Ingest Health Observatory & Probe ---

func (h *Handler) handleAdminIngestHealth(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	store, ok := h.intelOpsStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	items, err := store.ListSourceHealthSummary(r.Context())
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"health": items})
}

func (h *Handler) handleAdminTestSource(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	source := strings.TrimSpace(strings.ToLower(r.PathValue("source")))
	if source == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "source required")
		return
	}
	if !ingest.AggregatorSourceAllowed(source) {
		httputil.WriteErr(w, http.StatusBadRequest, "only job feeds can be tested here. Check individual ATS boards on the Boards tab")
		return
	}
	if missing := ingest.MissingSourceCredentials(source); len(missing) > 0 {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"source":             source,
			"ok":                 false,
			"missingCredentials": missing,
			"error":              "missing credentials: " + strings.Join(missing, ", "),
		})
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	if err := ingest.SourcePollRefusal(r.Context(), repo.db, source); err != nil {
		httputil.WriteErr(w, http.StatusConflict, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	started := time.Now()
	jobs, err := ingest.ProbeAggregatorSource(ctx, repo.db, source, 25)
	durationMs := int(time.Since(started).Milliseconds())
	if err != nil && len(jobs) == 0 {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"source":     source,
			"ok":         false,
			"durationMs": durationMs,
			"error":      err.Error(),
		})
		return
	}
	samples := make([]string, 0, min(len(jobs), 5))
	for i := 0; i < len(jobs) && i < 5; i++ {
		samples = append(samples, jobs[i].CompanyName+" — "+jobs[i].Job.Title)
	}
	result := map[string]any{
		"source":     source,
		"ok":         true,
		"durationMs": durationMs,
		"count":      len(jobs),
		"samples":    samples,
	}
	if err != nil {
		// Roles read before a later page failed: a partial run, as a poll records it.
		result["error"] = err.Error()
	}
	httputil.WriteJSON(w, http.StatusOK, result)
}

// --- #19 Community ATS / Careers Suggestions & Live Verifier ---

func (h *Handler) handleListCompanySuggestions(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.intelOpsStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	items, err := store.ListCompanySuggestions(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"suggestions": items})
}

func (h *Handler) handleCreateCompanySuggestion(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.intelOpsStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body struct {
		CompanyName string `json:"companyName"`
		CareersURL  string `json:"careersUrl"`
		Notes       string `json:"notes"`
		VerifyLive  bool   `json:"verifyLive"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	company := strings.TrimSpace(body.CompanyName)
	careersURL := strings.TrimSpace(body.CareersURL)
	if company == "" || utf8.RuneCountInString(company) > 120 {
		httputil.WriteErr(w, http.StatusBadRequest, "companyName must be 1-120 characters")
		return
	}
	if err := validatePublicHTTPURL(careersURL, false); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "careersUrl invalid: "+err.Error())
		return
	}
	notes := strings.TrimSpace(body.Notes)
	if utf8.RuneCountInString(notes) > 1000 {
		httputil.WriteErr(w, http.StatusBadRequest, "notes too long")
		return
	}
	provider := ""
	token := ""
	canPromote := false
	resolvedCareersURL := careersURL
	discoverySummary := ""
	var liveCount *int
	if body.VerifyLive {
		vctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
		discovered, derr := ingest.DiscoverCompanyCareerSource(vctx, careersURL)
		cancel()
		if derr == nil && discovered.Provider != "" && discovered.BoardToken != "" {
			provider = discovered.Provider
			token = discovered.BoardToken
			if discovered.CareersURL != "" {
				resolvedCareersURL = discovered.CareersURL
			}
			discoverySummary = discovered.Summary
			n := discovered.LiveJobCount
			liveCount = &n
			canPromote = canAutoPromoteCompanySuggestion(provider, token, n)
		} else {
			if derr != nil {
				discoverySummary = derr.Error()
			}
			if ref, detected := ingest.ParseATSBoardURL(careersURL); detected {
				provider = ref.Provider
				token = ref.Token
			}
		}
	} else if ref, detected := ingest.ParseATSBoardURL(careersURL); detected {
		provider = ref.Provider
		token = ref.Token
	}

	item, err := store.CreateCompanySuggestion(r.Context(), p.ID, CompanySuggestionDTO{
		CompanyName: company, CareersURL: resolvedCareersURL, DetectedProvider: provider,
		DetectedToken: token, Status: "pending", Notes: notes, LiveJobCount: liveCount, DiscoverySummary: discoverySummary,
	})
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
		return
	}
	pollRequested := false
	if canPromote && item.Status == "pending" {
		if promoted, requested, perr := h.promoteVerifiedSuggestion(r.Context(), item.ID, company, resolvedCareersURL, provider, token, liveCount, discoverySummary); perr == nil {
			item.Status = "approved"
			item.PromotedCompanyID = promoted.ID
			item.LiveJobCount = liveCount
			item.DiscoverySummary = discoverySummary
			pollRequested = requested
		}
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"suggestion": item, "pollRequested": pollRequested})
}

// autoPromotableATSProviders restricts user-submitted suggestion auto-promotion
// to first-party hosted ATS providers with fixed vendor domains. Providers that
// accept arbitrary hosts or freeform URL tokens (career_jsonld, phenom,
// successfactors, bullhorn, taleo, icims) remain pending admin moderation so an
// unprivileged user cannot register an arbitrary domain for continuous polling.
var autoPromotableATSProviders = map[string]bool{
	"greenhouse":      true,
	"lever":           true,
	"ashby":           true,
	"workable":        true,
	"recruitee":       true,
	"smartrecruiters": true,
	"workday":         true,
	"rippling":        true,
	"gem":             true,
	"breezy":          true,
	"personio":        true,
	"bamboohr":        true,
	"eightfold":       true,
	"oraclehcm":       true,
	"amazon":          true,
	"atlassian":       true,
	"pinpoint":        true,
	"teamtailor":      true,
	"dover":           true,
	"jazzhr":          true,
	"jobvite":         true,
	"comeet":          true,
	"oorwin":          true,
}

func canAutoPromoteCompanySuggestion(provider, token string, liveJobCount int) bool {
	if liveJobCount <= 0 {
		return false
	}
	provider = strings.ToLower(strings.TrimSpace(provider))
	token = strings.TrimSpace(token)
	if !autoPromotableATSProviders[provider] {
		return false
	}
	if strings.Contains(token, "://") {
		return false
	}
	return ingest.IsATSProvider(provider) && ingest.ValidBoardToken(provider, token)
}

// --- #20 Global Hiring Trends & Fastest-Rising Skills/Hubs ---

func (h *Handler) handleGlobalMarketTrends(w http.ResponseWriter, r *http.Request) {
	store, ok := h.intelOpsStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	days := parseBoundedInt(r.URL.Query().Get("days"), 14, 3, 90)
	country := normalizeGlobalCountry(r.URL.Query().Get("country"))
	// Public and three full aggregations over the active catalog: cache them.
	var trends GlobalTrendsDTO
	var err error
	if h.trendsCache != nil {
		trends, err = h.trendsCache.load(fmt.Sprintf("%d|%s", days, country), func() (GlobalTrendsDTO, error) {
			ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), salaryInsightsComputeTimeout)
			defer cancel()
			return store.QueryGlobalTrends(ctx, days, country)
		})
	} else {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), salaryInsightsComputeTimeout)
		defer cancel()
		trends, err = store.QueryGlobalTrends(ctx, days, country)
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"trends": trends})
}
