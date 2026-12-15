package ingest

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync/atomic"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/jackc/pgx/v5"
)

// Market is the geography the board serves.
type Market string

const (
	// MarketUS keeps United States roles only (remote roles need a US signal).
	MarketUS Market = "us"
	// MarketGlobal keeps every country.
	MarketGlobal Market = "global"
)

// ParseMarket reads a market name.
func ParseMarket(value string) (Market, bool) {
	switch Market(value) {
	case MarketUS, MarketGlobal:
		return Market(value), true
	}
	return "", false
}

// Settings is the operator's ingest policy (linear_job.jobtrace_ingest_settings),
// edited from the admin console's Jobs → Sources tab.
type Settings struct {
	Market Market
	// RoleCategories are the tech disciplines ingest keeps while the IT-only
	// focus is on. Never empty once normalized.
	RoleCategories []roles.Category
	// AutoDiscoverBoards registers the public ATS board a feed posting links
	// to, so the board's complete listing is polled from then on.
	AutoDiscoverBoards bool
}

// DefaultSettings is the policy before an operator changes anything, and the
// fallback when the settings row cannot be read.
func DefaultSettings() Settings {
	return Settings{
		Market:             MarketGlobal,
		RoleCategories:     slices.Clone(roles.ITCategories),
		AutoDiscoverBoards: true,
	}
}

// Normalized drops unknown categories, dedupes and orders them as the board
// does, and falls back to the defaults for an empty or unknown value.
func (s Settings) Normalized() Settings {
	out := Settings{Market: s.Market, AutoDiscoverBoards: s.AutoDiscoverBoards}
	if _, ok := ParseMarket(string(out.Market)); !ok {
		out.Market = MarketGlobal
	}
	for _, category := range roles.ITCategories {
		if slices.Contains(s.RoleCategories, category) {
			out.RoleCategories = append(out.RoleCategories, category)
		}
	}
	if len(out.RoleCategories) == 0 {
		out.RoleCategories = slices.Clone(roles.ITCategories)
	}
	return out
}

// KeepsCategory reports whether ingest keeps a classified tech category.
func (s Settings) KeepsCategory(category roles.Category) bool {
	return category != roles.Other && slices.Contains(s.RoleCategories, category)
}

var (
	currentSettings atomic.Pointer[Settings]
	ingestEnabled   atomic.Bool
)

// SetIngestEnabled records whether this deploy runs the ingest loops
// (JOBS_INGEST_ENABLED), so the console can say why nothing is arriving.
func SetIngestEnabled(on bool) { ingestEnabled.Store(on) }

// IngestEnabled reports whether this deploy runs the ingest loops.
func IngestEnabled() bool { return ingestEnabled.Load() }

// CurrentSettings is the policy the last refresh loaded.
func CurrentSettings() Settings {
	if s := currentSettings.Load(); s != nil {
		return *s
	}
	return DefaultSettings()
}

// SetSettings installs a policy (tests, and the admin save path so a change
// applies to the next pass without waiting for a refresh).
func SetSettings(s Settings) {
	normalized := s.Normalized()
	currentSettings.Store(&normalized)
}

// LoadSettings reads the settings row. A missing row reads as the defaults.
func LoadSettings(ctx context.Context, db *database.DB) (Settings, error) {
	if db == nil {
		return DefaultSettings(), nil
	}
	var (
		market     string
		categories []string
		discover   bool
	)
	err := db.Pool().QueryRow(ctx, `
select market, role_categories, auto_discover_boards
from linear_job.jobtrace_ingest_settings
where id`).Scan(&market, &categories, &discover)
	if errors.Is(err, pgx.ErrNoRows) {
		return DefaultSettings(), nil
	}
	if err != nil {
		return DefaultSettings(), fmt.Errorf("load ingest settings: %w", err)
	}
	s := Settings{Market: Market(market), AutoDiscoverBoards: discover}
	for _, value := range categories {
		if category, ok := roles.Parse(value); ok {
			s.RoleCategories = append(s.RoleCategories, category)
		}
	}
	return s.Normalized(), nil
}

// SaveSettings writes the settings row and installs it for the next pass.
func SaveSettings(ctx context.Context, db *database.DB, s Settings, actorID string) (Settings, error) {
	s = s.Normalized()
	categories := make([]string, len(s.RoleCategories))
	for i, category := range s.RoleCategories {
		categories[i] = string(category)
	}
	var actor any
	if uid, err := database.ParseUUID(actorID); err == nil {
		actor = uid
	}
	if _, err := db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_ingest_settings
  (id, market, role_categories, auto_discover_boards, updated_at, updated_by)
values (true, $1, $2::text[], $3, now(), $4)
on conflict (id) do update
  set market = excluded.market,
      role_categories = excluded.role_categories,
      auto_discover_boards = excluded.auto_discover_boards,
      updated_at = now(),
      updated_by = excluded.updated_by`, string(s.Market), categories, s.AutoDiscoverBoards, actor); err != nil {
		return s, fmt.Errorf("save ingest settings: %w", err)
	}
	SetSettings(s)
	return s, nil
}

// RefreshSettings reloads the policy at the start of a pass. A read failure
// keeps the last good policy.
func RefreshSettings(ctx context.Context, db *database.DB) Settings {
	s, err := LoadSettings(ctx, db)
	if err != nil {
		slog.Warn("jobs: could not refresh ingest settings; keeping the last policy", "error", err)
		return CurrentSettings()
	}
	SetSettings(s)
	return s
}

// FilterStats counts what the ingest filters kept and dropped from one batch.
type FilterStats struct {
	Fetched     int
	Kept        int
	OutOfMarket int
	NotTech     int
	Merged      int
}

// Skipped is every posting a filter dropped.
func (f FilterStats) Skipped() int { return f.OutOfMarket + f.NotTech }

// Add folds another batch's counts in.
func (f *FilterStats) Add(other FilterStats) {
	f.Fetched += other.Fetched
	f.Kept += other.Kept
	f.OutOfMarket += other.OutOfMarket
	f.NotTech += other.NotTech
	f.Merged += other.Merged
}

// applyIngestFilters runs the market filter and then the tech-role filter.
// kept names the external ids an operator restored, which stay whatever the
// classifier says.
func applyIngestFilters(jobs []RawJob, kept map[string]bool) ([]RawJob, FilterStats) {
	stats := FilterStats{Fetched: len(jobs)}
	inMarket := filterMarket(jobs)
	stats.OutOfMarket = len(jobs) - len(inMarket)
	tech := filterITRoles(inMarket, kept)
	stats.NotTech = len(inMarket) - len(tech)
	stats.Kept = len(tech)
	return tech, stats
}

// filterMarket keeps the postings the market serves. The United States market
// also rewrites a US remote role's location so its stored country resolves.
func filterMarket(jobs []RawJob) []RawJob {
	if CurrentSettings().Market == MarketGlobal {
		return jobs
	}
	return filterUSAJobs(jobs)
}
