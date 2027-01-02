package jobs

import (
	"log/slog"
	"net/http"
	"slices"
	"strings"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const (
	defaultExtensionInboxLimit = 20
	maxExtensionInboxLimit     = 50
)

// handleExtensionCredentials returns the candidate's centralized LinearJob
// apply email, portal username, shared-password status, and matching site
// account metadata (never a password) for the active browser tab or tracked
// application.
func (h *Handler) handleExtensionCredentials(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	displayName, accountEmail := "", ""
	if p, err := h.profileByID(ctx, profileID); err != nil {
		slog.WarnContext(r.Context(), "jobs: extension credentials profile lookup failed", "profile", profileID, "error", err)
	} else if p != nil {
		displayName = p.DisplayName
		accountEmail = p.Email
	}
	query := r.URL.Query()
	rawURL := strings.TrimSpace(query.Get("url"))
	provider := strings.ToLower(strings.TrimSpace(query.Get("ats")))
	company := strings.TrimSpace(query.Get("company"))
	appID := strings.TrimSpace(query.Get("applicationId"))

	portalURL := rawURL
	if appID != "" {
		if _, err := database.ParseUUID(appID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
			return
		}
		app, aerr := h.repo.GetApplication(ctx, appID, profileID)
		if aerr != nil {
			httputil.LogAndWriteErrForRequest(w, r, aerr, http.StatusInternalServerError, "application lookup failed")
			return
		}
		if app != nil {
			jobApplyURL := ""
			if app.Job != nil {
				jobApplyURL = app.Job.ApplyURL
			}
			portalURL = firstNonBlank(portalURL, jobApplyURL, app.CanonicalURL, app.SourceURL)
			if company == "" {
				company = app.JobCompany
			}
			if provider == "" {
				provider = app.ATSProvider
			}
		} else {
			appID = ""
		}
	}
	safeURL := stripQuery(safeApplyURL(portalURL))
	if provider == "" || provider == "generic" {
		if safeURL != "" {
			provider = detectApplyATS(safeURL, "")
		} else {
			provider = detectApplyATS(portalURL, "")
		}
	}
	siteKey := ""
	if safeURL != "" {
		siteKey = aiApplySiteKey(safeURL, provider)
	}
	siteKey, portalAccount, allAccounts, listed := h.findSiteAccountForPortalWithList(ctx, profileID, siteKey, appID, company)
	siteLabel := ""
	if portalAccount != nil && portalAccount.SiteLabel != "" {
		siteLabel = portalAccount.SiteLabel
	} else if company != "" || (provider != "" && provider != "generic") {
		siteLabel = aiApplySiteLabel(company, provider)
	}
	accountsCount := len(allAccounts)
	if !listed {
		if store := h.storesView().aiApplyStore; store != nil {
			if all, err := store.ListSiteAccounts(ctx, profileID); err != nil {
				slog.WarnContext(r.Context(), "jobs: extension credentials site account count failed", "profile", profileID, "error", err)
			} else {
				accountsCount = len(all)
			}
		}
	}
	_, identity := h.buildPortalIdentity(ctx, profileID, displayName, accountEmail)
	// Do not leak the personal forwarding address to the browser extension.
	identity.ForwardsTo = ""
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"identity":      identity,
		"siteKey":       siteKey,
		"siteLabel":     siteLabel,
		"portalUrl":     safeURL,
		"atsProvider":   provider,
		"portalAccount": portalAccount,
		"accountsCount": accountsCount,
		"accountSites":  accountATSList(),
	})
}

// handleExtensionRevealCredential returns the candidate's shared LinearJob
// portal password or one saved employer-site password on an explicit user
// action in Job Companion. Audited and rate-limited identically to web reveals.
func (h *Handler) handleExtensionRevealCredential(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	var body struct {
		Target    string `json:"target"`
		AccountID string `json:"accountId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if !sharedcrypto.SecretsEncryptionConfigured() {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "secure storage unavailable")
		return
	}
	target := strings.ToLower(strings.TrimSpace(body.Target))
	if target == "" {
		if strings.TrimSpace(body.AccountID) != "" {
			target = "account"
		} else {
			target = "shared"
		}
	}
	if target != "shared" && target != "account" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "target must be shared or account")
		return
	}

	loadIdentity := func() aiApplyIdentity {
		displayName, accountEmail := "", ""
		if p, err := h.profileByID(ctx, profileID); err != nil {
			slog.WarnContext(r.Context(), "jobs: extension reveal profile lookup failed", "profile", profileID, "error", err)
		} else if p != nil {
			displayName = p.DisplayName
			accountEmail = p.Email
		}
		_, identity := h.buildPortalIdentity(ctx, profileID, displayName, accountEmail)
		return identity
	}

	if target == "shared" {
		if !h.takePasswordReveal(w, r, profileID) {
			return
		}
		plain, found, err := h.defaultSitePassword(ctx, profileID)
		if err != nil {
			auditPasswordReveal(ctx, profileID, aiApplySharedPasswordSiteKey, false, "extension:unavailable")
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "password unavailable")
			return
		}
		if !found {
			auditPasswordReveal(ctx, profileID, aiApplySharedPasswordSiteKey, false, "extension:not-found")
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "no shared portal password configured")
			return
		}
		identity := loadIdentity()
		auditPasswordReveal(ctx, profileID, aiApplySharedPasswordSiteKey, true, "extension")
		w.Header().Set("Cache-Control", "no-store")
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"password": plain,
			"email":    identity.Email,
			"username": identity.Username,
		})
		return
	}

	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	accountID := strings.TrimSpace(body.AccountID)
	if _, err := database.ParseUUID(accountID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid account id")
		return
	}
	account, err := store.GetSiteAccount(ctx, profileID, accountID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "account query failed")
		return
	}
	if account == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if !h.takePasswordReveal(w, r, profileID) {
		return
	}
	plain, err := h.siteAccountPassword(profileID, account)
	if err != nil {
		auditPasswordReveal(ctx, profileID, account.SiteKey, false, "extension:unavailable")
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "password unavailable")
		return
	}
	identity := loadIdentity()
	auditPasswordReveal(ctx, profileID, account.SiteKey, true, "extension")
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"password":  plain,
		"email":     firstNonBlank(account.LoginEmail, identity.Email),
		"username":  account.Username,
		"siteKey":   account.SiteKey,
		"siteLabel": account.SiteLabel,
		"loginUrl":  account.LoginURL,
	})
}

// handleExtensionCreateSiteAccount saves or updates an employer-portal login
// from Job Companion after a manual account sign-up, optionally copying the
// candidate's current shared password into the per-site encrypted record.
func (h *Handler) handleExtensionCreateSiteAccount(w http.ResponseWriter, r *http.Request) {
	conn, ok := h.requireExtensionConnection(w, r)
	if !ok {
		return
	}
	h.createSiteAccountForProfile(w, r, conn.ProfileID, !slices.Contains(conn.Scopes, scopeVaultRead))
}

// handleExtensionListInboxThreads lists the candidate's Apply Inbox threads
// for Job Companion, optionally filtered by folder, unread status, search, or
// a specific application ID.
func (h *Handler) handleExtensionListInboxThreads(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	address := ""
	if provisioned, err := h.ensureApplyInbox(ctx, profileID); err != nil {
		slog.WarnContext(r.Context(), "jobs: extension inbox ensure failed", "profile", profileID, "error", err)
		if existing, gerr := h.repo.GetApplicantProfile(ctx, profileID); gerr != nil {
			slog.WarnContext(r.Context(), "jobs: extension inbox fallback profile lookup failed", "profile", profileID, "error", gerr)
		} else if existing != nil {
			address = existing.ApplyInboxAddress
		}
	} else {
		address = provisioned.ApplyInboxAddress
	}

	limit, offset := mailPageParams(r)
	if r.URL.Query().Get("limit") == "" {
		limit = defaultExtensionInboxLimit
	} else if limit > maxExtensionInboxLimit {
		limit = maxExtensionInboxLimit
	}
	query := r.URL.Query()
	q := strings.TrimSpace(query.Get("q"))
	folder := strings.TrimSpace(query.Get("folder"))
	if folder == "" {
		folder = "inbox"
	}
	if !knownMailFolder(folder) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown folder")
		return
	}
	applicationID := strings.TrimSpace(query.Get("application"))
	if applicationID != "" {
		if _, err := database.ParseUUID(applicationID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
			return
		}
	}
	var threads []EmailThread
	var total int
	var err error
	if store := h.storesView().emailThreadLister; store != nil {
		filter := MailThreadFilter{
			Q:             q,
			Folder:        folder,
			Label:         strings.TrimSpace(query.Get("label")),
			UnreadOnly:    query.Get("unread") == "1" || query.Get("unread") == "true",
			ApplicationID: applicationID,
		}
		threads, total, err = store.ListEmailThreads(ctx, profileID, filter, database.Int32Clamp(limit), database.Int32Clamp(offset))
	} else {
		threads, total, err = h.repo.SearchEmailThreads(ctx, profileID, q, database.Int32Clamp(limit), database.Int32Clamp(offset))
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if threads == nil {
		threads = []EmailThread{}
	}
	unread, uerr := h.repo.CountEmailUnread(ctx, profileID)
	if uerr != nil {
		slog.WarnContext(r.Context(), "jobs: extension inbox unread count failed", "profile", profileID, "error", uerr)
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"address":     address,
		"unreadCount": unread,
		"threads":     threads,
		"total":       total,
		"limit":       limit,
		"offset":      offset,
	})
}

// handleExtensionGetInboxThread returns one Apply Inbox thread and its plain
// text messages for Job Companion. BodyHTML is intentionally cleared so the
// extension renders untrusted employer mail strictly as text.
func (h *Handler) handleExtensionGetInboxThread(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thread id")
		return
	}
	thread, err := h.repo.GetEmailThread(ctx, id, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if thread == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	messages, err := h.repo.ListEmailMessages(ctx, id, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	safeMessages := make([]EmailMessage, len(messages))
	for i, msg := range messages {
		msg.BodyHTML = ""
		safeMessages[i] = msg
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"thread":   thread,
		"messages": safeMessages,
	})
}

// handleExtensionMarkInboxThreadRead marks all messages in one thread read.
func (h *Handler) handleExtensionMarkInboxThreadRead(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thread id")
		return
	}
	updated, err := h.repo.MarkEmailThreadRead(ctx, id, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	unread, uerr := h.repo.CountEmailUnread(ctx, profileID)
	if uerr != nil {
		slog.WarnContext(r.Context(), "jobs: extension inbox unread count failed", "profile", profileID, "error", uerr)
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"updated":     updated,
		"unreadCount": unread,
	})
}
