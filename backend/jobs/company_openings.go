package jobs

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/careersite"
)

// How many roles each employer in the company directory has open, and their
// titles. The server never sweeps the directory. It reads one public board when
// a signed-in member looks at that employer, everyone shares the answer for a
// day, and the descriptions are thrown away. Employers whose platform cannot be
// read are known from the listing pages members read with Job Companion.

const (
	openingsMaxAge       = 24 * time.Hour
	openingsForcedMaxAge = time.Hour
	openingsReadTimeout  = 22 * time.Second
	maxRefreshCompanies  = 12
	maxWatchedCompanies  = 30
	maxOpeningWords      = 6
	openingsPageSize     = 60
	openingsMaxOffset    = 600
)

// CompanyOpeningStats is what is known about one employer's open roles. For
// the source "companion", OpenRoles counts the titles members came across, not
// the employer's total.
type CompanyOpeningStats struct {
	Slug        string             `json:"slug"`
	Source      string             `json:"source"`
	OpenRoles   *int               `json:"openRoles"`
	NewRoles    *int               `json:"newRoles"`
	RemoteRoles *int               `json:"remoteRoles"`
	RoleMix     []careersite.Count `json:"roleMix,omitempty"`
	CheckedAt   *time.Time         `json:"checkedAt"`
	Failed      bool               `json:"failed,omitempty"`
}

// CompanyOpening is one open role: a title that links to the employer's site.
type CompanyOpening struct {
	CompanySlug string     `json:"companySlug"`
	Title       string     `json:"title"`
	Location    string     `json:"location"`
	Remote      bool       `json:"remote"`
	URL         string     `json:"url"`
	PostedAt    *time.Time `json:"postedAt"`
}

// openingWord is one word of a search: it matches a title that contains it, or
// every role of the employers it names.
type openingWord struct {
	Text      string
	Companies []string
}

type openingsQuery struct {
	Words []openingWord
	// Companies limits the search; nil means every employer.
	Companies []string
	// Excluded employers are left out, also when Companies names them.
	Excluded []string
	// Place is part of a location, in lower case.
	Place  string
	Remote bool
	Limit  int
	Offset int
}

type companyOpeningsStore interface {
	// ListCompanyOpeningStats reads the named employers, or for nil every
	// employer that has been checked, without its role mix.
	ListCompanyOpeningStats(ctx context.Context, slugs []string) ([]CompanyOpeningStats, error)
	// ClaimCompanyBoards returns the employers whose numbers are older than
	// maxAge and marks them as being read, so no two requests read one board.
	ClaimCompanyBoards(ctx context.Context, slugs []string, maxAge time.Duration) ([]string, error)
	// ClaimStaleCompanyStats claims up to limit oldest/unchecked employers from
	// slugs whose stats are older than maxAge for the weekly stats sync.
	ClaimStaleCompanyStats(ctx context.Context, slugs []string, maxAge time.Duration, limit int) ([]string, error)
	SaveCompanyBoard(ctx context.Context, slug string, board careersite.Board) error
	// SaveCompanyOpeningStatsOnly stores only the compact count/mix summary in
	// company_opening_stats without writing individual rows to company_openings.
	SaveCompanyOpeningStatsOnly(ctx context.Context, slug string, board careersite.Board) error
	FailCompanyBoard(ctx context.Context, slug string) error
	// ReleaseCompanyBoard gives back a claim whose read never happened.
	ReleaseCompanyBoard(ctx context.Context, slug string) error
	ShareCompanyOpenings(ctx context.Context, slug string, openings []careersite.Opening) error
	ListCompanyOpenings(ctx context.Context, slug string) ([]CompanyOpening, error)
	SearchCompanyOpenings(ctx context.Context, query openingsQuery) ([]CompanyOpening, error)
}

type companyBoardReader interface {
	Read(ctx context.Context, c careersite.Company) (careersite.Board, error)
}

func (h *Handler) registerCompanyOpeningRoutes(mux access.Router) {
	mux.HandleFunc("GET /api/jobs/companies/openings", h.handleListCompanyOpeningStats)
	httproute.With(mux, httproute.Timeout(openingsReadTimeout+8*time.Second)).
		HandleFunc("POST /api/jobs/companies/openings/refresh", h.handleRefreshCompanyOpenings)
	mux.HandleFunc("GET /api/jobs/companies/excluded", h.handleListExcludedCompanies)
	mux.HandleFunc("GET /api/jobs/companies/{slug}/openings", h.handleListCompanyOpenings)
	mux.HandleFunc("GET /api/jobs/companies/{slug}/logo", h.handleCompanyLogo)
	mux.HandleFunc("GET /api/jobs/openings", h.handleSearchCompanyOpenings)
}

func (h *Handler) companyOpeningsStore(w http.ResponseWriter, r *http.Request) (companyOpeningsStore, bool) {
	store := h.storesView().companyOpeningsStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
	}
	return store, ok
}

func (h *Handler) handleListCompanyOpeningStats(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireSession(w, r); !ok {
		return
	}
	store, ok := h.companyOpeningsStore(w, r)
	if !ok {
		return
	}
	stats, err := store.ListCompanyOpeningStats(r.Context(), nil)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"companies": stats})
}

// excludedCompanySlugs are the directory's employers on the member's list of
// excluded companies.
func (h *Handler) excludedCompanySlugs(ctx context.Context, profileID string) ([]string, error) {
	prefs, err := h.repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		return nil, err
	}
	return careersite.SlugsOf(prefs.ExcludedCompanies), nil
}

// handleListExcludedCompanies tells the app which employers to leave out of
// the lists it filters itself.
func (h *Handler) handleListExcludedCompanies(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	slugs, err := h.excludedCompanySlugs(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"companies": slugs})
}

// handleRefreshCompanyOpenings reads the boards of the employers a member is
// looking at when their numbers are a day old, or an hour old if the member
// asked for a fresh count, and answers with what is known afterwards.
func (h *Handler) handleRefreshCompanyOpenings(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireSignedIn(w, r); !ok {
		return
	}
	store, ok := h.companyOpeningsStore(w, r)
	if !ok {
		return
	}
	var body struct {
		Companies []string `json:"companies"`
		Force     bool     `json:"force"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	slugs := directorySlugs(body.Companies)
	if len(slugs) == 0 || len(slugs) > maxRefreshCompanies {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Pick 1 to 12 companies from the directory.")
		return
	}
	maxAge := openingsMaxAge
	if body.Force {
		maxAge = openingsForcedMaxAge
	}
	// The read outlives a member who moves on: the next one finds it done.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), openingsReadTimeout)
	defer cancel()
	h.refreshCompanyBoards(ctx, store, slugs, maxAge)

	stats, err := store.ListCompanyOpeningStats(r.Context(), slugs)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"companies": stats})
}

func (h *Handler) refreshCompanyBoards(ctx context.Context, store companyOpeningsStore, slugs []string, maxAge time.Duration) {
	if h.boards == nil {
		return
	}
	readable := slices.DeleteFunc(slices.Clone(slugs), func(slug string) bool {
		company, ok := careersite.Find(slug)
		return !ok || !company.Readable()
	})
	if len(readable) == 0 {
		return
	}
	claimed, err := store.ClaimCompanyBoards(ctx, readable, maxAge)
	if err != nil {
		slog.ErrorContext(ctx, "claim company boards", "error", err)
		return
	}
	reads := make([]func(), len(claimed))
	for i, slug := range claimed {
		reads[i] = func() { h.readCompanyBoard(ctx, store, slug) }
	}
	inParallel(reads...)
}

func (h *Handler) readCompanyBoard(ctx context.Context, store companyOpeningsStore, slug string) {
	company, _ := careersite.Find(slug)
	board, err := h.boards.Read(ctx, company)
	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if errors.Is(err, careersite.ErrBusy) {
		err = store.ReleaseCompanyBoard(saveCtx, slug)
	} else if err != nil {
		slog.WarnContext(ctx, "read company board", "company", slug, "provider", company.Provider, "error", err)
		err = store.FailCompanyBoard(saveCtx, slug)
	} else {
		err = store.SaveCompanyBoard(saveCtx, slug, board)
	}
	if err != nil {
		slog.ErrorContext(ctx, "save company board", "company", slug, "error", err)
	}
}

func (h *Handler) handleListCompanyOpenings(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireSession(w, r); !ok {
		return
	}
	company, ok := careersite.Find(r.PathValue("slug"))
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "company not found")
		return
	}
	store, ok := h.companyOpeningsStore(w, r)
	if !ok {
		return
	}
	stats, err := store.ListCompanyOpeningStats(r.Context(), []string{company.Slug})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	openings, err := store.ListCompanyOpenings(r.Context(), company.Slug)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	var known *CompanyOpeningStats
	if len(stats) > 0 {
		known = &stats[0]
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"company": known, "roles": openings})
}

// handleSearchCompanyOpenings searches the titles already collected, newest
// first, without the member's excluded companies. It reads no board.
func (h *Handler) handleSearchCompanyOpenings(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	store, ok := h.companyOpeningsStore(w, r)
	if !ok {
		return
	}
	params := r.URL.Query()
	query := openingsQuery{
		Words:  openingWords(params.Get("q")),
		Remote: params.Get("remote") == "true",
		// One more than a page says whether there is another.
		Limit: openingsPageSize + 1,
	}
	if place := strings.ToLower(strings.TrimSpace(clampLen(params.Get("place"), maxDirectoryQueryLen))); place == "remote" {
		query.Remote = true
	} else {
		query.Place = place
	}
	if raw := params.Get("offset"); raw != "" {
		offset, err := strconv.Atoi(raw)
		if err != nil || offset < 0 || offset > openingsMaxOffset {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid offset")
			return
		}
		query.Offset = offset
	}
	if params.Has("companies") {
		query.Companies = directorySlugs(strings.Split(params.Get("companies"), ","))
		if len(query.Companies) > maxWatchedCompanies {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Search at most 30 companies at once.")
			return
		}
	}
	if kind := params.Get("type"); kind != "" {
		ofKind := careersite.SlugsOfKind(kind)
		if query.Companies == nil {
			query.Companies = ofKind
		} else {
			query.Companies = slices.DeleteFunc(query.Companies, func(slug string) bool {
				_, found := slices.BinarySearch(ofKind, slug)
				return !found
			})
		}
	}
	openings := []CompanyOpening{}
	if query.Companies == nil || len(query.Companies) > 0 {
		var err error
		if query.Excluded, err = h.excludedCompanySlugs(r.Context(), p.ID); err == nil {
			openings, err = store.SearchCompanyOpenings(r.Context(), query)
		}
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
	}
	more := len(openings) > openingsPageSize
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"roles": openings[:min(len(openings), openingsPageSize)], "more": more && query.Offset+openingsPageSize <= openingsMaxOffset,
	})
}

func openingWords(q string) []openingWord {
	fields := strings.Fields(strings.ToLower(clampLen(strings.ToValidUTF8(q, ""), maxDirectoryQueryLen)))
	words := make([]openingWord, 0, min(len(fields), maxOpeningWords))
	for _, field := range fields[:min(len(fields), maxOpeningWords)] {
		words = append(words, openingWord{Text: field, Companies: careersite.SlugsNamed(field)})
	}
	return words
}

// directorySlugs keeps the slugs the directory knows, once each.
func directorySlugs(slugs []string) []string {
	known := make([]string, 0, len(slugs))
	for _, slug := range slugs {
		slug = strings.TrimSpace(slug)
		if _, ok := careersite.Find(slug); ok && !slices.Contains(known, slug) {
			known = append(known, slug)
		}
	}
	return known
}

// sharedListing is a job card a member's Companion read on a listing page.
type sharedListing struct {
	URL, Title, Location string
}

const (
	openingShareQuorum         = 2
	openingShareQuorumWindow   = 24 * time.Hour
	maxSharedCompaniesPerHour  = 20
	openingShareWindowDuration = time.Hour
	maxOpeningShareEntries     = 4096
	maxOpeningShareProfiles    = 2048
)

type openingShareRecord struct {
	profiles map[string]time.Time
}

type openingShareRate struct {
	windowStart time.Time
	slugs       map[string]struct{}
}

// openingShareGate limits how many companies one profile may submit per hour
// and requires openingShareQuorum distinct profiles to observe an opening URL
// before publishing companion-shared listings globally.
type openingShareGate struct {
	mu       sync.Mutex
	observed map[string]openingShareRecord
	rates    map[string]openingShareRate
}

func (g *openingShareGate) allow(profileID, slug string, openings []careersite.Opening, now time.Time) []careersite.Opening {
	if g == nil || strings.TrimSpace(profileID) == "" || len(openings) == 0 {
		return nil
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.observed == nil {
		g.observed = map[string]openingShareRecord{}
	}
	if g.rates == nil {
		g.rates = map[string]openingShareRate{}
	}
	if len(g.rates) > maxOpeningShareProfiles {
		for k, v := range g.rates {
			if now.Sub(v.windowStart) >= openingShareWindowDuration {
				delete(g.rates, k)
			}
		}
		if _, known := g.rates[profileID]; !known && len(g.rates) > maxOpeningShareProfiles {
			return nil
		}
	}
	rate := g.rates[profileID]
	if rate.slugs == nil || now.Sub(rate.windowStart) >= openingShareWindowDuration {
		rate = openingShareRate{windowStart: now, slugs: map[string]struct{}{}}
	}
	if _, seen := rate.slugs[slug]; !seen {
		if len(rate.slugs) >= maxSharedCompaniesPerHour {
			return nil
		}
		rate.slugs[slug] = struct{}{}
	}
	g.rates[profileID] = rate

	if len(g.observed) > maxOpeningShareEntries {
		for k, rec := range g.observed {
			for p, seenAt := range rec.profiles {
				if now.Sub(seenAt) >= openingShareQuorumWindow {
					delete(rec.profiles, p)
				}
			}
			if len(rec.profiles) == 0 {
				delete(g.observed, k)
			}
		}
	}
	full := len(g.observed) > maxOpeningShareEntries
	var approved []careersite.Opening
	for _, o := range openings {
		key := slug + "\x00" + o.URL
		rec, known := g.observed[key]
		if full && !known {
			continue
		}
		if rec.profiles == nil {
			rec.profiles = map[string]time.Time{}
		}
		for p, seenAt := range rec.profiles {
			if now.Sub(seenAt) >= openingShareQuorumWindow {
				delete(rec.profiles, p)
			}
		}
		rec.profiles[profileID] = now
		g.observed[key] = rec
		if len(rec.profiles) >= openingShareQuorum {
			approved = append(approved, o)
		}
	}
	return approved
}

// shareListings adds what a member's Companion saw on employers' own careers
// pages. For a board the server can read, the visit only brings its count up
// to date. Companion-only listings require quorum across distinct profiles and
// per-profile hourly caps before publishing globally.
func (h *Handler) shareListings(profileID string, listings []sharedListing) {
	store := h.storesView().companyOpeningsStore
	ok := store != nil
	if !ok {
		return
	}
	seen := map[string][]careersite.Opening{}
	var stale []string
	for _, item := range listings {
		company, ok := careersite.Match(item.URL)
		if !ok {
			continue
		}
		if company.Readable() {
			if !slices.Contains(stale, company.Slug) && len(stale) < maxRefreshCompanies {
				stale = append(stale, company.Slug)
			}
			continue
		}
		if opening, ok := careersite.SharedOpening(company, item.Title, item.Location, item.URL); ok {
			seen[company.Slug] = append(seen[company.Slug], opening)
		}
	}
	now := time.Now().UTC()
	approved := map[string][]careersite.Opening{}
	for slug, openings := range seen {
		if ready := h.shareGate.allow(profileID, slug, openings, now); len(ready) > 0 {
			approved[slug] = ready
		}
	}
	if len(approved) == 0 && len(stale) == 0 {
		return
	}
	h.spawnBackgroundTask(openingsReadTimeout+10*time.Second, nil, "share listings panic", nil, func(ctx context.Context) {
		for slug, openings := range approved {
			if err := store.ShareCompanyOpenings(ctx, slug, openings); err != nil {
				slog.ErrorContext(ctx, "share company openings", "company", slug, "error", err)
			}
		}
		h.refreshCompanyBoards(ctx, store, stale, openingsMaxAge)
	})
}
