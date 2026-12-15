package jobs

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

const (
	intelCacheTTL        = 5 * time.Minute
	intelCacheMaxEntries = 4096
	// intelCacheControl matches salary insights: entity intel is public
	// aggregate data over the active catalog, safe to share and revalidate.
	intelCacheControl = "public, max-age=300, stale-while-revalidate=3600"
	// Role-prediction fallback budget: at most four ML calls per request,
	// individually capped and all under one shared deadline, so a slow model
	// server can never stall a public endpoint.
	intelRolePredictCalls      = 4
	intelRolePredictTimeout    = 1500 * time.Millisecond
	intelRolePredictBudget     = 2 * time.Second
	intelRoleMinConfidence     = 0.35
	maxResumeIntelRequestBytes = 64 << 10
)

// entityIntelStore is the capability interface entity-intel handlers need from
// the repository; a Store without it (fixture/test stores) answers 503.
type entityIntelStore interface {
	SkillIntel(ctx context.Context, tokens []string, f EntityIntelFilter) (time.Time, map[string]SkillIntel, error)
	TitleIntel(ctx context.Context, titles []string, f EntityIntelFilter) (time.Time, map[string]TitleIntel, error)
}

// titleRolePredictor is the slice of padml.Client the title-role fallback
// needs, kept as an interface so tests can fake it.
type titleRolePredictor interface {
	Available() bool
	PredictRoles(ctx context.Context, title, department, description string) (string, float64, error)
}

// SetPadML wires the linearml-pad client used as a role-label fallback for
// title queries the catalog cannot answer.
func (h *Handler) SetPadML(p titleRolePredictor) { h.padml = p }

// intelTitleParentheticalRE strips one trailing parenthetical — "(Remote)",
// "(m/f/d)" — which qualifies a posting, not the role.
var intelTitleParentheticalRE = regexp.MustCompile(`\s*\([^()]*\)$`)

// intelTitleLevelRE strips a trailing level marker (II, IV, 3, L5, …). The
// marker must follow a separator so words that merely end in these letters
// ("Mix", "Level") are never truncated; seniority words are kept.
var intelTitleLevelRE = regexp.MustCompile(`[\s,/-]+(?:I{1,3}|IV|V|[1-5]|L[1-9])$`)

// normalizeTitleQuery canonicalizes a title for querying and caching: trims,
// collapses inner whitespace, drops one trailing parenthetical and a trailing
// level marker, and caps the result at maxIntelTitleLength runes.
func normalizeTitleQuery(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	s = strings.TrimSpace(intelTitleParentheticalRE.ReplaceAllString(s, ""))
	s = strings.TrimSpace(intelTitleLevelRE.ReplaceAllString(s, ""))
	if runes := []rune(s); len(runes) > maxIntelTitleLength {
		s = strings.TrimSpace(string(runes[:maxIntelTitleLength]))
	}
	return s
}

// entityIntelCache is a small TTL cache for per-entity intel. Entity intel is
// public and country/currency-scoped, so one shared map suffices; the zero
// value (nil) disables caching, which keeps directly-constructed test Handlers
// working.
type entityIntelCache struct {
	mu      sync.RWMutex
	entries map[string]intelCacheEntry
}

type intelCacheEntry struct {
	expiresAt   time.Time
	generatedAt time.Time
	value       any // SkillIntel or TitleIntel
}

func newEntityIntelCache() *entityIntelCache {
	return &entityIntelCache{entries: make(map[string]intelCacheEntry)}
}

func (c *entityIntelCache) get(key string) (any, time.Time, bool) {
	if c == nil {
		return nil, time.Time{}, false
	}
	c.mu.RLock()
	entry, ok := c.entries[key]
	c.mu.RUnlock()
	if !ok || time.Now().After(entry.expiresAt) {
		return nil, time.Time{}, false
	}
	return entry.value, entry.generatedAt, true
}

func (c *entityIntelCache) put(key string, generatedAt time.Time, value any) {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= intelCacheMaxEntries {
		now := time.Now()
		for k, entry := range c.entries {
			if now.After(entry.expiresAt) {
				delete(c.entries, k)
			}
		}
		for k := range c.entries {
			if len(c.entries) < intelCacheMaxEntries {
				break
			}
			delete(c.entries, k)
		}
	}
	c.entries[key] = intelCacheEntry{
		expiresAt:   time.Now().Add(intelCacheTTL),
		generatedAt: generatedAt,
		value:       value,
	}
}

func skillIntelCacheKey(token string, f EntityIntelFilter) string {
	return "s|" + token + "|" + f.Country + "|" + f.Currency
}

func titleIntelCacheKey(title string, f EntityIntelFilter) string {
	return "t|" + strings.ToLower(title) + "|" + f.Country + "|" + f.Currency
}

// parseEntityIntelFilter validates the shared country/currency inputs.
func parseEntityIntelFilter(country, currency string) (EntityIntelFilter, bool) {
	currency = strings.ToUpper(strings.TrimSpace(currency))
	if currency == "" {
		currency = "USD"
	}
	if !validSalaryCurrency(currency) {
		return EntityIntelFilter{}, false
	}
	return EntityIntelFilter{Country: strings.TrimSpace(country), Currency: currency}, true
}

func (h *Handler) entityIntelStore(w http.ResponseWriter) (entityIntelStore, bool) {
	store, ok := h.repo.(entityIntelStore)
	if !ok || store == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "intel unavailable")
		return nil, false
	}
	return store, true
}

// handleSkillIntel serves GET /api/jobs/skill-intel?skill=react.
func (h *Handler) handleSkillIntel(w http.ResponseWriter, r *http.Request) {
	store, ok := h.entityIntelStore(w)
	if !ok {
		return
	}
	q := r.URL.Query()
	raw := strings.TrimSpace(q.Get("skill"))
	if raw == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "skill required")
		return
	}
	if utf8.RuneCountInString(raw) > maxIntelSkillLength {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid skill")
		return
	}
	filter, ok := parseEntityIntelFilter(q.Get("country"), q.Get("currency"))
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid currency")
		return
	}
	token := normalizeSkillToken(raw)
	if token == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid skill")
		return
	}
	generatedAt, intel, err := h.skillIntelFor(r.Context(), store, []string{token}, filter)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	w.Header().Set("Cache-Control", intelCacheControl)
	httputil.WriteJSON(w, http.StatusOK, SkillIntelResponse{
		GeneratedAt: generatedAt,
		Country:     filter.Country,
		Currency:    filter.Currency,
		Intel:       intel[token],
	})
}

// handleTitleIntel serves GET /api/jobs/title-intel?title=….
func (h *Handler) handleTitleIntel(w http.ResponseWriter, r *http.Request) {
	store, ok := h.entityIntelStore(w)
	if !ok {
		return
	}
	q := r.URL.Query()
	raw := strings.TrimSpace(q.Get("title"))
	if raw == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "title required")
		return
	}
	if utf8.RuneCountInString(raw) > maxIntelTitleLength {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid title")
		return
	}
	filter, ok := parseEntityIntelFilter(q.Get("country"), q.Get("currency"))
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid currency")
		return
	}
	title := normalizeTitleQuery(raw)
	if title == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid title")
		return
	}
	generatedAt, intel, err := h.titleIntelFor(r.Context(), store, []string{title}, filter)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	w.Header().Set("Cache-Control", intelCacheControl)
	httputil.WriteJSON(w, http.StatusOK, TitleIntelResponse{
		GeneratedAt: generatedAt,
		Country:     filter.Country,
		Currency:    filter.Currency,
		Intel:       intel[title],
	})
}

// handleResumeIntel serves POST /api/jobs/resume-intel: a batch lookup for the
// skills and titles a résumé carries. Response maps are keyed by the raw
// (trimmed) request strings; the store sees each distinct canonical entity at
// most once (and at most one skill call plus one title call).
func (h *Handler) handleResumeIntel(w http.ResponseWriter, r *http.Request) {
	store, ok := h.entityIntelStore(w)
	if !ok {
		return
	}
	var req ResumeIntelRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, maxResumeIntelRequestBytes)).Decode(&req); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	if len(req.Skills) > maxIntelSkills {
		httputil.WriteErr(w, http.StatusBadRequest, "too many skills")
		return
	}
	if len(req.Titles) > maxIntelTitles {
		httputil.WriteErr(w, http.StatusBadRequest, "too many titles")
		return
	}
	filter, ok := parseEntityIntelFilter(req.Country, req.Currency)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid currency")
		return
	}

	// Raw (trimmed) strings key the response; normalization dedupes the lookups.
	skillTokens := make(map[string]string, len(req.Skills))
	var tokens []string
	seenTokens := make(map[string]bool, len(req.Skills))
	for _, raw := range req.Skills {
		raw = strings.TrimSpace(raw)
		if raw == "" || utf8.RuneCountInString(raw) > maxIntelSkillLength {
			continue
		}
		token := normalizeSkillToken(raw)
		if token == "" {
			continue
		}
		if _, dup := skillTokens[raw]; !dup {
			skillTokens[raw] = token
		}
		if !seenTokens[token] {
			seenTokens[token] = true
			tokens = append(tokens, token)
		}
	}
	titleQueries := make(map[string]string, len(req.Titles))
	var titles []string
	seenTitles := make(map[string]bool, len(req.Titles))
	for _, raw := range req.Titles {
		raw = strings.TrimSpace(raw)
		if raw == "" || utf8.RuneCountInString(raw) > maxIntelTitleLength {
			continue
		}
		title := normalizeTitleQuery(raw)
		if title == "" {
			continue
		}
		if _, dup := titleQueries[raw]; !dup {
			titleQueries[raw] = title
		}
		key := strings.ToLower(title)
		if !seenTitles[key] {
			seenTitles[key] = true
			titles = append(titles, title)
		}
	}

	ctx := r.Context()
	var generatedAt time.Time
	skills := map[string]SkillIntel{}
	if len(tokens) > 0 {
		at, intel, err := h.skillIntelFor(ctx, store, tokens, filter)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		if at.After(generatedAt) {
			generatedAt = at
		}
		for raw, token := range skillTokens {
			skills[raw] = intel[token]
		}
	}
	titlesOut := map[string]TitleIntel{}
	if len(titles) > 0 {
		at, intel, err := h.titleIntelFor(ctx, store, titles, filter)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		if at.After(generatedAt) {
			generatedAt = at
		}
		for raw, title := range titleQueries {
			titlesOut[raw] = intel[strings.ToLower(title)]
		}
	}
	if generatedAt.IsZero() {
		generatedAt = time.Now().UTC()
	}
	httputil.WriteJSON(w, http.StatusOK, ResumeIntelResponse{
		GeneratedAt: generatedAt,
		Country:     filter.Country,
		Currency:    filter.Currency,
		Skills:      skills,
		Titles:      titlesOut,
	})
}

// skillIntelFor answers canonical tokens from the cache and fetches only the
// misses in one store call. The returned map is total over the input tokens,
// with InLexicon stamped here (the repository does not know the lexicon).
func (h *Handler) skillIntelFor(
	ctx context.Context,
	store entityIntelStore,
	tokens []string,
	f EntityIntelFilter,
) (time.Time, map[string]SkillIntel, error) {
	var generatedAt time.Time
	out := make(map[string]SkillIntel, len(tokens))
	var misses []string
	for _, token := range tokens {
		if _, done := out[token]; done {
			continue
		}
		if h.intelCache != nil {
			if cached, at, ok := h.intelCache.get(skillIntelCacheKey(token, f)); ok {
				if intel, isSkill := cached.(SkillIntel); isSkill {
					out[token] = intel
					if at.After(generatedAt) {
						generatedAt = at
					}
					continue
				}
			}
		}
		misses = append(misses, token)
	}
	if len(misses) > 0 {
		at, fetched, err := store.SkillIntel(ctx, misses, f)
		if err != nil {
			return time.Time{}, nil, err
		}
		if at.After(generatedAt) {
			generatedAt = at
		}
		for _, token := range misses {
			intel, ok := fetched[token]
			if !ok {
				intel = newSkillIntel(token)
			}
			intel.InLexicon = skillLexicon[token]
			if h.intelCache != nil {
				h.intelCache.put(skillIntelCacheKey(token, f), at, intel)
			}
			out[token] = intel
		}
	}
	if generatedAt.IsZero() {
		generatedAt = time.Now().UTC()
	}
	return generatedAt, out, nil
}

// titleIntelFor mirrors skillIntelFor for normalized title queries, keyed
// case-insensitively, and runs the ML role fallback for fetched titles the
// catalog could not label — so single GETs and batch lookups behave alike.
// The returned map is keyed by strings.ToLower(title) as well as by each input
// title verbatim.
func (h *Handler) titleIntelFor(
	ctx context.Context,
	store entityIntelStore,
	titles []string,
	f EntityIntelFilter,
) (time.Time, map[string]TitleIntel, error) {
	var generatedAt time.Time
	out := make(map[string]TitleIntel, len(titles))
	var misses []string
	for _, title := range titles {
		key := strings.ToLower(title)
		if _, done := out[key]; done {
			continue
		}
		if h.intelCache != nil {
			if cached, at, ok := h.intelCache.get(titleIntelCacheKey(title, f)); ok {
				if intel, isTitle := cached.(TitleIntel); isTitle {
					out[key] = intel
					if at.After(generatedAt) {
						generatedAt = at
					}
					continue
				}
			}
		}
		misses = append(misses, title)
	}
	if len(misses) > 0 {
		at, fetched, err := store.TitleIntel(ctx, misses, f)
		if err != nil {
			return time.Time{}, nil, err
		}
		if at.After(generatedAt) {
			generatedAt = at
		}
		intels := make([]TitleIntel, len(misses))
		for i, title := range misses {
			intel, ok := fetched[title]
			if !ok {
				intel = newTitleIntel(title)
			}
			intels[i] = intel
		}
		for i, title := range misses {
			if h.intelCache != nil {
				h.intelCache.put(titleIntelCacheKey(title, f), at, intels[i])
			}
			out[strings.ToLower(title)] = intels[i]
		}
	}
	for _, title := range titles {
		if intel, ok := out[strings.ToLower(title)]; ok {
			out[title] = intel
		}
	}
	if generatedAt.IsZero() {
		generatedAt = time.Now().UTC()
	}
	return generatedAt, out, nil
}
