package jobs

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5/pgtype"
)

// sourceYield is one source's share of the catalog: a feed key or an ATS
// provider, as stored in jobtrace_companies.ats_provider.
type sourceYield struct {
	Source           string  `json:"source"`
	Boards           int     `json:"boards"`
	PolledBoards     int     `json:"polledBoards"`
	DiscoveredBoards int     `json:"discoveredBoards"`
	FailingBoards    int     `json:"failingBoards"`
	ActiveJobs       int     `json:"activeJobs"`
	New24h           int     `json:"new24h"`
	New7d            int     `json:"new7d"`
	New30d           int     `json:"new30d"`
	TotalJobs        int     `json:"totalJobs"`
	LastNewAt        *string `json:"lastNewAt"`
}

type categoryYield struct {
	Category   string `json:"category"`
	ActiveJobs int    `json:"activeJobs"`
}

type sourceStatsResponse struct {
	Sources      []sourceYield   `json:"sources"`
	DiscoveredBy map[string]int  `json:"discoveredBy"`
	Categories   []categoryYield `json:"categories"`
	Totals       sourceYield     `json:"totals"`
	GeneratedAt  string          `json:"generatedAt"`
}

// handleSourceStats reports where the catalog's jobs come from: per feed and
// per ATS provider, boards, active jobs and new jobs over 24 h / 7 d / 30 d,
// plus how many boards each feed discovered and active jobs per tech role.
func (h *Handler) handleSourceStats(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	stats, err := loadSourceStats(r.Context(), repo)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, stats)
}

func loadSourceStats(ctx context.Context, repo *Repository) (sourceStatsResponse, error) {
	pool := repo.db.Pool()
	out := sourceStatsResponse{
		Sources:      []sourceYield{},
		DiscoveredBy: map[string]int{},
		Categories:   []categoryYield{},
		Totals:       sourceYield{Source: "all"},
		GeneratedAt:  time.Now().UTC().Format(time.RFC3339),
	}
	rows, err := pool.Query(ctx, `
with boards as (
  select ats_provider,
         count(*)::int as boards,
         count(*) filter (where poll_enabled and not auto_created)::int as polled_boards,
         count(*) filter (where discovered_from <> '')::int as discovered_boards,
         count(*) filter (where last_poll_status = 'error')::int as failing_boards
  from linear_job.jobtrace_companies
  group by ats_provider
), jobs as (
  select c.ats_provider,
         count(*) filter (where j.status = 'active' and not j.hidden and j.is_canonical and j.owner_profile_id is null)::int as active_jobs,
         count(*) filter (where j.first_seen_at >= now() - interval '1 day')::int as new_24h,
         count(*) filter (where j.first_seen_at >= now() - interval '7 days')::int as new_7d,
         count(*) filter (where j.first_seen_at >= now() - interval '30 days')::int as new_30d,
         count(*)::int as total_jobs,
         max(j.first_seen_at) as last_new_at
  from linear_job.jobtrace_jobs j
  join linear_job.jobtrace_companies c on c.id = j.company_id
  group by c.ats_provider
)
select b.ats_provider, b.boards, b.polled_boards, b.discovered_boards, b.failing_boards,
       coalesce(j.active_jobs, 0), coalesce(j.new_24h, 0), coalesce(j.new_7d, 0),
       coalesce(j.new_30d, 0), coalesce(j.total_jobs, 0), j.last_new_at
from boards b
left join jobs j on j.ats_provider = b.ats_provider
order by coalesce(j.active_jobs, 0) desc, b.ats_provider`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var latest time.Time
	for rows.Next() {
		var (
			y       sourceYield
			lastNew pgtype.Timestamptz
		)
		if err := rows.Scan(&y.Source, &y.Boards, &y.PolledBoards, &y.DiscoveredBoards, &y.FailingBoards,
			&y.ActiveJobs, &y.New24h, &y.New7d, &y.New30d, &y.TotalJobs, &lastNew); err != nil {
			return out, err
		}
		if lastNew.Valid {
			value := lastNew.Time.UTC().Format(time.RFC3339)
			y.LastNewAt = &value
			if lastNew.Time.After(latest) {
				latest = lastNew.Time
			}
		}
		out.Sources = append(out.Sources, y)
		out.Totals.Boards += y.Boards
		out.Totals.PolledBoards += y.PolledBoards
		out.Totals.DiscoveredBoards += y.DiscoveredBoards
		out.Totals.FailingBoards += y.FailingBoards
		out.Totals.ActiveJobs += y.ActiveJobs
		out.Totals.New24h += y.New24h
		out.Totals.New7d += y.New7d
		out.Totals.New30d += y.New30d
		out.Totals.TotalJobs += y.TotalJobs
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if !latest.IsZero() {
		value := latest.UTC().Format(time.RFC3339)
		out.Totals.LastNewAt = &value
	}

	discovered, err := pool.Query(ctx, `
select discovered_from, count(*)::int
from linear_job.jobtrace_companies
where discovered_from <> ''
group by discovered_from`)
	if err != nil {
		return out, err
	}
	defer discovered.Close()
	for discovered.Next() {
		var (
			source string
			count  int
		)
		if err := discovered.Scan(&source, &count); err != nil {
			return out, err
		}
		out.DiscoveredBy[source] = count
	}
	if err := discovered.Err(); err != nil {
		return out, err
	}

	categories, err := pool.Query(ctx, `
select role_category, count(*)::int
from linear_job.jobtrace_jobs
where status = 'active' and not hidden and is_canonical and owner_profile_id is null
  and role_category <> '' and role_category <> 'other'
group by role_category
order by 2 desc`)
	if err != nil {
		return out, err
	}
	defer categories.Close()
	for categories.Next() {
		var c categoryYield
		if err := categories.Scan(&c.Category, &c.ActiveJobs); err != nil {
			return out, err
		}
		out.Categories = append(out.Categories, c)
	}
	return out, categories.Err()
}

type ingestSettingsResponse struct {
	Market             string   `json:"market"`
	RoleCategories     []string `json:"roleCategories"`
	AutoDiscoverBoards bool     `json:"autoDiscoverBoards"`
	// TechOnly is JOBS_IT_ONLY: off, the role categories are not applied.
	TechOnly bool `json:"techOnly"`
	// IngestEnabled is JOBS_INGEST_ENABLED: off, nothing polls any source.
	IngestEnabled bool     `json:"ingestEnabled"`
	AllCategories []string `json:"allCategories"`
	Markets       []string `json:"markets"`
}

func toIngestSettingsResponse(s ingest.Settings) ingestSettingsResponse {
	out := ingestSettingsResponse{
		Market:             string(s.Market),
		AutoDiscoverBoards: s.AutoDiscoverBoards,
		TechOnly:           ingest.ITOnly(),
		IngestEnabled:      ingest.IngestEnabled(),
		Markets:            []string{string(ingest.MarketUS), string(ingest.MarketGlobal)},
	}
	for _, c := range s.RoleCategories {
		out.RoleCategories = append(out.RoleCategories, string(c))
	}
	for _, c := range roles.ITCategories {
		out.AllCategories = append(out.AllCategories, string(c))
	}
	return out
}

func (h *Handler) handleGetIngestSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	s, err := ingest.LoadSettings(r.Context(), repo.db)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, toIngestSettingsResponse(s))
}

func (h *Handler) handleUpdateIngestSettings(w http.ResponseWriter, r *http.Request) {
	actor, ok := h.requireAdmin(w, r)
	if !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body struct {
		Market             *string   `json:"market"`
		RoleCategories     *[]string `json:"roleCategories"`
		AutoDiscoverBoards *bool     `json:"autoDiscoverBoards"`
	}
	decoder := json.NewDecoder(io.LimitReader(r.Body, 16<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	current, err := ingest.LoadSettings(r.Context(), repo.db)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	next := current
	if body.Market != nil {
		market, ok := ingest.ParseMarket(*body.Market)
		if !ok {
			httputil.WriteErr(w, http.StatusBadRequest, "market must be us or global")
			return
		}
		next.Market = market
	}
	if body.RoleCategories != nil {
		next.RoleCategories = nil
		for _, value := range *body.RoleCategories {
			category, ok := roles.Parse(value)
			if !ok {
				httputil.WriteErr(w, http.StatusBadRequest, "unknown role category "+value)
				return
			}
			if !slices.Contains(next.RoleCategories, category) {
				next.RoleCategories = append(next.RoleCategories, category)
			}
		}
		if len(next.RoleCategories) == 0 {
			httputil.WriteErr(w, http.StatusBadRequest, "keep at least one role category")
			return
		}
	}
	if body.AutoDiscoverBoards != nil {
		next.AutoDiscoverBoards = *body.AutoDiscoverBoards
	}
	saved, err := ingest.SaveSettings(r.Context(), repo.db, next, actor.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, toIngestSettingsResponse(saved))
}

// handlePollSource polls one feed now, outside its interval, in the
// background. A feed with strict terms still refuses an early poll.
func (h *Handler) handlePollSource(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	source := r.PathValue("source")
	if !ingest.AggregatorSourceAllowed(source) {
		httputil.WriteErr(w, http.StatusBadRequest, "only a job feed can be polled on its own; boards poll from the Boards tab")
		return
	}
	if err := ingest.SourcePollRefusal(r.Context(), repo.db, source); err != nil {
		httputil.WriteErr(w, http.StatusConflict, err.Error())
		return
	}
	bg := h.backgroundTasks()
	bg.mu.Lock()
	if bg.closed || (bg.baseCtx != nil && bg.baseCtx.Err() != nil) {
		bg.mu.Unlock()
		httputil.WriteErr(w, http.StatusServiceUnavailable, "server shutting down")
		return
	}
	if bg.sourcePollRunning[source] {
		bg.mu.Unlock()
		httputil.WriteErr(w, http.StatusConflict, "this source is already polling")
		return
	}
	bg.sourcePollRunning[source] = true
	bg.mu.Unlock()

	release := func() {
		bg.mu.Lock()
		delete(bg.sourcePollRunning, source)
		bg.mu.Unlock()
	}
	if !h.spawnBackgroundTask(
		10*time.Minute,
		release,
		"jobs: source poll panic",
		[]any{"source", source},
		func(ctx context.Context) {
			if err := ingest.PollAggregatorSourceNow(ctx, repo.db, source); err != nil {
				slog.Warn("jobs: operator source poll refused", "source", source, "error", strings.TrimSpace(err.Error()))
			}
		},
	) {
		release()
		httputil.WriteErr(w, http.StatusServiceUnavailable, "server shutting down")
		return
	}
	httputil.WriteJSON(w, http.StatusAccepted, map[string]string{"status": "poll started"})
}
