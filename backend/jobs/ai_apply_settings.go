package jobs

import (
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// handleAIApplyOverview is everything the AI Apply page shows in one call.
func (h *Handler) handleAIApplyOverview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	vault, identity := h.buildPortalIdentity(ctx, p.ID, p.DisplayName, p.Email)
	settings, err := store.GetAIApplySettings(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "settings query failed")
		return
	}
	if err := h.releaseExpiredAIApplyRuns(ctx, store, p.ID); err != nil {
		slog.WarnContext(r.Context(), "jobs: AI Apply lease release failed", "profile", p.ID, "error", err)
	}
	runs, err := store.ListAIApplyRuns(ctx, p.ID, aiApplyListLimit)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "runs query failed")
		return
	}
	counts, err := store.CountAIApplyRuns(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "runs query failed")
		return
	}
	accounts, err := store.ListSiteAccounts(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "accounts query failed")
		return
	}
	runner := h.extensionRunner(ctx, p.ID)
	var availableBalance *int
	var credits *creditSnapshot
	if snapshot, err := h.profileCredits(ctx, p); err != nil {
		slog.WarnContext(r.Context(), "jobs: AI Apply credit balance failed", "profile", p.ID, "error", err)
	} else {
		balance := snapshot.available()
		availableBalance, credits = &balance, &snapshot
	}
	entitled := h.hasEntitlement(ctx, p, entitlement.FlagAutoApply)
	trial := h.usesAIApplyTrial(ctx, p)
	creditDetails := map[string]any{"balance": availableBalance, "trial": trial, "monthly": nil}
	if credits != nil {
		creditDetails["reserved"] = credits.reserved
	}
	if trial {
		creditDetails["trialLimit"] = aiApplyTrialLimit
	} else {
		creditDetails["monthly"] = h.monthlyApplyCredits(ctx, p)
	}
	var pacing *AIApplyPacingView
	if cfg, pacedStore, paced := h.aiApplyPacing(ctx); paced {
		if usage, err := pacedStore.AIApplyUsageSummary(ctx, p.ID); err == nil {
			view := pacingView(cfg, settings, usage, time.Now())
			pacing = &view
		} else {
			slog.WarnContext(r.Context(), "jobs: AI Apply usage summary failed", "profile", p.ID, "error", err)
		}
	}
	aiAvailable := h.aiApplyAIClient(ctx, p) != nil
	readiness := h.buildAIApplyReadiness(ctx, p.ID, &vault, identity, runner, credits, aiAvailable)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"pacing":       pacing,
		"settings":     settings,
		"termsVersion": aiApplyTermsVersion,
		"identity":     identity,
		"runner":       runner,
		"counts":       counts,
		"runs":         runs,
		"accounts":     accounts,
		"credits":      creditDetails,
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
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, entitlement.FlagAutoApply); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", fmt.Sprintf("autoThreshold must be between %d and %d", minAutoThreshold, maxAutoThreshold))
		return
	}
	if body.ReviewQueueCap != nil && (*body.ReviewQueueCap < minReviewQueueCap || *body.ReviewQueueCap > maxReviewQueueCap) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", fmt.Sprintf("reviewQueueCap must be between %d and %d", minReviewQueueCap, maxReviewQueueCap))
		return
	}
	if body.DailyLimit != nil && (*body.DailyLimit < 0 || *body.DailyLimit > maxPersonalDailyLimit) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", fmt.Sprintf("dailyLimit must be between 0 (platform limit) and %d", maxPersonalDailyLimit))
		return
	}
	if body.ReapplyCooldownDays != nil && (*body.ReapplyCooldownDays < 0 || *body.ReapplyCooldownDays > maxReapplyCooldownDays) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", fmt.Sprintf("reapplyCooldownDays must be between 0 (off) and %d", maxReapplyCooldownDays))
		return
	}
	current, err := store.GetAIApplySettings(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "settings query failed")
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
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "mode must be manual, auto, or hybrid")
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
	actor := aiApplyConsentActor(h.impersonating(ctx))
	var saved AIApplySettings
	if atomicStore, ok := store.(aiApplySettingsAndConsentStore); ok {
		needConsent := current.Enabled && !(wasEnabled && current.Consent != nil &&
			current.Consent.Version == aiApplyTermsVersion &&
			(current.Consent.Actor == aiApplyConsentSelf || actor == aiApplyConsentAdmin))
		saved, err = atomicStore.SaveAIApplySettingsWithConsent(ctx, p.ID, current, needConsent, aiApplyTermsVersion, actor)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "settings save failed")
			return
		}
	} else {
		if err := recordAIApplyConsent(ctx, store, p.ID, wasEnabled, &current, actor); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "consent record failed")
			return
		}
		saved, err = store.UpsertAIApplySettings(ctx, p.ID, current)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "settings save failed")
			return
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
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid account id")
		return
	}
	if !h.takePasswordReveal(w, r, p.ID) {
		return
	}
	account, err := store.GetSiteAccount(ctx, p.ID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "account query failed")
		return
	}
	if account == nil {
		auditPasswordReveal(ctx, p.ID, "", false, "not-found")
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	plain, err := h.siteAccountPassword(p.ID, account)
	if err != nil {
		auditPasswordReveal(ctx, p.ID, account.SiteKey, false, "unavailable")
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "password unavailable")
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
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid account id")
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
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "provide password, username, siteLabel, or loginUrl")
		return
	}
	if body.Password != nil {
		if utf8.RuneCountInString(*body.Password) < 6 || len(*body.Password) > 200 {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "password must be 6–200 characters")
			return
		}
	}
	account, err := store.GetSiteAccount(ctx, p.ID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "account query failed")
		return
	}
	if account == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	var enc []byte
	if body.Password != nil {
		enc, err = sharedcrypto.EncryptSecretScoped(*body.Password, AIApplySiteAccountScope(p.ID, account.SiteKey))
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "secure storage unavailable")
			return
		}
	}
	username := account.Username
	if body.Username != nil {
		trimmed := clampLen(strings.TrimSpace(*body.Username), 160)
		if trimmed == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "username cannot be empty")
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
		raw := strings.TrimSpace(*body.LoginURL)
		if raw == "" {
			loginURL = ""
		} else {
			safe := safeApplyURL(raw)
			if safe == "" {
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "loginUrl must be a valid public https URL")
				return
			}
			loginURL = stripQuery(safe)
		}
	}
	saved, err := store.UpsertSiteAccount(ctx, p.ID, SiteAccountInput{
		SiteKey: account.SiteKey, SiteLabel: siteLabel, LoginURL: loginURL,
		Username: username, LoginEmail: account.LoginEmail, PasswordEnc: enc,
		Status: account.Status, CreatedBy: account.CreatedBy,
	})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "account save failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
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
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid account id")
		return
	}
	deleted, err := store.DeleteSiteAccount(ctx, p.ID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
