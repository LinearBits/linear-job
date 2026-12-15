package jobs

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

const (
	defaultDirectoryLimit = 48
	maxDirectoryLimit     = 100
	maxDirectoryQueryLen  = 120
	maxDirectoryKeys      = 50
	maxDirectoryKeyLen    = 120
	directoryTopRoles     = 3

	pulseCacheTTL      = 10 * time.Minute
	pulseTopHiring     = 10
	pulseTrendingLimit = 15
	pulseMinSkillCount = 3
	pulseMinCompSample = 5
	pulseCompCurrency  = "USD"
	maxMarketCountry   = 80
	marketCacheControl = "public, max-age=300, stale-while-revalidate=1800"
)

// DirectoryCompany is one employer row of GET /api/jobs/companies/directory.
// Counts cover visible, active tech roles only.
type DirectoryCompany struct {
	ID          string   `json:"id"`
	Slug        string   `json:"slug"`
	Name        string   `json:"name"`
	LogoURL     string   `json:"logoUrl"`
	OpenRoles   int      `json:"openRoles"`
	NewRoles7d  int      `json:"newRoles7d"`
	TopRoles    []string `json:"topRoles"`
	RemoteShare float64  `json:"remoteShare"`
	// HasProfile is true when the canonical company has profile facts to show
	// (description, industry, HQ, size or founding year).
	HasProfile bool `json:"hasProfile"`
	// BoardIDs is every board the employer's card stands for (the card's own
	// first), so state kept per board — a company watch made from a role on a
	// feed board — can be matched to the card.
	BoardIDs []string `json:"boardIds"`
}

// CompanyDirectory is the companies-directory page.
type CompanyDirectory struct {
	Companies []DirectoryCompany `json:"companies"`
	Total     int                `json:"total"`
}

// CompanyDirectoryFilter narrows the directory. Roles filters which open roles
// count, so a company with none in those categories drops out.
type CompanyDirectoryFilter struct {
	Q string
	// Country limits counts to roles in one market, matching job search's
	// country filter ('' = every market).
	Country string
	Roles   []string
	// Keys, when set, keeps only the employers one of whose boards has that
	// slug or id: a client's starred or watched companies in one request
	// instead of one directory search per company.
	Keys   []string
	Sort   string // "open" (default) | "new" | "name"
	Limit  int
	Offset int
}

// RoleTally is a total with its per-role-category split.
type RoleTally struct {
	Total  int            `json:"total"`
	ByRole map[string]int `json:"byRole"`
}

// PulseCompany is one top-hiring employer in the window.
type PulseCompany struct {
	CompanyID string `json:"companyId"`
	Slug      string `json:"slug"`
	Name      string `json:"name"`
	LogoURL   string `json:"logoUrl"`
	NewRoles  int    `json:"newRoles"`
	OpenRoles int    `json:"openRoles"`
}

// PulseSkill is a skill's count on roles new in the window and its change
// against the window before.
type PulseSkill struct {
	Skill string `json:"skill"`
	Count int    `json:"count"`
	Delta int    `json:"delta"`
}

// PulseComp is the disclosed-salary midpoint spread for one role category.
type PulseComp struct {
	P25      int    `json:"p25"`
	P50      int    `json:"p50"`
	P75      int    `json:"p75"`
	Currency string `json:"currency"`
	Sample   int    `json:"sample"`
}

// MarketPulse is GET /api/jobs/market/pulse: the tech-hiring pulse computed
// from our own catalog.
type MarketPulse struct {
	Window         string               `json:"window"`
	GeneratedAt    time.Time            `json:"generatedAt"`
	NewRoles       RoleTally            `json:"newRoles"`
	OpenRoles      RoleTally            `json:"openRoles"`
	TopHiring      []PulseCompany       `json:"topHiring"`
	TrendingSkills []PulseSkill         `json:"trendingSkills"`
	RemoteShare    float64              `json:"remoteShare"`
	CompByRole     map[string]PulseComp `json:"compByRole"`
	// Country echoes the market the pulse covers ('' = every market);
	// AllMarketsOpen is the open-role count with no country filter, so the page
	// can say how the market it shows relates to the whole catalog.
	Country        string `json:"country"`
	AllMarketsOpen int    `json:"allMarketsOpen"`
	// CompSample is every complete disclosed range behind CompByRole,
	// including roles with too few ranges to get a band of their own.
	CompSample int `json:"compSample"`
}

type marketStore interface {
	CompanyDirectory(context.Context, CompanyDirectoryFilter) (CompanyDirectory, error)
	MarketPulse(ctx context.Context, windowDays int, country string) (MarketPulse, error)
}

func (h *Handler) handleCompaniesDirectory(w http.ResponseWriter, r *http.Request) {
	store, ok := h.repo.(marketStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "companies directory unavailable")
		return
	}
	q := r.URL.Query()
	filter := CompanyDirectoryFilter{Q: strings.TrimSpace(q.Get("q")), Limit: defaultDirectoryLimit}
	if len([]rune(filter.Q)) > maxDirectoryQueryLen {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid q")
		return
	}
	country, okCountry := parseMarketCountry(q.Get("country"))
	if !okCountry {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid country")
		return
	}
	filter.Country = country
	roleFilter, badRole, okRoles := parseRoleCategories(q.Get("role"))
	if !okRoles {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid role: "+badRole)
		return
	}
	filter.Roles = roleFilter
	keys, okKeys := parseDirectoryKeys(q.Get("keys"))
	if !okKeys {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid keys")
		return
	}
	filter.Keys = keys
	switch sort := strings.TrimSpace(q.Get("sort")); sort {
	case "", "open":
		filter.Sort = "open"
	case "new", "name":
		filter.Sort = sort
	default:
		httputil.WriteErr(w, http.StatusBadRequest, "invalid sort")
		return
	}
	if raw := q.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid limit")
			return
		}
		filter.Limit = min(n, maxDirectoryLimit)
	}
	if raw := q.Get("offset"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid offset")
			return
		}
		filter.Offset = n
	}
	var (
		page CompanyDirectory
		err  error
	)
	if h.directoryCache != nil {
		page, err = h.directoryCache.load(companyDirectoryCacheKey(filter), func() (CompanyDirectory, error) {
			fillCtx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 10*time.Second)
			defer cancel()
			return store.CompanyDirectory(fillCtx, filter)
		})
	} else {
		page, err = store.CompanyDirectory(r.Context(), filter)
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, page)
}

func companyDirectoryCacheKey(f CompanyDirectoryFilter) string {
	return strings.Join([]string{
		f.Country,
		f.Q,
		f.Sort,
		strconv.Itoa(f.Limit),
		strconv.Itoa(f.Offset),
		strings.Join(f.Roles, ","),
		strings.Join(f.Keys, ","),
	}, "\x00")
}

// parseDirectoryKeys reads the optional comma-separated board slugs or ids
// (deduplicated, at most maxDirectoryKeys). Empty means no key filter.
func parseDirectoryKeys(raw string) ([]string, bool) {
	if strings.TrimSpace(raw) == "" {
		return nil, true
	}
	seen := map[string]bool{}
	keys := []string{}
	for _, part := range strings.Split(raw, ",") {
		key := strings.TrimSpace(part)
		if key == "" || seen[key] {
			continue
		}
		if len([]rune(key)) > maxDirectoryKeyLen {
			return nil, false
		}
		seen[key] = true
		keys = append(keys, key)
	}
	if len(keys) > maxDirectoryKeys {
		return nil, false
	}
	return keys, true
}

// parseMarketCountry reads the optional market (a country name as job search
// sends it). The catalog's pseudo-countries "Remote" and "Other" are not
// markets: they mean "every market".
func parseMarketCountry(raw string) (string, bool) {
	country := strings.TrimSpace(raw)
	if len([]rune(country)) > maxMarketCountry {
		return "", false
	}
	switch strings.ToLower(country) {
	case "remote", "other", "all":
		return "", true
	}
	// "us", "united states" and "United States" are one market; a name no
	// resolver knows (Hong Kong, Türkiye) passes through as typed.
	return normalizeGlobalCountry(country), true
}

// parsePulseWindow reads 7d | 30d (default 7d).
func parsePulseWindow(raw string) (string, int, bool) {
	switch strings.TrimSpace(raw) {
	case "", "7d":
		return "7d", 7, true
	case "30d":
		return "30d", 30, true
	}
	return "", 0, false
}

func (h *Handler) handleMarketPulse(w http.ResponseWriter, r *http.Request) {
	store, ok := h.repo.(marketStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "market pulse unavailable")
		return
	}
	window, days, ok := parsePulseWindow(r.URL.Query().Get("window"))
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid window")
		return
	}
	country, ok := parseMarketCountry(r.URL.Query().Get("country"))
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid country")
		return
	}
	// Key on the exact value the query filters on: stored countries are
	// case-sensitive, so "united states" must not share (and empty) the cache
	// entry of "United States".
	pulse, err := h.pulseCache.load(window+"|"+country, func() (MarketPulse, error) {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), salaryInsightsComputeTimeout)
		defer cancel()
		return store.MarketPulse(ctx, days, country)
	})
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			httputil.LogAndWriteErr(w, err, http.StatusGatewayTimeout, "query timed out")
			return
		}
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	pulse.Window = window
	pulse.Country = country
	w.Header().Set("Cache-Control", marketCacheControl)
	httputil.WriteJSON(w, http.StatusOK, pulse)
}

// maxPulseCacheEntries bounds the pulse cache: the country is
// caller-supplied on a public endpoint, so arbitrary values must not grow it.
const maxPulseCacheEntries = 64

// visibleTechJobs is every catalog row Jobs may serve to anyone: active, not
// hidden, canonical and public (a member's private extension clip is theirs
// alone, so it never counts toward a company or the market).
const visibleTechJobs = `
  from linear_job.jobtrace_jobs j
  where j.status = 'active' and not j.hidden and j.is_canonical and j.owner_profile_id is null`

// CountVisibleJobsSQL counts the jobs anyone may see: every "active jobs"
// figure (admin KPIs, the platform dashboard) uses it, so none counts
// duplicates or members' private captures.
const CountVisibleJobsSQL = `select count(*)` + visibleTechJobs

// inMarket narrows visibleTechJobs to one country (” = every market); the
// $COUNTRY placeholder is numbered per query by withCountryParam.
const inMarket = `
    and ($COUNTRY::text = '' or j.country = $COUNTRY::text)`
