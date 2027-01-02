package jobs

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// Admin endpoints for AI Apply pacing: the per-mode platform limits, the
// cross-customer site policy, and the employer sites resting after a CAPTCHA.

type aiApplyPacingAdminStore interface {
	LoadAIApplyPacing(ctx context.Context) (AIApplyPacingConfig, error)
	SaveAIApplyPacing(ctx context.Context, cfg AIApplyPacingConfig) error
	ListAIApplySiteCooldowns(ctx context.Context, limit int) ([]AIApplySiteCooldown, error)
	ClearAIApplySiteCooldown(ctx context.Context, siteKey string) (bool, error)
}

func (h *Handler) pacingRepo(w http.ResponseWriter, r *http.Request) (aiApplyPacingAdminStore, bool) {
	store := h.storesView().aiApplyPacingAdminStore
	ok := store != nil
	if !ok || (isDBChecked(h.repo) && !storeHasDB(h.repo)) {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return nil, false
	}
	return store, true
}

func (h *Handler) handleAdminGetAIApplyPacing(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.pacingRepo(w, r)
	if !ok {
		return
	}
	cfg, err := repo.LoadAIApplyPacing(r.Context())
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "pacing query failed")
		return
	}
	cooldowns, err := repo.ListAIApplySiteCooldowns(r.Context(), 100)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "cooldown query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"config": cfg, "defaults": defaultAIApplyPacing(), "cooldowns": cooldowns,
	})
}

// validateAIApplyPacing mirrors the CHECK constraints of migration 424.
func validateAIApplyPacing(cfg AIApplyPacingConfig) error {
	in := func(name string, v, lo, hi int) error {
		if v < lo || v > hi {
			return fmt.Errorf("%s must be between %d and %d", name, lo, hi)
		}
		return nil
	}
	for _, mode := range aiApplyModes {
		l, ok := cfg.Modes[mode]
		if !ok {
			return fmt.Errorf("limits for %s mode are missing", mode)
		}
		for _, err := range []error{
			in(mode+" dailyMax", l.DailyMax, 0, 500),
			in(mode+" hourlyMax", l.HourlyMax, 0, 120),
			in(mode+" perSiteDailyMax", l.PerSiteDailyMax, 1, 50),
			in(mode+" minGapSeconds", l.MinGapSeconds, 0, 3600),
			in(mode+" queueMax", l.QueueMax, 1, 2000),
		} {
			if err != nil {
				return err
			}
		}
	}
	s := cfg.Site
	for _, err := range []error{
		in("siteMinGapSeconds", s.SiteMinGapSeconds, 0, 3600),
		in("siteMaxRunning", s.SiteMaxRunning, 1, 500),
		in("providerMaxRunning", s.ProviderMaxRunning, 1, 5000),
		in("captchaCooldownMins", s.CaptchaCooldownMins, 1, 1440),
		in("maxCooldownMins", s.MaxCooldownMins, 1, 10080),
	} {
		if err != nil {
			return err
		}
	}
	if s.MaxCooldownMins < s.CaptchaCooldownMins {
		return fmt.Errorf("maxCooldownMins must be at least captchaCooldownMins")
	}
	return nil
}

func (h *Handler) handleAdminPutAIApplyPacing(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.pacingRepo(w, r)
	if !ok {
		return
	}
	var body AIApplyPacingConfig
	if !decodeJSONBody(w, r, &body) {
		return
	}
	for mode, l := range body.Modes {
		l.Mode = mode
		body.Modes[mode] = l
	}
	if err := validateAIApplyPacing(body); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	if err := repo.SaveAIApplyPacing(r.Context(), body); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "pacing save failed")
		return
	}
	h.invalidateAIApplyPacing()
	h.handleAdminGetAIApplyPacing(w, r)
}

func (h *Handler) handleAdminClearAIApplyCooldown(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.pacingRepo(w, r)
	if !ok {
		return
	}
	var body struct {
		SiteKey string `json:"siteKey"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	key := strings.TrimSpace(body.SiteKey)
	if key == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "siteKey required")
		return
	}
	found, err := repo.ClearAIApplySiteCooldown(r.Context(), key)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "cooldown clear failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "site not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"cleared": key})
}
