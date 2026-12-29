package jobs

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"
)

// AI Apply pacing (migration 424). Every application leaves from the shared
// apply domain, so the runner is throttled on three levels before it may
// start one:
//
//   - per candidate and run origin (manual, hybrid, auto): starts per day and
//     per hour, starts at one employer per day, and a minimum gap between two
//     starts; the candidate may set a lower personal daily ceiling;
//   - per employer site across every customer: a minimum gap between two
//     starts and a cap on runs open there at once;
//   - per ATS provider across every customer: a cap on runs open at once.
//
// A site that shows a CAPTCHA or a rate-limit page rests for a cooldown that
// doubles with each strike inside a day. Queued runs that cannot start yet
// record a hold code and the earliest time they may start.

// AIApplyModeLimits are the platform limits for one run origin.
type AIApplyModeLimits struct {
	Mode            string `json:"mode"`
	DailyMax        int    `json:"dailyMax"`
	HourlyMax       int    `json:"hourlyMax"`
	PerSiteDailyMax int    `json:"perSiteDailyMax"`
	MinGapSeconds   int    `json:"minGapSeconds"`
	QueueMax        int    `json:"queueMax"`
}

// AIApplySitePolicy holds the cross-customer limits per employer site and ATS.
type AIApplySitePolicy struct {
	SiteMinGapSeconds   int `json:"siteMinGapSeconds"`
	SiteMaxRunning      int `json:"siteMaxRunning"`
	ProviderMaxRunning  int `json:"providerMaxRunning"`
	CaptchaCooldownMins int `json:"captchaCooldownMins"`
	MaxCooldownMins     int `json:"maxCooldownMins"`
}

// AIApplyPacingConfig is the whole pacing configuration.
type AIApplyPacingConfig struct {
	Modes map[string]AIApplyModeLimits `json:"modes"`
	Site  AIApplySitePolicy            `json:"site"`
}

var aiApplyModes = []string{"manual", "hybrid", "auto"}

// defaultAIApplyPacing mirrors the seed rows of migration 424; it applies when
// the tables are missing (an unmigrated database) or a row was removed.
func defaultAIApplyPacing() AIApplyPacingConfig {
	return AIApplyPacingConfig{
		Modes: map[string]AIApplyModeLimits{
			"manual": {Mode: "manual", DailyMax: 50, HourlyMax: 12, PerSiteDailyMax: 5, MinGapSeconds: 30, QueueMax: 250},
			"hybrid": {Mode: "hybrid", DailyMax: 35, HourlyMax: 8, PerSiteDailyMax: 3, MinGapSeconds: 60, QueueMax: 150},
			"auto":   {Mode: "auto", DailyMax: 25, HourlyMax: 6, PerSiteDailyMax: 2, MinGapSeconds: 90, QueueMax: 100},
		},
		Site: AIApplySitePolicy{
			SiteMinGapSeconds: 20, SiteMaxRunning: 4, ProviderMaxRunning: 60,
			CaptchaCooldownMins: 60, MaxCooldownMins: 1440,
		},
	}
}

// limitsFor returns the limits for a run origin; unknown origins get manual's.
func (c AIApplyPacingConfig) limitsFor(origin string) AIApplyModeLimits {
	if l, ok := c.Modes[origin]; ok {
		return l
	}
	if l, ok := c.Modes["manual"]; ok {
		return l
	}
	return defaultAIApplyPacing().Modes["manual"]
}

// maxDaily is the highest daily limit of any mode: the ceiling for a
// candidate's personal daily limit.
func (c AIApplyPacingConfig) maxDaily() int {
	best := 0
	for _, l := range c.Modes {
		if l.DailyMax > best {
			best = l.DailyMax
		}
	}
	return best
}

// Hold codes stored on queued runs. The UI words them.
const (
	aiHoldPersonalDaily = "personal_daily"
	aiHoldModePaused    = "mode_paused"
	aiHoldDaily         = "daily"
	aiHoldHourly        = "hourly"
	aiHoldGap           = "gap"
	aiHoldSiteDaily     = "site_daily"
	aiHoldSiteBusy      = "site_busy"
	aiHoldProviderBusy  = "provider_busy"
	aiHoldSitePacing    = "site_pacing"
	aiHoldSiteCooldown  = "site_cooldown"
)

// aiApplyBusyRetry is how long to wait when a site or ATS is at its cap of
// open runs: those runs finish on their own schedule.
const aiApplyBusyRetry = 2 * time.Minute

// aiApplyLockRetry is how soon to look again when another claim holds the
// lock that serializes a site's or ATS's open-run count.
const aiApplyLockRetry = 10 * time.Second

// AIApplyHold says why nothing could start and when to look again.
type AIApplyHold struct {
	Reason string    `json:"reason"`
	Until  time.Time `json:"until"`
}

// aiApplyUsage is a candidate's runner starts over the last 24 hours.
type aiApplyUsage struct {
	day, hour             map[string]int
	oldestDay, oldestHour map[string]time.Time
	dayTotal              int
	oldestDayTotal        time.Time
	last                  time.Time
}

func newAIApplyUsage() aiApplyUsage {
	return aiApplyUsage{
		day: map[string]int{}, hour: map[string]int{},
		oldestDay: map[string]time.Time{}, oldestHour: map[string]time.Time{},
	}
}

// add records one start (used by tests and the repository scan).
func (u *aiApplyUsage) add(origin string, at, now time.Time) {
	if at.Before(now.Add(-24 * time.Hour)) {
		return
	}
	u.day[origin]++
	u.dayTotal++
	if o, ok := u.oldestDay[origin]; !ok || at.Before(o) {
		u.oldestDay[origin] = at
	}
	if u.oldestDayTotal.IsZero() || at.Before(u.oldestDayTotal) {
		u.oldestDayTotal = at
	}
	if !at.Before(now.Add(-time.Hour)) {
		u.hour[origin]++
		if o, ok := u.oldestHour[origin]; !ok || at.Before(o) {
			u.oldestHour[origin] = at
		}
	}
	if at.After(u.last) {
		u.last = at
	}
}

// profileHold reports the candidate-level reason a run of this origin may not
// start now, or nil. personalDaily 0 means no personal limit.
func (u aiApplyUsage) profileHold(l AIApplyModeLimits, origin string, personalDaily int, now time.Time) *AIApplyHold {
	if personalDaily > 0 && u.dayTotal >= personalDaily {
		return &AIApplyHold{aiHoldPersonalDaily, u.oldestDayTotal.Add(24 * time.Hour)}
	}
	if l.DailyMax <= 0 {
		return &AIApplyHold{aiHoldModePaused, now.Add(time.Hour)}
	}
	if u.day[origin] >= l.DailyMax {
		return &AIApplyHold{aiHoldDaily, u.oldestDay[origin].Add(24 * time.Hour)}
	}
	if l.HourlyMax > 0 && u.hour[origin] >= l.HourlyMax {
		return &AIApplyHold{aiHoldHourly, u.oldestHour[origin].Add(time.Hour)}
	}
	if gap := time.Duration(l.MinGapSeconds) * time.Second; gap > 0 && !u.last.IsZero() && now.Sub(u.last) < gap {
		return &AIApplyHold{aiHoldGap, u.last.Add(gap)}
	}
	return nil
}

// cooldownMinutes is the rest after a site's strike-th strike in a day.
func cooldownMinutes(p AIApplySitePolicy, strikes int) int {
	if strikes < 1 {
		strikes = 1
	}
	mins := p.CaptchaCooldownMins
	for i := 1; i < strikes && mins < p.MaxCooldownMins; i++ {
		mins *= 2
	}
	if mins > p.MaxCooldownMins {
		mins = p.MaxCooldownMins
	}
	return mins
}

// siteStrikeReason reports whether a runner reason means the employer site
// pushed back (bot check or rate limit), which rests the site for everyone.
func siteStrikeReason(reason string) bool {
	switch reason {
	case "captcha", "rate-limited", "blocked":
		return true
	}
	return false
}

// aiApplyPacingStore is optional so handler fakes need not implement it.
type aiApplyPacingStore interface {
	LoadAIApplyPacing(ctx context.Context) (AIApplyPacingConfig, error)
	ClaimPacedAIApplyRun(ctx context.Context, profileID, runnerID string, lease time.Duration, maxRunning int, pacing *aiApplyClaimPacing) (*AIApplyRun, *AIApplyHold, error)
	StrikeAIApplySite(ctx context.Context, siteKey, reason string, policy AIApplySitePolicy) (time.Time, error)
	RequeueBlockedAIApplyRun(ctx context.Context, profileID, runID, runnerID string, hold AIApplyHold) (*AIApplyRun, error)
	EaseAIApplySite(ctx context.Context, siteKey string) error
	AIApplyUsageSummary(ctx context.Context, profileID string) (aiApplyUsage, error)
}

// aiApplyClaimPacing is what a paced claim enforces.
type aiApplyClaimPacing struct {
	TrialOnly     bool
	Config        AIApplyPacingConfig
	PersonalDaily int
}

// pacingCache keeps the configuration for a short while so every runner poll
// does not read it; admin saves invalidate it on this replica. The read runs
// outside the lock, which every AI Apply request on the replica takes:
// concurrent misses share one in-flight read, and generation, bumped by every
// invalidation, keeps a read that began before an admin save from being
// cached after it.
type aiApplyPacingCache struct {
	sync.Mutex
	cfg        AIApplyPacingConfig
	loaded     time.Time
	generation uint64
	inflight   *pacingLoad
	// known says cfg was read at least once, so it can stand in for a failed
	// read: the defaults would undo an admin pause.
	known bool
}

func newAIApplyPacingCache() *aiApplyPacingCache {
	return &aiApplyPacingCache{}
}

func (h *Handler) pacingCache() *aiApplyPacingCache {
	if h == nil {
		return newAIApplyPacingCache()
	}
	h.bgMu.Lock()
	defer h.bgMu.Unlock()
	if h.pacing == nil {
		h.pacing = newAIApplyPacingCache()
	}
	return h.pacing
}

// pacingLoad is one shared read of the configuration; done closes when cfg
// and err are set.
type pacingLoad struct {
	done chan struct{}
	cfg  AIApplyPacingConfig
	err  error
}

const (
	pacingCacheTTL = 30 * time.Second
	// pacingLoadTimeout bounds the shared read, which outlives any one caller.
	pacingLoadTimeout = 10 * time.Second
)

func (h *Handler) invalidateAIApplyPacing() {
	pc := h.pacingCache()
	pc.Lock()
	pc.loaded = time.Time{}
	pc.generation++
	pc.inflight = nil
	pc.Unlock()
}

// aiApplyPacing returns the pacing configuration and whether the store
// enforces it.
func (h *Handler) aiApplyPacing(ctx context.Context) (AIApplyPacingConfig, aiApplyPacingStore, bool) {
	store := h.storesView().aiApplyPacingStore
	if store == nil {
		return defaultAIApplyPacing(), nil, false
	}
	pc := h.pacingCache()
	pc.Lock()
	if !pc.loaded.IsZero() && time.Since(pc.loaded) < pacingCacheTTL {
		cfg := pc.cfg
		pc.Unlock()
		return cfg, store, true
	}
	load := pc.inflight
	if load == nil {
		load = &pacingLoad{done: make(chan struct{})}
		pc.inflight = load
		generation := pc.generation
		pc.Unlock()
		// The read is shared, so it does not end with this caller's request.
		loadAIApplyPacing(context.WithoutCancel(ctx), pc, store, load, generation)
	} else {
		pc.Unlock()
		select {
		case <-load.done:
		case <-ctx.Done():
			return pc.lastKnown(), store, true
		}
	}
	if load.err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply pacing read failed; using the last known limits", "error", load.err)
		return pc.lastKnown(), store, true
	}
	return load.cfg, store, true
}

func (pc *aiApplyPacingCache) lastKnown() AIApplyPacingConfig {
	pc.Lock()
	defer pc.Unlock()
	if pc.known {
		return pc.cfg
	}
	return defaultAIApplyPacing()
}

var errPacingLoadAborted = errors.New("AI Apply pacing read did not finish")

// loadAIApplyPacing runs one shared read and caches it unless the cache was
// invalidated (generation moved on) while it ran. Waiters are released even
// if the read panics.
func loadAIApplyPacing(ctx context.Context, pc *aiApplyPacingCache, store aiApplyPacingStore, load *pacingLoad, generation uint64) {
	load.err = errPacingLoadAborted
	defer func() {
		pc.Lock()
		if pc.inflight == load {
			pc.inflight = nil
		}
		if load.err == nil && pc.generation == generation {
			pc.cfg = load.cfg
			pc.loaded = time.Now()
			pc.known = true
		}
		pc.Unlock()
		close(load.done)
	}()
	ctx, cancel := context.WithTimeout(ctx, pacingLoadTimeout)
	defer cancel()
	load.cfg, load.err = store.LoadAIApplyPacing(ctx)
}

// AIApplyPacingView is what the candidate sees about their limits.
type AIApplyPacingView struct {
	Mode           string            `json:"mode"`
	Limits         AIApplyModeLimits `json:"limits"`
	DailyLimit     int               `json:"dailyLimit"`
	PersonalDaily  int               `json:"personalDaily,omitempty"`
	MaxDailyLimit  int               `json:"maxDailyLimit"`
	UsedToday      int               `json:"usedToday"`
	UsedThisHour   int               `json:"usedThisHour"`
	UsedTodayTotal int               `json:"usedTodayTotal"`
	NextStartAt    *time.Time        `json:"nextStartAt,omitempty"`
	NextHold       string            `json:"nextHold,omitempty"`
}

// pacingView summarizes the limits of the candidate's current mode.
func pacingView(cfg AIApplyPacingConfig, settings AIApplySettings, usage aiApplyUsage, now time.Time) AIApplyPacingView {
	mode := settings.Mode
	if mode == "" {
		mode = "manual"
	}
	l := cfg.limitsFor(mode)
	daily := l.DailyMax
	if settings.DailyLimit > 0 && settings.DailyLimit < daily {
		daily = settings.DailyLimit
	}
	v := AIApplyPacingView{
		Mode: mode, Limits: l, DailyLimit: daily, PersonalDaily: settings.DailyLimit,
		MaxDailyLimit: cfg.maxDaily(), UsedToday: usage.day[mode], UsedThisHour: usage.hour[mode],
		UsedTodayTotal: usage.dayTotal,
	}
	if hold := usage.profileHold(l, mode, settings.DailyLimit, now); hold != nil {
		until := hold.Until
		v.NextStartAt = &until
		v.NextHold = hold.Reason
	}
	return v
}
