package employer

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

const erpManualSyncCooldown = 15 * time.Second

func (h *Handler) beginManualERPSync(orgID string) (release func(completed bool), status int, msg string) {
	now := time.Now()
	if h.now != nil {
		now = h.now()
	}
	h.erpSyncMu.Lock()
	defer h.erpSyncMu.Unlock()
	if h.erpSyncInFlight == nil {
		h.erpSyncInFlight = make(map[string]bool)
	}
	if h.erpSyncLastAt == nil {
		h.erpSyncLastAt = make(map[string]time.Time)
	}
	if h.erpSyncInFlight[orgID] {
		return nil, http.StatusConflict, "ERP sync is already in progress for this organization"
	}
	if last, ok := h.erpSyncLastAt[orgID]; ok && now.Sub(last) < erpManualSyncCooldown {
		return nil, http.StatusTooManyRequests, "ERP sync ran just moments ago; wait a few seconds before syncing again"
	}
	if len(h.erpSyncLastAt) > 1024 {
		cutoff := now.Add(-erpManualSyncCooldown)
		for k, at := range h.erpSyncLastAt {
			if at.Before(cutoff) {
				delete(h.erpSyncLastAt, k)
			}
		}
	}
	h.erpSyncInFlight[orgID] = true
	released := false
	return func(completed bool) {
		h.erpSyncMu.Lock()
		defer h.erpSyncMu.Unlock()
		if released {
			return
		}
		released = true
		delete(h.erpSyncInFlight, orgID)
		if completed {
			doneAt := time.Now()
			if h.now != nil {
				doneAt = h.now()
			}
			h.erpSyncLastAt[orgID] = doneAt
		}
	}, 0, ""
}

// SetERPHiring wires the embedded ERP the organization links mirror into.
func (h *Handler) SetERPHiring(port ERPHiring) {
	if h != nil && h.erpSync != nil {
		h.erpSync.erp = port
	}
}

// ERPSync is the mirror behind the ERP links, for the reconcile worker and
// the ERP event subscription.
func (h *Handler) ERPSync() *ERPSync {
	if h == nil {
		return nil
	}
	return h.erpSync
}

const errERPUnavailable = "erp_unavailable"

func writeERPUnavailable(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Retry-After", "60")
	httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", errERPUnavailable)
}

func verifiedEmail(p *profile.Profile) string {
	if p == nil || p.EmailVerifiedAt == nil {
		return ""
	}
	return strings.TrimSpace(p.Email)
}

// administeredCompanies lists the ERP companies the member administers; an
// unverified email administers none.
func (h *Handler) administeredCompanies(ctx context.Context, p *profile.Profile) ([]ERPCompanyChoice, error) {
	email := verifiedEmail(p)
	if email == "" {
		return []ERPCompanyChoice{}, nil
	}
	companies, err := h.erpSync.erp.AdministeredCompanies(ctx, email)
	if companies == nil {
		companies = []ERPCompanyChoice{}
	}
	return companies, err
}

func describeLink(link *ERPLink, companies []ERPCompanyChoice) {
	if link == nil {
		return
	}
	for _, c := range companies {
		if c.TenantID == link.TenantID && c.CompanyID == link.CompanyID {
			link.TenantName, link.CompanyName = c.TenantName, c.CompanyName
			return
		}
	}
}

// handleGetERPLink reports the organization's ERP link to any member and,
// to an owner or admin, the ERP companies they administer and may link.
func (h *Handler) handleGetERPLink(w http.ResponseWriter, r *http.Request) {
	p, access, ok := h.access(w, r, accessMember, false)
	if !ok {
		return
	}
	link, err := h.repo.GetERPLink(r.Context(), access.OrganizationID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	available := h.erpSync.enabled(r.Context())
	companies := []ERPCompanyChoice{}
	if available && access.CanAdminister() {
		companies, err = h.administeredCompanies(r.Context(), p)
		if err != nil {
			slog.WarnContext(r.Context(), "jobs: erp companies lookup failed", "organization_id", access.OrganizationID, "error", err)
			companies = []ERPCompanyChoice{}
		}
	}
	describeLink(link, companies)
	openFailures := 0
	if link != nil {
		count, ferr := h.repo.CountERPSyncFailures(r.Context(), access.OrganizationID)
		if ferr != nil {
			httputil.LogAndWriteErrForRequest(w, r, ferr, http.StatusInternalServerError, "query failed")
			return
		}
		openFailures = count
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"available":     available,
		"link":          link,
		"canManage":     access.CanAdminister(),
		"emailVerified": verifiedEmail(p) != "",
		"companies":     companies,
		"openFailures":  openFailures,
	})
}

// handlePutERPLink links the organization to an ERP company. The caller must
// be an owner or admin of the organization and an administrator of that
// company in the ERP, by their verified email.
func (h *Handler) handlePutERPLink(w http.ResponseWriter, r *http.Request) {
	p, access, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	var body struct {
		TenantID  string `json:"tenantId"`
		CompanyID string `json:"companyId"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	body.TenantID, body.CompanyID = strings.TrimSpace(body.TenantID), strings.TrimSpace(body.CompanyID)
	if !validUUID(body.TenantID) || body.CompanyID == "" || len(body.CompanyID) > 128 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "choose an ERP workspace and company")
		return
	}
	if !h.erpSync.enabled(r.Context()) {
		writeERPUnavailable(w, r)
		return
	}
	if verifiedEmail(p) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "verify your email address before linking an ERP workspace")
		return
	}
	companies, err := h.administeredCompanies(r.Context(), p)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "could not read your ERP workspaces")
		return
	}
	var chosen *ERPCompanyChoice
	for i := range companies {
		if companies[i].TenantID == body.TenantID && companies[i].CompanyID == body.CompanyID {
			chosen = &companies[i]
			break
		}
	}
	if chosen == nil {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", ErrERPNotAdministrator.Error())
		return
	}
	if !chosen.RecruitmentEnabled {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "turn on Applicant Tracking in that ERP workspace first")
		return
	}
	link, err := h.repo.PutERPLink(r.Context(), access.OrganizationID, chosen.TenantID, chosen.CompanyID, p.ID)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	link.TenantName, link.CompanyName = chosen.TenantName, chosen.CompanyName
	sync := h.erpSync
	saved := link
	if sync.afterCommit != nil {
		sync.afterCommit(func(ctx context.Context) {
			if _, err := sync.SyncOrganization(ctx, saved, saved.LastSyncedAt == nil); err != nil {
				slog.WarnContext(ctx, "jobs: first erp sync of a new link failed; the reconcile will retry",
					"organization_id", saved.OrganizationID, "error", err)
			}
		})
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"link": link})
}

// handleDeleteERPLink unlinks the organization. Mirrored records stay in the
// ERP.
func (h *Handler) handleDeleteERPLink(w http.ResponseWriter, r *http.Request) {
	p, access, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	removed, err := h.repo.DeleteERPLink(r.Context(), access.OrganizationID, p.ID)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"removed": removed})
}

// handleSyncERPLink replays the organization's recent postings and
// applicants into its linked company now, and brings back the ERP's hires.
func (h *Handler) handleSyncERPLink(w http.ResponseWriter, r *http.Request) {
	_, access, ok := h.access(w, r, accessPublish, false)
	if !ok {
		return
	}
	if !h.erpSync.enabled(r.Context()) {
		writeERPUnavailable(w, r)
		return
	}
	link, err := h.repo.GetERPLink(r.Context(), access.OrganizationID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if link == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "link an ERP workspace first")
		return
	}
	releaseSync, guardStatus, guardMsg := h.beginManualERPSync(access.OrganizationID)
	if guardStatus != 0 {
		if guardStatus == http.StatusTooManyRequests {
			w.Header().Set("Retry-After", "15")
		}
		httputil.WriteErrForRequest(w, r, guardStatus, "", guardMsg)
		return
	}
	completed := false
	defer func() { releaseSync(completed) }()

	report, err := h.erpSync.SyncOrganization(r.Context(), *link, true)
	if errors.Is(err, ErrERPUnavailable) {
		writeERPUnavailable(w, r)
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "sync failed")
		return
	}
	completed = true
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"report": report})
}

func (h *Handler) handleListERPSyncFailures(w http.ResponseWriter, r *http.Request) {
	_, access, ok := h.access(w, r, accessMember, false)
	if !ok {
		return
	}
	failures, err := h.repo.ListERPSyncFailures(r.Context(), access.OrganizationID, 50)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"failures": failures})
}

func (h *Handler) handleRetryERPSyncFailures(w http.ResponseWriter, r *http.Request) {
	_, access, ok := h.access(w, r, accessPublish, false)
	if !ok {
		return
	}
	if !h.erpSync.enabled(r.Context()) {
		writeERPUnavailable(w, r)
		return
	}
	link, err := h.repo.GetERPLink(r.Context(), access.OrganizationID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if link == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "link an ERP workspace first")
		return
	}
	releaseSync, guardStatus, guardMsg := h.beginManualERPSync(access.OrganizationID)
	if guardStatus != 0 {
		if guardStatus == http.StatusTooManyRequests {
			w.Header().Set("Retry-After", "15")
		}
		httputil.WriteErrForRequest(w, r, guardStatus, "", guardMsg)
		return
	}
	completed := false
	defer func() { releaseSync(completed) }()

	if _, err := h.repo.resetERPSyncFailures(r.Context(), access.OrganizationID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "reset failed")
		return
	}
	report, err := h.erpSync.SyncOrganization(r.Context(), *link, false)
	if errors.Is(err, ErrERPUnavailable) {
		writeERPUnavailable(w, r)
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "retry failed")
		return
	}
	completed = true
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"report": report})
}
