package jobs

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// buildPortalIdentity builds the candidate's centralized employer-portal
// identity (apply-inbox email, stable portal username, inbox health, and
// shared-password status) without loading AI Apply runs, credits, or pacing.
func (h *Handler) buildPortalIdentity(ctx context.Context, profileID, displayName, accountEmail string) (ApplicantProfile, aiApplyIdentity) {
	vault, err := h.ensureApplyInbox(ctx, profileID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: portal identity inbox unavailable", "profile", profileID, "error", err)
		if existing, readErr := h.repo.GetApplicantProfile(ctx, profileID); readErr != nil {
			slog.WarnContext(ctx, "jobs: portal identity profile fallback failed", "profile", profileID, "error", readErr)
		} else if existing != nil {
			vault = *existing
		}
	}
	siteUsername := ""
	hasCustomPassword, sharedPasswordWeak := false, false
	var passwordSetAt *time.Time
	if credStore, ok := h.aiApplyCredentialsStore(); ok {
		if rec, cerr := credStore.GetAIApplyCredentials(ctx, profileID); cerr != nil {
			slog.WarnContext(ctx, "jobs: portal identity credentials lookup failed", "profile", profileID, "error", cerr)
		} else {
			siteUsername = rec.Username
			hasCustomPassword = len(rec.PasswordEnc) > 0
			sharedPasswordWeak = storedSharedPasswordWeak(profileID, rec.PasswordEnc)
			passwordSetAt = rec.PasswordSetAt
		}
	}
	if siteUsername == "" {
		if store := h.storesView().aiApplyStore; store != nil {
			if generated, gerr := h.aiApplySiteUsername(ctx, store, profileID, firstNonBlank(vault.FullName, displayName)); gerr != nil {
				slog.WarnContext(ctx, "jobs: portal identity site username unavailable", "profile", profileID, "error", gerr)
			} else {
				siteUsername = generated
			}
		}
	}
	health := h.currentApplyInboxHealth(ctx, &vault, accountEmail)
	identity := aiApplyIdentity{
		Email:              vault.ApplyInboxAddress,
		Username:           siteUsername,
		InboxStatus:        health.Status,
		SecretsReady:       sharedcrypto.SecretsEncryptionConfigured(),
		HasCustomPassword:  hasCustomPassword,
		PasswordSetAt:      passwordSetAt,
		SharedPasswordWeak: sharedPasswordWeak,
	}
	if strings.TrimSpace(accountEmail) != "" {
		identity.ForwardsTo = accountEmail
	}
	return vault, identity
}

// siteAccountEmployerKey strips a trailing " (ATS)" label suffix and normalizes
// the employer name so "Acme (Workday)" matches company "Acme" exactly.
func siteAccountEmployerKey(label string) string {
	trimmed := strings.TrimSpace(label)
	if idx := strings.LastIndex(trimmed, " ("); idx > 0 && strings.HasSuffix(trimmed, ")") {
		trimmed = strings.TrimSpace(trimmed[:idx])
	}
	return normalizeEmployerKey(trimmed)
}

func matchSiteAccountByCompany(accounts []SiteAccount, company string) *SiteAccount {
	needle := normalizeEmployerKey(company)
	if utf8.RuneCountInString(needle) < 3 {
		return nil
	}
	var wordMatch *SiteAccount
	var subMatch *SiteAccount
	for i := range accounts {
		label := accounts[i].SiteLabel
		labelKey := siteAccountEmployerKey(label)
		if labelKey != "" && labelKey == needle {
			return &accounts[i]
		}
		if wordMatch == nil && labelKey != "" && strings.Contains(" "+labelKey+" ", " "+needle+" ") {
			wordMatch = &accounts[i]
			continue
		}
		if subMatch == nil && strings.Contains(strings.ToLower(label), needle) {
			subMatch = &accounts[i]
		}
	}
	if wordMatch != nil {
		return wordMatch
	}
	return subMatch
}

// findSiteAccountForPortal resolves the saved employer-portal login for a
// portal URL/siteKey, falling back to an application's AI Apply run and then
// to an employer-name match in SiteLabel when redirected to another host.
func (h *Handler) findSiteAccountForPortal(ctx context.Context, profileID, siteKey, appID, company string) (string, *SiteAccount) {
	resolved, acct, _, _ := h.findSiteAccountForPortalWithList(ctx, profileID, siteKey, appID, company)
	return resolved, acct
}

func (h *Handler) findSiteAccountForPortalWithList(ctx context.Context, profileID, siteKey, appID, company string) (string, *SiteAccount, []SiteAccount, bool) {
	store := h.storesView().aiApplyStore
	ok := store != nil
	if !ok {
		return siteKey, nil, nil, false
	}
	var portalAccount *SiteAccount
	if siteKey != "" {
		if acct, aerr := store.GetSiteAccountByKey(ctx, profileID, siteKey); aerr != nil {
			slog.WarnContext(ctx, "jobs: site account lookup by key failed", "profile", profileID, "siteKey", siteKey, "error", aerr)
		} else if acct != nil {
			portalAccount = acct
		}
	}
	if portalAccount == nil && appID != "" {
		if run, rerr := store.GetOpenAIApplyRunForApplication(ctx, profileID, appID); rerr != nil {
			slog.WarnContext(ctx, "jobs: open AI Apply run lookup failed", "profile", profileID, "application", appID, "error", rerr)
		} else if run != nil && run.SiteKey != "" {
			siteKey = run.SiteKey
			if acct, aerr := store.GetSiteAccountByKey(ctx, profileID, run.SiteKey); aerr != nil {
				slog.WarnContext(ctx, "jobs: site account lookup by run key failed", "profile", profileID, "siteKey", run.SiteKey, "error", aerr)
			} else if acct != nil {
				portalAccount = acct
			}
		}
	}
	if portalAccount == nil && strings.TrimSpace(company) != "" {
		all, lerr := store.ListSiteAccounts(ctx, profileID)
		if lerr != nil {
			slog.WarnContext(ctx, "jobs: site account list failed", "profile", profileID, "error", lerr)
			return siteKey, nil, nil, false
		}
		if matched := matchSiteAccountByCompany(all, company); matched != nil {
			portalAccount = matched
			if siteKey == "" {
				siteKey = matched.SiteKey
			}
		}
		return siteKey, portalAccount, all, true
	}
	return siteKey, portalAccount, nil, false
}

// handleGetPortalIdentity returns the signed-in candidate's centralized apply
// email, portal username, shared-password status, and saved site accounts.
// Available to every signed-in account regardless of AI Apply entitlement.
func (h *Handler) handleGetPortalIdentity(w http.ResponseWriter, r *http.Request) {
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
	_, identity := h.buildPortalIdentity(ctx, p.ID, p.DisplayName, p.Email)
	accounts, err := store.ListSiteAccounts(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "accounts query failed")
		return
	}
	if accounts == nil {
		accounts = []SiteAccount{}
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"identity":     identity,
		"accounts":     accounts,
		"accountSites": accountATSList(),
	})
}
