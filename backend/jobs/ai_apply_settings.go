package jobs

import (
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// handleAIApplyOverview is everything the AI Apply page shows in one call.
func (h *Handler) handleAIApplyOverview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.aiApplyStore(w)
	if !ok {
		return
	}
	vault, err := h.ensureApplyInbox(ctx, p.ID)
	if err != nil {
		slog.Warn("jobs: AI Apply inbox unavailable", "profile", p.ID, "error", err)
		if existing, readErr := h.repo.GetApplicantProfile(ctx, p.ID); readErr == nil && existing != nil {
			vault = *existing
		}
	}
	settings, err := store.GetAIApplySettings(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "settings query failed")
		return
	}
	if err := h.releaseExpiredAIApplyRuns(ctx, store, p.ID); err != nil {
		slog.Warn("jobs: AI Apply lease release failed", "profile", p.ID, "error", err)
	}
	runs, err := store.ListAIApplyRuns(ctx, p.ID, aiApplyListLimit)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "runs query failed")
		return
	}
	counts, err := store.CountAIApplyRuns(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "runs query failed")
		return
	}
	accounts, err := store.ListSiteAccounts(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "accounts query failed")
		return
	}
	siteUsername := ""
	hasCustomPassword, sharedPasswordWeak := false, false
	var passwordSetAt *time.Time
	if credStore, ok := h.aiApplyCredentialsStore(); ok {
		if rec, cerr := credStore.GetAIApplyCredentials(ctx, p.ID); cerr == nil {
			siteUsername = rec.Username
			hasCustomPassword = len(rec.PasswordEnc) > 0
			sharedPasswordWeak = storedSharedPasswordWeak(p.ID, rec.PasswordEnc)
			passwordSetAt = rec.PasswordSetAt
		}
	}
	if siteUsername == "" {
		generated, gerr := h.aiApplySiteUsername(ctx, store, p.ID, firstNonBlank(vault.FullName, p.DisplayName))
		if gerr != nil {
			slog.Warn("jobs: AI Apply site username unavailable", "profile", p.ID, "error", gerr)
		} else {
			siteUsername = generated
		}
	}
	health := h.currentApplyInboxHealth(ctx, &vault, p.Email)
	identity := aiApplyIdentity{
		Email:              vault.ApplyInboxAddress,
		Username:           siteUsername,
		InboxStatus:        health.Status,
		SecretsReady:       sharedcrypto.SecretsEncryptionConfigured(),
		HasCustomPassword:  hasCustomPassword,
		PasswordSetAt:      passwordSetAt,
		SharedPasswordWeak: sharedPasswordWeak,
	}
	if p.Email != "" {
		identity.ForwardsTo = p.Email
	}
	runner := h.extensionRunner(ctx, p.ID)
	balance, err := h.availableCredits(ctx, p)
	var availableBalance *int
	if err != nil {
		slog.Warn("jobs: AI Apply credit balance failed", "profile", p.ID, "error", err)
	} else {
		availableBalance = &balance
	}
	entitled := h.hasEntitlement(ctx, p, entitlement.FlagAutoApply)
	var pacing *AIApplyPacingView
	if cfg, pacedStore, paced := h.aiApplyPacing(ctx); paced {
		if usage, err := pacedStore.AIApplyUsageSummary(ctx, p.ID); err == nil {
			view := pacingView(cfg, settings, usage, time.Now())
			pacing = &view
		} else {
			slog.Warn("jobs: AI Apply usage summary failed", "profile", p.ID, "error", err)
		}
	}
	aiAvailable := h.aiApplyAIClient(ctx, p) != nil
	readiness := h.buildAIApplyReadiness(ctx, p.ID, &vault, identity, runner, availableBalance, aiAvailable)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"pacing":       pacing,
		"settings":     settings,
		"termsVersion": aiApplyTermsVersion,
		"identity":     identity,
		"runner":       runner,
		"counts":       counts,
		"runs":         runs,
		"accounts":     accounts,
		"credits":      map[string]any{"balance": availableBalance, "monthly": h.monthlyApplyCredits(ctx, p)},
		"entitled":     entitled,
		"accountSites": accountATSList(),
		// Whether AI can draft answers right now; without it runs use saved
		// answers and templates and pause on the rest.
		"aiAvailable": aiAvailable,
		"readiness":   readiness,
	})
}

func accountATSList() []string {
	out := make([]string, 0, len(accountATS))
	for provider := range accountATS {
		out = append(out, atsLabels[provider])
	}
	sort.Strings(out)
	return out
}

func (h *Handler) handlePutAIApplySettings(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	store, ok := h.aiApplyStore(w)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	var body struct {
		Enabled                *bool   `json:"enabled"`
		Mode                   *string `json:"mode"`
		AcceptRequiredConsents *bool   `json:"acceptRequiredConsents"`
		AutoThreshold          *int    `json:"autoThreshold"`
		ReviewQueueCap         *int    `json:"reviewQueueCap"`
		AutoTailor             *bool   `json:"autoTailor"`
		DailyLimit             *int    `json:"dailyLimit"`
		ReapplyCooldownDays    *int    `json:"reapplyCooldownDays"`
		ReviewBeforeSubmit     *bool   `json:"reviewBeforeSubmit"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.AutoThreshold != nil && (*body.AutoThreshold < minAutoThreshold || *body.AutoThreshold > maxAutoThreshold) {
		httputil.WriteErr(w, http.StatusBadRequest, fmt.Sprintf("autoThreshold must be between %d and %d", minAutoThreshold, maxAutoThreshold))
		return
	}
	if body.ReviewQueueCap != nil && (*body.ReviewQueueCap < minReviewQueueCap || *body.ReviewQueueCap > maxReviewQueueCap) {
		httputil.WriteErr(w, http.StatusBadRequest, fmt.Sprintf("reviewQueueCap must be between %d and %d", minReviewQueueCap, maxReviewQueueCap))
		return
	}
	if body.DailyLimit != nil && (*body.DailyLimit < 0 || *body.DailyLimit > maxPersonalDailyLimit) {
		httputil.WriteErr(w, http.StatusBadRequest, fmt.Sprintf("dailyLimit must be between 0 (platform limit) and %d", maxPersonalDailyLimit))
		return
	}
	if body.ReapplyCooldownDays != nil && (*body.ReapplyCooldownDays < 0 || *body.ReapplyCooldownDays > maxReapplyCooldownDays) {
		httputil.WriteErr(w, http.StatusBadRequest, fmt.Sprintf("reapplyCooldownDays must be between 0 (off) and %d", maxReapplyCooldownDays))
		return
	}
	current, err := store.GetAIApplySettings(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "settings query failed")
		return
	}
	wasEnabled := current.Enabled
	if body.Enabled != nil {
		current.Enabled = *body.Enabled
	}
	if body.ReviewBeforeSubmit != nil {
		current.ReviewBeforeSubmit = *body.ReviewBeforeSubmit
	}
	if body.Mode != nil {
		mode := strings.TrimSpace(*body.Mode)
		if mode != "manual" && mode != "auto" && mode != "hybrid" {
			httputil.WriteErr(w, http.StatusBadRequest, "mode must be manual, auto, or hybrid")
			return
		}
		current.Mode = mode
	}
	if body.AcceptRequiredConsents != nil {
		current.AcceptRequiredConsents = *body.AcceptRequiredConsents
	}
	if body.AutoThreshold != nil {
		current.AutoThreshold = *body.AutoThreshold
	}
	if body.ReviewQueueCap != nil {
		current.ReviewQueueCap = *body.ReviewQueueCap
	}
	if body.AutoTailor != nil {
		current.AutoTailor = *body.AutoTailor
	}
	if body.DailyLimit != nil {
		current.DailyLimit = *body.DailyLimit
	}
	if body.ReapplyCooldownDays != nil {
		current.ReapplyCooldownDays = *body.ReapplyCooldownDays
	}
	if err := recordAIApplyConsent(ctx, store, p.ID, wasEnabled, &current, aiApplyConsentActor(h.impersonating(ctx))); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "consent record failed")
		return
	}
	saved, err := store.UpsertAIApplySettings(ctx, p.ID, current)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "settings save failed")
		return
	}
	// Automatic or hybrid mode rides the matching pass, which only scans profiles with
	// recommendations on — switching to auto or hybrid turns them on. Only that
	// field is written, so a preferences save in flight is not undone.
	if (saved.Mode == "auto" || saved.Mode == "hybrid") && saved.Enabled {
		prefs, err := h.repo.GetApplyPreferences(ctx, p.ID)
		if err == nil && !prefs.AutopilotEnabled {
			if _, err := h.patchApplyPreferences(ctx, p.ID, ApplyPreferences{AutopilotEnabled: true}, []string{"autopilotEnabled"}); err != nil {
				slog.Warn("jobs: AI Apply could not enable recommendations", "profile", p.ID, "error", err)
			} else {
				if runStore, ok := h.repo.(autopilotRunStore); ok {
					if perr := runStore.SetAutopilotRunPaused(ctx, p.ID, false); perr != nil {
						slog.Warn("jobs: AI Apply could not clear autopilot pause", "profile", p.ID, "error", perr)
					}
				}
			}
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"settings": saved})
}

// handleRevealSiteAccountPassword returns one saved employer-site password;
// reveals are audited and rate-limited.
func (h *Handler) handleRevealSiteAccountPassword(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	store, ok := h.aiApplyStore(w)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid account id")
		return
	}
	if !takePasswordReveal(w, r, p.ID) {
		return
	}
	account, err := store.GetSiteAccount(ctx, p.ID, id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "account query failed")
		return
	}
	if account == nil {
		auditPasswordReveal(ctx, p.ID, "", false, "not-found")
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	plain, err := h.siteAccountPassword(p.ID, account)
	if err != nil {
		auditPasswordReveal(ctx, p.ID, account.SiteKey, false, "unavailable")
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "password unavailable")
		return
	}
	auditPasswordReveal(ctx, p.ID, account.SiteKey, true, "")
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"password": plain})
}

// handleUpdateSiteAccount stores a password the candidate changed on the
// employer's site, so AI Apply keeps signing in.
func (h *Handler) handleUpdateSiteAccount(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	store, ok := h.aiApplyStore(w)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid account id")
		return
	}
	var body struct {
		Password  *string `json:"password"`
		Username  *string `json:"username"`
		SiteLabel *string `json:"siteLabel"`
		LoginURL  *string `json:"loginUrl"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.Password == nil && body.Username == nil && body.SiteLabel == nil && body.LoginURL == nil {
		httputil.WriteErr(w, http.StatusBadRequest, "provide password, username, siteLabel, or loginUrl")
		return
	}
	if body.Password != nil {
		if l := len(*body.Password); l < 6 || l > 200 {
			httputil.WriteErr(w, http.StatusBadRequest, "password must be 6–200 characters")
			return
		}
	}
	account, err := store.GetSiteAccount(ctx, p.ID, id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "account query failed")
		return
	}
	if account == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	var enc []byte
	if body.Password != nil {
		enc, err = sharedcrypto.EncryptSecretScoped(*body.Password, AIApplySiteAccountScope(p.ID, account.SiteKey))
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusServiceUnavailable, "secure storage unavailable")
			return
		}
	}
	username := account.Username
	if body.Username != nil {
		trimmed := clampLen(strings.TrimSpace(*body.Username), 160)
		if trimmed == "" {
			httputil.WriteErr(w, http.StatusBadRequest, "username cannot be empty")
			return
		}
		username = trimmed
	}
	siteLabel := account.SiteLabel
	if body.SiteLabel != nil {
		siteLabel = clampLen(strings.TrimSpace(*body.SiteLabel), 200)
	}
	loginURL := account.LoginURL
	if body.LoginURL != nil {
		loginURL = stripQuery(safeApplyURL(*body.LoginURL))
	}
	saved, err := store.UpsertSiteAccount(ctx, p.ID, SiteAccountInput{
		SiteKey: account.SiteKey, SiteLabel: siteLabel, LoginURL: loginURL,
		Username: username, LoginEmail: account.LoginEmail, PasswordEnc: enc,
		Status: account.Status, CreatedBy: account.CreatedBy,
	})
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "account save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"account": saved})
}

func (h *Handler) handleDeleteSiteAccount(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	store, ok := h.aiApplyStore(w)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid account id")
		return
	}
	deleted, err := store.DeleteSiteAccount(ctx, p.ID, id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
