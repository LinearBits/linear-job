package jobs

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

// NetworkApplicationMatch links an open tracked application to a contact at the same company.
type NetworkApplicationMatch struct {
	ApplicationID string `json:"applicationId"`
	Title         string `json:"title"`
	Company       string `json:"company"`
	Status        string `json:"status"`
}

// NetworkContactOverview enriches a contact with outreach recency and warm-referral matches.
type NetworkContactOverview struct {
	Contact
	TouchCount           int                       `json:"touchCount"`
	LastTouchAt          *time.Time                `json:"lastTouchAt,omitempty"`
	NextFollowUpAt       *time.Time                `json:"nextFollowUpAt,omitempty"`
	DaysSinceLastTouch   *int                      `json:"daysSinceLastTouch,omitempty"`
	MatchingApplications []NetworkApplicationMatch `json:"matchingApplications"`
	NeedsOutreach        bool                      `json:"needsOutreach"`
	SuggestedMessage     string                    `json:"suggestedMessage"`
}

type contactTouchAgg struct {
	TouchCount     int
	LastTouchAt    *time.Time
	NextFollowUpAt *time.Time
}

type networkCrmStore interface {
	ListContactTouchSummary(ctx context.Context, profileID string) (map[string]contactTouchAgg, error)
	ListOpenApplicationsForNetwork(ctx context.Context, profileID string) ([]NetworkApplicationMatch, error)
}

func contactPageFilter(profileID, companyID, applicationID string) (pid, company, application pgtype.UUID, err error) {
	if pid, err = database.ParseUUID(profileID); err != nil {
		return
	}
	if company, err = optUUIDParam(companyID); err != nil {
		return
	}
	application, err = optUUIDParam(applicationID)
	return
}

func (r *Repository) ListContactsPage(ctx context.Context, profileID, companyID, applicationID string, limit, offset int) ([]Contact, error) {
	pid, company, application, err := contactPageFilter(profileID, companyID, applicationID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListContactsPage(ctx, postgres.ListContactsPageParams{
		ProfileID: pid, CompanyID: company, ApplicationID: application,
		PageLimit: int32(limit), PageOffset: int32(offset),
	})
	if err != nil {
		return nil, err
	}
	out := make([]Contact, len(rows))
	refs := make([]*Contact, len(rows))
	for i, row := range rows {
		out[i] = contactFromRow(postgres.GetContactRow(row))
		refs[i] = &out[i]
	}
	r.attachContactLeadFields(ctx, refs)
	return out, nil
}

func (r *Repository) CountContacts(ctx context.Context, profileID, companyID, applicationID string) (int, error) {
	pid, company, application, err := contactPageFilter(profileID, companyID, applicationID)
	if err != nil {
		return 0, err
	}
	total, err := r.db.Q.CountContacts(ctx, postgres.CountContactsParams{
		ProfileID: pid, CompanyID: company, ApplicationID: application,
	})
	return int(total), err
}

func (r *Repository) ListContactTouchSummary(ctx context.Context, profileID string) (map[string]contactTouchAgg, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  contact_id::text,
  count(*)::int,
  max(occurred_at),
  min(follow_up_at) filter (where follow_up_at is not null and follow_up_at >= now() - interval '30 days')
from linear_job.jobtrace_contact_touches
where profile_id = $1
group by contact_id`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]contactTouchAgg{}
	for rows.Next() {
		var cid string
		var agg contactTouchAgg
		var lastAt, nextAt pgtype.Timestamptz
		if err := rows.Scan(&cid, &agg.TouchCount, &lastAt, &nextAt); err != nil {
			return nil, err
		}
		agg.LastTouchAt = pgTimestamptzPtr(lastAt)
		agg.NextFollowUpAt = pgTimestamptzPtr(nextAt)
		out[cid] = agg
	}
	return out, rows.Err()
}

func (r *Repository) ListOpenApplicationsForNetwork(ctx context.Context, profileID string) ([]NetworkApplicationMatch, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(nullif(trim(a.job_title), ''), nullif(trim(j.title), ''), 'Role'),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), ''),
  a.status
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
where a.profile_id = $1
  and a.status in ('saved', 'applied', 'interviewing', 'offer')
order by a.updated_at desc
limit 500`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]NetworkApplicationMatch, 0, 32)
	for rows.Next() {
		var m NetworkApplicationMatch
		if err := rows.Scan(&m.ApplicationID, &m.Title, &m.Company, &m.Status); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func sharedResumeConnection(c Contact, meta *ResumeEnrichmentMetadata) string {
	if meta == nil {
		return ""
	}
	notesLower := strings.ToLower(c.Notes + " " + c.Relationship + " " + c.Role)
	companyKey := normalizeEmployerKey(c.CompanyName)
	for _, emp := range meta.PastEmployers {
		empKey := normalizeEmployerKey(emp)
		if empKey == "" {
			continue
		}
		if empKey == companyKey || (len(empKey) >= 4 && strings.Contains(notesLower, empKey)) {
			return "through our connection to " + emp
		}
	}
	if school := strings.TrimSpace(meta.School); len(school) >= 4 && strings.Contains(notesLower, strings.ToLower(school)) {
		return "as fellow " + school + " alumni"
	}
	return ""
}

func resumeIntroClause(meta *ResumeEnrichmentMetadata) string {
	if meta == nil {
		return ""
	}
	role := meta.CurrentTitle
	skills := meta.TopSkills
	if len(skills) > 2 {
		skills = skills[:2]
	}
	switch {
	case role != "" && len(skills) > 0:
		return " I'm currently working as a " + role + " (" + strings.Join(skills, ", ") + ")."
	case role != "" && meta.CurrentCompany != "":
		return " I'm currently a " + role + " at " + meta.CurrentCompany + "."
	case role != "":
		return " I'm currently working as a " + role + "."
	default:
		return ""
	}
}

func buildNetworkOverviewWithMeta(
	contacts []Contact,
	touches map[string]contactTouchAgg,
	openApps []NetworkApplicationMatch,
	meta *ResumeEnrichmentMetadata,
	now time.Time,
) []NetworkContactOverview {
	appsByCompany := map[string][]NetworkApplicationMatch{}
	for _, app := range openApps {
		key := normalizeEmployerKey(app.Company)
		if key != "" {
			appsByCompany[key] = append(appsByCompany[key], app)
		}
	}

	intro := resumeIntroClause(meta)
	out := make([]NetworkContactOverview, 0, len(contacts))
	for _, c := range contacts {
		agg := touches[c.ID]
		key := normalizeEmployerKey(c.CompanyName)
		matches := append([]NetworkApplicationMatch(nil), appsByCompany[key]...)
		if matches == nil {
			matches = []NetworkApplicationMatch{}
		}
		var daysSince *int
		if agg.LastTouchAt != nil {
			d := max(0, int(now.Sub(*agg.LastTouchAt).Hours()/24.0))
			daysSince = &d
		}
		nextFU := agg.NextFollowUpAt
		if c.NextFollowUpAt != nil && (nextFU == nil || c.NextFollowUpAt.Before(*nextFU)) {
			nextFU = c.NextFollowUpAt
		}
		dueSoon := nextFU != nil && !nextFU.After(now.Add(24*time.Hour))
		needsOutreach := dueSoon || (len(matches) > 0 && (agg.LastTouchAt == nil || (daysSince != nil && *daysSince >= 14)))
		firstName := "there"
		if fields := strings.Fields(c.FullName); len(fields) > 0 && fields[0] != "" {
			firstName = fields[0]
		}
		shared := sharedResumeConnection(c, meta)
		greeting := "Hi " + firstName + ", hope you're doing well!"
		if shared != "" {
			greeting = "Hi " + firstName + ", hope you're doing well — great connecting " + shared + "!"
		}
		suggested := greeting + intro + " I noticed an opening at " + firstNonBlank(c.CompanyName, "your team") + " and would appreciate any insight or a referral if you're open to it."
		if c.Relationship == "staffing_agency" || c.Relationship == "recruiter" {
			suggested = greeting + intro + " I'm actively exploring new roles (including fast-moving contract and full-time openings) and would love to share my latest résumé in case you have a match."
		}
		if len(matches) > 0 {
			suggested = greeting + intro + " I'm interested in the " + matches[0].Title + " role at " + firstNonBlank(c.CompanyName, matches[0].Company) + " and would love to ask a quick question about the team or request a referral."
		}
		out = append(out, NetworkContactOverview{
			Contact:              c,
			TouchCount:           agg.TouchCount,
			LastTouchAt:          agg.LastTouchAt,
			NextFollowUpAt:       nextFU,
			DaysSinceLastTouch:   daysSince,
			MatchingApplications: matches,
			NeedsOutreach:        needsOutreach,
			SuggestedMessage:     suggested,
		})
	}

	sort.Slice(out, func(i, j int) bool {
		if out[i].NeedsOutreach != out[j].NeedsOutreach {
			return out[i].NeedsOutreach
		}
		if len(out[i].MatchingApplications) != len(out[j].MatchingApplications) {
			return len(out[i].MatchingApplications) > len(out[j].MatchingApplications)
		}
		return out[i].UpdatedAt.After(out[j].UpdatedAt)
	})
	return out
}

func (h *Handler) handleNetworkOverview(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	h.writeNetworkOverview(w, r, p.ID)
}

func (h *Handler) handleExtensionNetworkOverview(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	h.writeNetworkOverview(w, r, profileID)
}

// maxNetworkContacts bounds one overview read; past it the response says
// truncated rather than stopping quietly.
const maxNetworkContacts = 10_000

// networkContacts reads every contact the overview ranks, up to maxNetworkContacts.
func networkContacts(ctx context.Context, store contactStore, profileID string) ([]Contact, bool, error) {
	pager, ok := store.(contactPageStore)
	if !ok {
		list, err := store.ListContacts(ctx, profileID, "", "")
		return list, false, err
	}
	list, err := pager.ListContactsPage(ctx, profileID, "", "", maxNetworkContacts+1, 0)
	if err != nil || len(list) <= maxNetworkContacts {
		return list, false, err
	}
	return list[:maxNetworkContacts], true, nil
}

// NetworkCompanyCount is how many contacts carry one company name.
type NetworkCompanyCount struct {
	Name     string `json:"name"`
	Contacts int    `json:"contacts"`
}

func networkCompanyCounts(contacts []Contact) []NetworkCompanyCount {
	counts := map[string]int{}
	for _, c := range contacts {
		if name := strings.TrimSpace(c.CompanyName); name != "" {
			counts[name]++
		}
	}
	out := make([]NetworkCompanyCount, 0, len(counts))
	for name, n := range counts {
		out = append(out, NetworkCompanyCount{Name: name, Contacts: n})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// filterNetworkOverview keeps the ranked contacts that match the list filter
// ("warm" or "needs_outreach") and the search text.
func filterNetworkOverview(items []NetworkContactOverview, filter, q string) []NetworkContactOverview {
	q = strings.ToLower(strings.TrimSpace(q))
	if filter == "" && q == "" {
		return items
	}
	out := make([]NetworkContactOverview, 0, len(items))
	for _, it := range items {
		if filter == "warm" && len(it.MatchingApplications) == 0 || filter == "needs_outreach" && !it.NeedsOutreach {
			continue
		}
		if q != "" && !strings.Contains(strings.ToLower(strings.Join([]string{it.FullName, it.CompanyName, it.Role, it.Email}, " ")), q) {
			continue
		}
		out = append(out, it)
	}
	return out
}

func (h *Handler) writeNetworkOverview(w http.ResponseWriter, r *http.Request, profileID string) {
	ctx := r.Context()
	cStore, ok := h.contactStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	limit, offset, err := parseContactPage(r)
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, err.Error())
		return
	}
	filter := strings.TrimSpace(r.URL.Query().Get("filter"))
	if filter == "all" {
		filter = ""
	}
	if filter != "" && filter != "warm" && filter != "needs_outreach" {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid filter")
		return
	}
	search := clampLen(r.URL.Query().Get("q"), maxDirectoryQueryLen)
	contacts, truncated, err := networkContacts(ctx, cStore, profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "contacts query failed")
		return
	}
	touches := map[string]contactTouchAgg{}
	openApps := []NetworkApplicationMatch{}
	if crmStore, ok := h.repo.(networkCrmStore); ok {
		if t, err := crmStore.ListContactTouchSummary(ctx, profileID); err == nil {
			touches = t
		}
		if a, err := crmStore.ListOpenApplicationsForNetwork(ctx, profileID); err == nil {
			openApps = a
		}
	}
	var meta *ResumeEnrichmentMetadata
	if h.repo != nil {
		if vault, vErr := h.repo.GetApplicantProfile(ctx, profileID); vErr == nil && vault != nil {
			if parsed, ok := readResumeEnrichmentMetadata(vault.Extra); ok && parsed.MappingHash != "" {
				meta = &parsed
			}
		}
	}
	items := buildNetworkOverviewWithMeta(contacts, touches, openApps, meta, time.Now().UTC())
	warmCount := 0
	needsCount := 0
	for _, it := range items {
		if len(it.MatchingApplications) > 0 {
			warmCount++
		}
		if it.NeedsOutreach {
			needsCount++
		}
	}
	matching := filterNetworkOverview(items, filter, search)
	response := map[string]any{
		"contacts":           pageSlice(matching, limit, offset),
		"total":              len(matching),
		"limit":              limit,
		"offset":             offset,
		"contactCount":       len(items),
		"companies":          networkCompanyCounts(contacts),
		"warmReferralCount":  warmCount,
		"needsOutreachCount": needsCount,
	}
	if truncated {
		response["truncated"] = true
	}
	httputil.WriteJSON(w, http.StatusOK, response)
}

func (h *Handler) handleQuickContactOutreach(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	h.executeQuickContactOutreach(w, r, p.ID)
}

func (h *Handler) handleExtensionContactOutreach(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	h.executeQuickContactOutreach(w, r, profileID)
}

func (h *Handler) executeQuickContactOutreach(w http.ResponseWriter, r *http.Request, profileID string) {
	ctx := r.Context()
	cStore, ok := h.contactStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	contactID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(contactID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid contact id")
		return
	}
	contact, err := cStore.GetContact(ctx, contactID, profileID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "contact query failed")
		return
	}
	if contact == nil {
		httputil.WriteErr(w, http.StatusNotFound, "contact not found")
		return
	}
	var body struct {
		ApplicationID string `json:"applicationId"`
		Channel       string `json:"channel"`
		Summary       string `json:"summary"`
		FollowUpDays  int    `json:"followUpDays"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	ch := strings.TrimSpace(strings.ToLower(body.Channel))
	if !touchChannels[ch] {
		ch = "linkedin"
	}
	summary := strings.TrimSpace(body.Summary)
	if summary == "" || utf8.RuneCountInString(summary) > 1000 {
		httputil.WriteErr(w, http.StatusBadRequest, "summary must be 1-1000 characters")
		return
	}
	appID := strings.TrimSpace(body.ApplicationID)
	if appID != "" {
		if _, err := database.ParseUUID(appID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid applicationId")
			return
		}
		app, err := h.repo.GetApplication(ctx, appID, profileID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		if app == nil {
			httputil.WriteErr(w, http.StatusNotFound, "application not found")
			return
		}
	}
	var followUpAt *time.Time
	if body.FollowUpDays > 0 && body.FollowUpDays <= 90 {
		t := time.Now().UTC().Add(time.Duration(body.FollowUpDays) * 24 * time.Hour)
		followUpAt = &t
	}
	touch, err := cStore.CreateContactTouch(ctx, ContactTouchInput{
		ProfileID:     profileID,
		ContactID:     contactID,
		ApplicationID: appID,
		Channel:       ch,
		Direction:     "outbound",
		Summary:       summary,
		FollowUpAt:    followUpAt,
	})
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "failed to record outreach")
		return
	}
	if r, ok := h.repo.(*Repository); ok {
		if err := r.markContactReachedOut(ctx, contactID, profileID, followUpAt != nil, followUpAt); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "failed to record outreach")
			return
		}
	}
	if appID != "" {
		if _, err := cStore.AttachContact(ctx, profileID, appID, contactID); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "failed to record outreach")
			return
		}
		h.recordApplicationStageEvent(ctx, appID, profileID, "outreach", "", "", "Outreach to "+contact.FullName+" ("+ch+"): "+clampLen(summary, 180))
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"touch": touch})
}
