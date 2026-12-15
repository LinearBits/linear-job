package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

type extensionRelatedApplication struct {
	ID        string    `json:"id"`
	JobTitle  string    `json:"jobTitle"`
	Status    string    `json:"status"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type extensionRelatedAppsStore interface {
	ListRelatedApplicationsForCompany(ctx context.Context, profileID, company string, limit int) ([]extensionRelatedApplication, error)
}

func (r *Repository) ListRelatedApplicationsForCompany(ctx context.Context, profileID, company string, limit int) ([]extensionRelatedApplication, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 20 {
		limit = 5
	}
	trimmed := strings.TrimSpace(company)
	if trimmed == "" {
		return []extensionRelatedApplication{}, nil
	}
	escaped := likeEscaper.Replace(trimmed)
	rows, err := r.db.Pool().Query(ctx, `
select a.id::text, a.job_title, a.status, a.updated_at
from linear_job.jobtrace_applications a
where a.profile_id = $1::uuid
  and (
    lower(btrim(a.job_company)) = lower($2)
    or (char_length($2) >= 3 and a.job_company ilike '%' || $3 || '%')
  )
order by (lower(btrim(a.job_company)) = lower($2)) desc, a.updated_at desc, a.id desc
limit $4`, pid, trimmed, escaped, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]extensionRelatedApplication, 0, limit)
	for rows.Next() {
		var row extensionRelatedApplication
		if err := rows.Scan(&row.ID, &row.JobTitle, &row.Status, &row.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

type extensionContactSearchStore interface {
	SearchContacts(ctx context.Context, profileID, companyID, applicationID, company, q string, limit int) ([]Contact, error)
}

// handleExtensionIntel returns live market salary percentiles (P25/Median/P75),
// employer directory dossier data, and prior tracked applications at the same company.
func (h *Handler) handleExtensionIntel(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	title := strings.TrimSpace(q.Get("title"))
	if utf8.RuneCountInString(title) > maxSalaryTitleQueryLength {
		title = string([]rune(title)[:maxSalaryTitleQueryLength])
	}
	company := clampLen(strings.TrimSpace(q.Get("company")), maxDirectoryQueryLen)
	currency := strings.ToUpper(strings.TrimSpace(q.Get("currency")))
	if currency == "" || !validSalaryCurrency(currency) {
		currency = "USD"
	}
	country := clampLen(strings.TrimSpace(q.Get("country")), 8)

	resp := map[string]any{
		"salary":              nil,
		"company":             nil,
		"relatedApplications": []Application{},
	}

	// The overview percentiles filter on the role category, not the title text:
	// a TitleQuery-only filter showed the all-roles median as this title's pay
	// and missed the cache for every distinct title. No tech role, no figure.
	role := servedRoleCategory("", title, "")
	if role != "" && h.salaryComputer() != nil {
		filter := SalaryInsightsFilter{
			Country:    country,
			Currency:   currency,
			WindowDays: defaultSalaryInsightsWindow,
			Role:       role,
		}
		// The Salaries page's snapshot for this role: no aggregation on this
		// path once the market has been computed.
		snapshot, _, err := h.salarySnapshot(r.Context(), filter, 8*time.Second, true)
		insights, hit := snapshot.Insights, err == nil
		if hit && (insights.Median != nil || insights.P25 != nil || insights.P75 != nil) {
			resp["salary"] = map[string]any{
				"currency":   insights.Currency,
				"windowDays": insights.WindowDays,
				"sampleSize": insights.Disclosed,
				"p25":        insights.P25,
				"median":     insights.Median,
				"p75":        insights.P75,
				"p90":        insights.P90,
			}
		}
	}

	if mRepo, ok := h.repo.(marketStore); ok && mRepo != nil && company != "" {
		if dir, err := mRepo.CompanyDirectory(r.Context(), CompanyDirectoryFilter{
			Q:     company,
			Sort:  "open",
			Limit: 5,
		}); err == nil && len(dir.Companies) > 0 {
			best := dir.Companies[0]
			for _, candidate := range dir.Companies {
				if strings.EqualFold(strings.TrimSpace(candidate.Name), company) {
					best = candidate
					break
				}
			}
			resp["company"] = best
		}
	}

	if company != "" {
		if relStore, ok := h.repo.(extensionRelatedAppsStore); ok {
			if related, err := relStore.ListRelatedApplicationsForCompany(r.Context(), profileID, company, 5); err == nil {
				resp["relatedApplications"] = related
			}
		} else if page, err := h.repo.ListApplications(r.Context(), profileID, 50, 0, "", company); err == nil {
			related := make([]extensionRelatedApplication, 0, 5)
			targetLower := strings.ToLower(company)
			for _, app := range page.Applications {
				if strings.EqualFold(strings.TrimSpace(app.JobCompany), company) ||
					(len(targetLower) >= 3 && strings.Contains(strings.ToLower(app.JobCompany), targetLower)) {
					related = append(related, extensionRelatedApplication{
						ID:        app.ID,
						JobTitle:  app.JobTitle,
						Status:    app.Status,
						UpdatedAt: app.UpdatedAt,
					})
					if len(related) >= 5 {
						break
					}
				}
			}
			resp["relatedApplications"] = related
		}
	}

	httputil.WriteJSON(w, http.StatusOK, resp)
}

// handleExtensionListContacts lists CRM contacts (optionally scoped by
// companyId, applicationId, company name, or free-text q; capped at 50).
func (h *Handler) handleExtensionListContacts(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	store, ok := h.contactStore()
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"contacts": []Contact{}})
		return
	}
	companyID, applicationID, ok := contactListFilters(w, r)
	if !ok {
		return
	}
	const maxExtensionContacts = 50
	company := clampLen(strings.TrimSpace(r.URL.Query().Get("company")), maxDirectoryQueryLen)
	query := clampLen(strings.TrimSpace(r.URL.Query().Get("q")), maxDirectoryQueryLen)

	var (
		list []Contact
		err  error
	)
	if searcher, ok := store.(extensionContactSearchStore); ok {
		list, err = searcher.SearchContacts(r.Context(), profileID, companyID, applicationID, company, query, maxExtensionContacts)
	} else {
		list, err = store.ListContacts(r.Context(), profileID, companyID, applicationID)
		if err == nil {
			list = filterContactsInMemory(list, company, query, maxExtensionContacts)
		}
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if list == nil {
		list = []Contact{}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"contacts": list})
}

func filterContactsInMemory(contacts []Contact, company, q string, limit int) []Contact {
	if limit <= 0 {
		limit = 50
	}
	companyLower := strings.ToLower(strings.TrimSpace(company))
	qLower := strings.ToLower(strings.TrimSpace(q))
	if companyLower == "" && qLower == "" {
		if len(contacts) > limit {
			return contacts[:limit]
		}
		return contacts
	}
	out := make([]Contact, 0, min(len(contacts), limit))
	for _, c := range contacts {
		if companyLower != "" && !strings.Contains(strings.ToLower(c.CompanyName), companyLower) {
			continue
		}
		if qLower != "" {
			if !strings.Contains(strings.ToLower(c.FullName), qLower) &&
				!strings.Contains(strings.ToLower(c.CompanyName), qLower) &&
				!strings.Contains(strings.ToLower(c.Role), qLower) &&
				!strings.Contains(strings.ToLower(c.Email), qLower) &&
				!strings.Contains(strings.ToLower(c.Notes), qLower) {
				continue
			}
		}
		out = append(out, c)
		if len(out) >= limit {
			break
		}
	}
	return out
}

// handleExtensionCreateContact clips a recruiter or hiring manager into Linear
// Job Contacts and optionally links them to the active application + logs a touch.
func (h *Handler) handleExtensionCreateContact(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	store, ok := h.contactStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "contacts unavailable")
		return
	}
	var body struct {
		CompanyName    string          `json:"companyName"`
		FullName       string          `json:"fullName"`
		Role           string          `json:"role"`
		Email          string          `json:"email"`
		LinkedInURL    string          `json:"linkedinUrl"`
		Relationship   string          `json:"relationship"`
		Source         string          `json:"source"`
		LeadStatus     string          `json:"leadStatus"`
		NextFollowUpAt json.RawMessage `json:"nextFollowUpAt"`
		FollowUpAt     json.RawMessage `json:"followUpAt"`
		FollowUpDays   int             `json:"followUpDays"`
		Tags           []string        `json:"tags"`
		Notes          string          `json:"notes"`
		ApplicationID  string          `json:"applicationId"`
		LogTouch       bool            `json:"logTouch"`
		TouchChannel   string          `json:"touchChannel"`
		TouchSummary   string          `json:"touchSummary"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	fullName := clampLen(strings.TrimSpace(body.FullName), maxTitleLen)
	if fullName == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "fullName is required")
		return
	}
	email := clampLen(strings.TrimSpace(body.Email), maxShortFieldLen)
	linkedin, ok := validateContactLinkedInURL(body.LinkedInURL)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid linkedinUrl: must be an http or https URL")
		return
	}
	appID := strings.TrimSpace(body.ApplicationID)
	if appID != "" {
		if _, err := database.ParseUUID(appID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid applicationId")
			return
		}
		// Checked before anything is saved: a stale or foreign application
		// used to leave a new contact behind with the 404.
		app, err := h.repo.GetApplication(r.Context(), appID, profileID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "application query failed")
			return
		}
		if app == nil {
			httputil.WriteErr(w, http.StatusNotFound, "application not found")
			return
		}
	}

	rawFollowUp := body.NextFollowUpAt
	if len(rawFollowUp) == 0 {
		rawFollowUp = body.FollowUpAt
	}
	setFollowUp, followUpAt, fuErr := parseNullableTimestamp(rawFollowUp)
	if fuErr != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid nextFollowUpAt")
		return
	}
	if !setFollowUp && body.FollowUpDays > 0 && body.FollowUpDays <= 90 {
		t := time.Now().UTC().Add(time.Duration(body.FollowUpDays) * 24 * time.Hour)
		followUpAt = &t
		setFollowUp = true
	}

	var contact *Contact
	deduped := false
	if email != "" || linkedin != "" {
		if dup, err := store.FindContactDuplicate(r.Context(), profileID, email, linkedin); err == nil && dup != nil {
			contact = dup
			deduped = true
		}
	}
	if contact == nil {
		src := strings.ToLower(strings.TrimSpace(body.Source))
		if src != "extension" && src != "linkedin" && src != "manual" {
			src = "manual"
		}
		created, err := store.CreateContact(r.Context(), ContactInput{
			ProfileID:    profileID,
			CompanyName:  clampLen(strings.TrimSpace(body.CompanyName), maxTitleLen),
			FullName:     fullName,
			Role:         clampLen(strings.TrimSpace(body.Role), maxTitleLen),
			Email:        email,
			LinkedInURL:  linkedin,
			Relationship: normalizeRelationship(body.Relationship),
			Source:       src,
			Notes:        clampLen(strings.TrimSpace(body.Notes), maxCoverLetterLen),
		})
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "contact save failed")
			return
		}
		contact = &created
	}
	if repo, ok := h.repo.(*Repository); ok && contact != nil {
		leadStatus := strings.TrimSpace(body.LeadStatus)
		touched := body.LogTouch || strings.TrimSpace(body.TouchSummary) != ""
		if leadStatus != "" || setFollowUp || len(body.Tags) > 0 {
			if err := repo.saveContactLeadFields(r.Context(), contact.ID, profileID, leadStatus, setFollowUp, followUpAt, len(body.Tags) > 0, body.Tags); err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "contact save failed")
				return
			}
		}
		if leadStatus == "" && touched {
			if err := repo.markContactReachedOut(r.Context(), contact.ID, profileID, false, nil); err != nil {
				httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "contact save failed")
				return
			}
		}
		if leadStatus != "" || setFollowUp || len(body.Tags) > 0 || touched {
			repo.attachContactLeadFields(r.Context(), []*Contact{contact})
		}
	}
	if appID != "" && contact != nil {
		attached, err := store.AttachContact(r.Context(), profileID, appID, contact.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "contact attach failed")
			return
		}
		if !attached {
			httputil.WriteErr(w, http.StatusNotFound, "application not found")
			return
		}
	}
	if (body.LogTouch || strings.TrimSpace(body.TouchSummary) != "") && contact != nil {
		ch := strings.ToLower(strings.TrimSpace(body.TouchChannel))
		if !touchChannels[ch] {
			if linkedin != "" {
				ch = "linkedin"
			} else {
				ch = "email"
			}
		}
		touch, err := store.CreateContactTouch(r.Context(), ContactTouchInput{
			ProfileID:     profileID,
			ContactID:     contact.ID,
			ApplicationID: appID,
			Channel:       ch,
			Direction:     "outbound",
			Summary:       clampLen(firstNonBlank(body.TouchSummary, body.Notes, "Clipped via Linear Job Companion"), 400),
			FollowUpAt:    followUpAt,
		})
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "contact touch log failed")
			return
		}
		if touch == nil {
			httputil.WriteErr(w, http.StatusNotFound, "application or contact not found")
			return
		}
	}
	status := http.StatusCreated
	if deduped {
		status = http.StatusOK
	}
	httputil.WriteJSON(w, status, map[string]any{"contact": contact, "deduped": deduped})
}

// handleExtensionInboxSummary surfaces the candidate's @apply inbox address,
// unread thread badge, and newest employer verification code / magic link.
// Only a sender on the allowlist of the profile's recent applications and
// AI Apply runs, and authenticated by the receiving server, is verified and
// may hand over a link; the newest verified message wins over a newer
// unverified one.
func (h *Handler) handleExtensionInboxSummary(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	provisioned, err := h.ensureApplyInbox(ctx, profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusServiceUnavailable, "career inbox provisioning is unavailable")
		return
	}

	unread, _ := h.repo.CountEmailUnread(ctx, profileID)
	cutoff := time.Now().Add(-30 * time.Minute)
	var allowed map[string]bool
	var verified, unverified map[string]any
	consider := func(m inboundApplyMail) {
		if code, link := extractVerification(m); code == "" && link == "" {
			return
		}
		if allowed == nil {
			allowed = h.inboxVerificationDomains(ctx, profileID)
		}
		code, link, senderVerified := extractInboxVerification(m, allowed)
		if code == "" && link == "" {
			return
		}
		entry := map[string]any{
			"found":          true,
			"code":           code,
			"from":           m.From,
			"subject":        clampLen(m.Subject, 200),
			"receivedAt":     m.ReceivedAt,
			"senderVerified": senderVerified,
		}
		if senderVerified {
			entry["link"] = link
			verified = entry
		} else if unverified == nil {
			unverified = entry
		}
	}
	if store, ok := h.repo.(aiApplyStore); ok && store != nil {
		if mails, merr := store.RecentInboundApplyMail(ctx, profileID, cutoff, 10); merr == nil {
			for _, m := range mails {
				consider(m)
				if verified != nil {
					break
				}
			}
		}
	}
	if verified == nil && h.repo != nil {
		if msgs, merr := h.repo.SearchEmailMessages(ctx, profileID, "", "", 10, 0); merr == nil {
			for _, msg := range msgs {
				if msg.Direction != "" && msg.Direction != "inbound" {
					continue
				}
				if !msg.ReceivedAt.IsZero() && msg.ReceivedAt.Before(cutoff) {
					continue
				}
				consider(inboundApplyMail{
					From:           msg.FromAddress,
					Subject:        msg.Subject,
					BodyText:       msg.BodyText,
					BodyHTML:       msg.BodyHTML,
					ReceivedAt:     msg.ReceivedAt,
					SenderVerified: msg.SenderVerified,
				})
				if verified != nil {
					break
				}
			}
		}
	}
	verification := map[string]any{"found": false}
	if verified != nil {
		verification = verified
	} else if unverified != nil {
		verification = unverified
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"address":      provisioned.ApplyInboxAddress,
		"unreadCount":  unread,
		"verification": verification,
	})
}

const inboxVerificationSourceLimit = 50

// inboxVerificationDomains is the verification allowlist built from the
// profile's recent AI Apply runs and applications.
func (h *Handler) inboxVerificationDomains(ctx context.Context, profileID string) map[string]bool {
	var sites []verificationSite
	if store, ok := h.repo.(aiApplyStore); ok && store != nil {
		if runs, err := store.ListAIApplyRuns(ctx, profileID, inboxVerificationSourceLimit); err == nil {
			for _, run := range runs {
				sites = append(sites, verificationSite{applyURL: run.ApplyURL, siteKey: run.SiteKey, atsProvider: run.ATSProvider})
			}
		}
	}
	if page, err := h.repo.ListApplications(ctx, profileID, inboxVerificationSourceLimit, 0, "", ""); err == nil {
		for _, app := range page.Applications {
			sites = append(sites,
				verificationSite{applyURL: app.CanonicalURL, atsProvider: app.ATSProvider},
				verificationSite{applyURL: app.SourceURL})
			if app.Job != nil {
				sites = append(sites, verificationSite{applyURL: app.Job.ApplyURL})
			}
		}
	}
	return verificationDomains(sites...)
}
