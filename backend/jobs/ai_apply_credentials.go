package jobs

import (
	"context"
	"encoding/base64"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// AIApplyCredentialsRecord stores the candidate's shared employer-portal
// username and optional envelope-encrypted password from
// jobs.jobtrace_ai_apply_settings.
type AIApplyCredentialsRecord struct {
	Username      string
	PasswordEnc   []byte
	PasswordSetAt *time.Time
}

// aiApplyCredentialsStore is an optional interface implemented by *Repository
// so handler test doubles do not need to implement it unless exercising
// credential flows.
type aiApplyCredentialsStore interface {
	GetAIApplyCredentials(ctx context.Context, profileID string) (AIApplyCredentialsRecord, error)
	UpsertAIApplyCredentials(ctx context.Context, profileID string, username *string, passwordEnc []byte, clearPassword bool) error
	CancelOpenAIApplyRuns(ctx context.Context, profileID, reason string) (int, error)
}

func (h *Handler) aiApplyCredentialsStore() (aiApplyCredentialsStore, bool) {
	store := h.storesView().aiApplyCredentialsStore
	ok := store != nil
	return store, ok
}

// validateSiteUsername enforces the migration 457 rule: 3..80 printable ASCII
// characters with no whitespace.
func validateSiteUsername(raw string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) < 3 || len(trimmed) > 80 {
		return "", false
	}
	for _, r := range trimmed {
		if r < 0x21 || r > 0x7e || unicode.IsSpace(r) {
			return "", false
		}
	}
	return trimmed, true
}

func (h *Handler) defaultSitePassword(ctx context.Context, profileID string) (string, bool, error) {
	credStore, ok := h.aiApplyCredentialsStore()
	if !ok {
		return "", false, nil
	}
	rec, err := credStore.GetAIApplyCredentials(ctx, profileID)
	if err != nil {
		return "", false, err
	}
	if len(rec.PasswordEnc) == 0 {
		return "", false, nil
	}
	plain, err := sharedcrypto.DecryptSecretScoped(rec.PasswordEnc, AIApplySitePasswordScope(profileID))
	if err != nil || plain == "" {
		return "", false, err
	}
	return plain, true, nil
}

// signupPasswordForRun returns the password + run-scoped ref AI Apply will
// type on a new employer portal sign-up. When the candidate has configured a
// shared default password that meets sharedPasswordProblem, that password is
// used first and a strong random fallback password + ref are also minted so
// the runner can recover if a specific site rejects the shared password's
// character policy. A weak saved one is skipped for a per-site password.
func (h *Handler) signupPasswordForRun(ctx context.Context, profileID, runID string) (plain, refB64, fallbackPlain, fallbackRefB64 string, err error) {
	if !sharedcrypto.SecretsEncryptionConfigured() {
		return "", "", "", "", errSecretsUnavailable
	}
	customPlain, hasCustom, derr := h.defaultSitePassword(ctx, profileID)
	if derr == nil && hasCustom && customPlain != "" && sharedPasswordProblem(customPlain) == "" {
		ref, rerr := sharedcrypto.EncryptSecretScoped(customPlain, aiApplySignupScope(profileID, runID))
		if rerr != nil {
			return "", "", "", "", rerr
		}
		fbPlain, fbRef, fberr := newSitePassword(profileID, runID)
		if fberr == nil {
			return customPlain, base64.StdEncoding.EncodeToString(ref), fbPlain, base64.StdEncoding.EncodeToString(fbRef), nil
		}
		return customPlain, base64.StdEncoding.EncodeToString(ref), "", "", nil
	}
	p, r, err := newSitePassword(profileID, runID)
	if err != nil {
		return "", "", "", "", err
	}
	return p, base64.StdEncoding.EncodeToString(r), "", "", nil
}

// handlePutAIApplyCredentials updates the candidate's shared employer-portal
// username and/or password used by AI Apply across employer portals.
func (h *Handler) handlePutAIApplyCredentials(w http.ResponseWriter, r *http.Request) {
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
	credStore, ok := h.aiApplyCredentialsStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "credential storage unavailable")
		return
	}
	var body struct {
		Username      *string `json:"username"`
		Password      *string `json:"password"`
		ClearPassword bool    `json:"clearPassword"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.Username == nil && body.Password == nil && !body.ClearPassword {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "provide username, password, or clearPassword")
		return
	}
	var cleanUsername *string
	if body.Username != nil {
		u, valid := validateSiteUsername(*body.Username)
		if !valid {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "username must be 3–80 non-space characters")
			return
		}
		cleanUsername = &u
	}
	var passwordEnc []byte
	if body.Password != nil && !body.ClearPassword {
		pw := *body.Password
		if problem := sharedPasswordProblem(pw); problem != "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", problem)
			return
		}
		if !sharedcrypto.SecretsEncryptionConfigured() {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "secure storage unavailable")
			return
		}
		enc, err := sharedcrypto.EncryptSecretScoped(pw, AIApplySitePasswordScope(p.ID))
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "secure storage unavailable")
			return
		}
		passwordEnc = enc
	}
	if err := credStore.UpsertAIApplyCredentials(ctx, p.ID, cleanUsername, passwordEnc, body.ClearPassword); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "credentials save failed")
		return
	}
	vault, err := h.ensureApplyInbox(ctx, p.ID)
	if err != nil {
		writeApplyInboxErr(w, err, "apply inbox unavailable")
		return
	}
	rec, err := credStore.GetAIApplyCredentials(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "credentials query failed")
		return
	}
	username := rec.Username
	if username == "" {
		username, _ = h.aiApplySiteUsername(ctx, store, p.ID, firstNonBlank(vault.FullName, p.DisplayName))
	}
	health := h.currentApplyInboxHealth(ctx, &vault, p.Email)
	identity := aiApplyIdentity{
		Email:              vault.ApplyInboxAddress,
		Username:           username,
		InboxStatus:        health.Status,
		SecretsReady:       sharedcrypto.SecretsEncryptionConfigured(),
		HasCustomPassword:  len(rec.PasswordEnc) > 0,
		PasswordSetAt:      rec.PasswordSetAt,
		SharedPasswordWeak: storedSharedPasswordWeak(p.ID, rec.PasswordEnc),
	}
	if p.Email != "" {
		identity.ForwardsTo = p.Email
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"identity": identity})
}

// handleRevealAIApplyDefaultPassword returns the candidate's saved shared
// portal password on explicit request; reveals are audited and rate-limited.
func (h *Handler) handleRevealAIApplyDefaultPassword(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) || !h.takePasswordReveal(w, r, p.ID) {
		return
	}
	plain, found, err := h.defaultSitePassword(ctx, p.ID)
	if err != nil {
		auditPasswordReveal(ctx, p.ID, aiApplySharedPasswordSiteKey, false, "unavailable")
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "password unavailable")
		return
	}
	if !found {
		auditPasswordReveal(ctx, p.ID, aiApplySharedPasswordSiteKey, false, "not-found")
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "no shared portal password configured")
		return
	}
	auditPasswordReveal(ctx, p.ID, aiApplySharedPasswordSiteKey, true, "")
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"password": plain})
}

// handleCreateSiteAccount lets a candidate pre-save or override credentials for
// a specific employer portal (for example, an existing Workday or iCIMS login)
// before AI Apply visits that site or after manual sign-up.
func (h *Handler) handleCreateSiteAccount(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	h.createSiteAccountForProfile(w, r, p.ID, false)
}

func validSiteAccountKey(key string) bool {
	if len(key) == 0 || len(key) > 300 || strings.HasPrefix(key, "/") || strings.HasPrefix(key, "\\") {
		return false
	}
	for _, r := range key {
		if unicode.IsSpace(r) || unicode.IsControl(r) || r > 0x7e {
			return false
		}
		isAlnum := (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')
		if !isAlnum && !strings.ContainsRune(".:_/@+-", r) {
			return false
		}
	}
	return true
}

func (h *Handler) createSiteAccountForProfile(w http.ResponseWriter, r *http.Request, profileID string, requireVaultForShared bool) {
	ctx := r.Context()
	store, ok := h.aiApplyStore(w)
	if !ok {
		return
	}
	var body struct {
		SiteKey           string `json:"siteKey"`
		SiteLabel         string `json:"siteLabel"`
		LoginURL          string `json:"loginUrl"`
		Username          string `json:"username"`
		LoginEmail        string `json:"loginEmail"`
		Password          string `json:"password"`
		UseSharedPassword bool   `json:"useSharedPassword"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.UseSharedPassword && requireVaultForShared {
		writeInsufficientScope(w, scopeVaultRead)
		return
	}
	loginURL := stripQuery(safeApplyURL(body.LoginURL))
	siteKey := strings.TrimSpace(body.SiteKey)
	if siteKey == "" && loginURL != "" {
		ats := detectApplyATS(loginURL, "")
		siteKey = aiApplySiteKey(loginURL, ats)
	}
	if siteKey == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "provide a valid portal loginUrl or siteKey")
		return
	}
	if strings.EqualFold(siteKey, aiApplySharedPasswordSiteKey) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "reserved siteKey")
		return
	}
	if !validSiteAccountKey(siteKey) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid siteKey format")
		return
	}
	username := clampLen(strings.TrimSpace(body.Username), 160)
	if username == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "username or email required")
		return
	}
	if !sharedcrypto.SecretsEncryptionConfigured() {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "secure storage unavailable")
		return
	}
	password := body.Password
	if password == "" && body.UseSharedPassword {
		sharedPlain, found, derr := h.defaultSitePassword(ctx, profileID)
		if derr != nil {
			httputil.LogAndWriteErrForRequest(w, r, derr, http.StatusInternalServerError, "shared password unavailable")
			return
		}
		if !found || sharedPlain == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "no shared portal password configured")
			return
		}
		if problem := sharedPasswordProblem(sharedPlain); problem != "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", problem)
			return
		}
		password = sharedPlain
	}
	if utf8.RuneCountInString(password) < 6 || len(password) > 200 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "password must be 6–200 characters")
		return
	}
	enc, err := sharedcrypto.EncryptSecretScoped(password, AIApplySiteAccountScope(profileID, siteKey))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "secure storage unavailable")
		return
	}
	siteLabel := clampLen(strings.TrimSpace(body.SiteLabel), 200)
	if siteLabel == "" {
		siteLabel = runnerSiteLabel(&AIApplyRun{SiteKey: siteKey}, siteKey)
	}
	loginEmail := clampLen(strings.TrimSpace(body.LoginEmail), 160)
	if loginEmail == "" && strings.Contains(username, "@") {
		loginEmail = username
	}
	if loginEmail == "" {
		if vault, verr := h.ensureApplyInbox(ctx, profileID); verr != nil {
			slog.WarnContext(r.Context(), "jobs: apply inbox lookup failed while creating site account", "profile", profileID, "error", verr)
		} else {
			loginEmail = vault.ApplyInboxAddress
		}
	}
	saved, err := store.UpsertSiteAccount(ctx, profileID, SiteAccountInput{
		SiteKey:     siteKey,
		SiteLabel:   siteLabel,
		LoginURL:    loginURL,
		Username:    username,
		LoginEmail:  loginEmail,
		PasswordEnc: enc,
		Status:      "verified",
		CreatedBy:   "user",
	})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "account save failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"account": saved})
}
