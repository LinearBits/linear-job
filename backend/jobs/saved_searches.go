package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

const savedSearchPreviewCap = 25
const savedSearchLimitMessage = "You have saved as many searches as your plan allows. Remove one, or upgrade for more."

func (h *Handler) SetPriorityAlertSources(sources []string) {
	h.priorityAlertSources = NormalizePriorityAlertSources(sources)
}

func (h *Handler) priorityAlertsAvailable(ctx context.Context, p *jobcontract.Profile) bool {
	if len(h.priorityAlertSources) == 0 || p == nil || p.IsAnonymous || p.IsSuspended() {
		return false
	}
	if auth, ok := h.auth.(interface{ IsImpersonating(context.Context) bool }); ok && auth.IsImpersonating(ctx) {
		return false
	}
	return jobcontract.EffectivePlanIDAt(p.PlanID, p.SubscriptionStatus, p.CurrentPeriodEnd, time.Now()) == "pro"
}

func priorityInAppOnly(cadence string, channels []string) bool {
	return cadence == "instant" && len(channels) == 1 && channels[0] == "inbox"
}

func clampInt32(v, lo, hi int32) int32 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// normalizeSavedFilter parses, validates and clamps a stored/board filter so an
// old saved filter can never widen a query, then re-serializes it canonically.
func normalizeSavedFilter(raw json.RawMessage) (json.RawMessage, savedFilter, error) {
	var f savedFilter
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &f); err != nil {
			return nil, savedFilter{}, err
		}
	}
	f.Q = strings.TrimSpace(f.Q)
	f.Country = strings.TrimSpace(f.Country)
	f.Company = strings.TrimSpace(f.Company)
	f.Source = strings.TrimSpace(f.Source)
	f.Location = strings.TrimSpace(f.Location)
	f.Department = strings.TrimSpace(f.Department)
	f.Seniority = strings.TrimSpace(f.Seniority)
	f.SalaryCurrency = strings.ToUpper(strings.TrimSpace(f.SalaryCurrency))
	f.Industry = strings.TrimSpace(f.Industry)
	f.CompanySize = strings.TrimSpace(f.CompanySize)

	switch f.Remote {
	case "true", "false":
	default:
		f.Remote = ""
	}
	f.WorkMode = strings.TrimSpace(f.WorkMode)
	switch f.WorkMode {
	case "remote", "hybrid", "on_site":
	default:
		f.WorkMode = ""
	}
	normalizeSavedFilterTypeAndPay(&f)
	f.ApplicationChannel = strings.TrimSpace(f.ApplicationChannel)
	switch f.ApplicationChannel {
	case "internal", "email", "external":
	default:
		f.ApplicationChannel = ""
	}
	f.Sponsorship = strings.TrimSpace(f.Sponsorship)
	switch f.Sponsorship {
	// "any" turns the vault's sponsorship default off.
	case "true", "false", sponsorshipNotFalse, sponsorshipAny:
	default:
		f.Sponsorship = ""
	}
	if f.PayTransparency != payTransparencyDisclosed {
		f.PayTransparency = ""
	}
	switch f.GhostRisk {
	case "fresh", "aging", "stale":
	default:
		f.GhostRisk = ""
	}
	switch f.Sort {
	case "fresh", "ghost", "company", "posted", "match", "distance", "relevance", "salary":
	default:
		f.Sort = ""
	}
	switch f.ChangedWithinDays {
	case 1, 3, 7, 30:
	default:
		f.ChangedWithinDays = 0
	}
	switch f.PostedWithinDays {
	case 1, 3, 7, 14, 30:
	default:
		f.PostedWithinDays = 0
	}
	switch f.PostedWithinHours {
	case 1, 2, 4, 12, 24:
	default:
		f.PostedWithinHours = 0
	}
	if f.SalaryMin < 0 {
		f.SalaryMin = 0
	}
	if f.SalaryMax < 0 {
		f.SalaryMax = 0
	}
	// The board rejects an inverted range with a 400; a stored filter drops the
	// pair instead (like the geo trio) so an old row can never start erroring.
	if f.SalaryMin > 0 && f.SalaryMax > 0 && f.SalaryMin > f.SalaryMax {
		f.SalaryMin, f.SalaryMax = 0, 0
	}
	f.MatchFloor = clampInt32(f.MatchFloor, 0, 100)

	// Benefits/excluded companies reuse the board's comma-list normalizer so a
	// saved array and a live query string normalize identically.
	if len(f.Benefits) > 0 {
		f.Benefits = splitNormalizedList(strings.Join(f.Benefits, ","), false)
	}
	if len(f.ExcludedCompanies) > 0 {
		f.ExcludedCompanies = splitNormalizedList(strings.Join(f.ExcludedCompanies, ","), false)
	}
	if len(f.ExcludedSkills) > 0 {
		out := make([]string, 0, len(f.ExcludedSkills))
		for _, s := range f.ExcludedSkills {
			if tok := normalizeSkillToken(s); tok != "" {
				out = append(out, tok)
			}
		}
		f.ExcludedSkills = out
	}

	// Role categories: unknown names are dropped, never widened into "all".
	if len(f.Roles) > 0 {
		out := make([]string, 0, len(f.Roles))
		for _, value := range f.Roles {
			if roles, _, ok := parseRoleCategories(value); ok && len(roles) == 1 && !slices.Contains(out, roles[0]) {
				out = append(out, roles[0])
			}
		}
		f.Roles = out
	}

	// Canonicalize skills through the same lexicon normalizer the board uses so a
	// saved filter and a live board filter can never diverge.
	if len(f.Skills) > 0 {
		seen := map[string]bool{}
		out := make([]string, 0, len(f.Skills))
		for _, s := range f.Skills {
			n := normalizeSkillToken(s)
			if n == "" || seen[n] {
				continue
			}
			seen[n] = true
			out = append(out, n)
		}
		f.Skills = out
	}

	// Geo trio: all-or-nothing, ranges enforced.
	if f.Lat == 0 && f.Lng == 0 && f.RadiusKm == 0 {
		// disabled
	} else if f.Lat < -90 || f.Lat > 90 || f.Lng < -180 || f.Lng > 180 || f.RadiusKm <= 0 || f.RadiusKm > 500 {
		f.Lat, f.Lng, f.RadiusKm = 0, 0, 0
	}

	out, err := json.Marshal(f)
	if err != nil {
		return nil, savedFilter{}, err
	}
	return out, f, nil
}

// toJobFilter builds the internal JobFilter the store understands. resumeID and
// matchFloor come from the search row (not the stored filter). A zero matchFloor
// or empty resumeID leaves that dimension off.
func (f savedFilter) toJobFilter(resumeID string, matchFloor, limit int) JobFilter {
	sort := f.Sort
	if sort == "" {
		sort = "fresh"
	}
	sMin, sMax := applyHourlyBounds(f.SalaryMin, f.SalaryMax, f.PayPeriod)
	jf := JobFilter{
		Q:                  f.Q,
		Country:            f.Country,
		Company:            f.Company,
		Remote:             f.Remote,
		Status:             "active",
		Source:             f.Source,
		Location:           f.Location,
		Department:         f.Department,
		WorkMode:           f.WorkMode,
		EmploymentType:     savedFilterEmploymentParam(f),
		ContractTypes:      f.ContractTypes,
		PayUnit:            f.PayUnit,
		Seniority:          f.Seniority,
		SalaryMin:          sMin,
		SalaryMax:          sMax,
		SalaryCurrency:     f.SalaryCurrency,
		Sponsorship:        sponsorshipValue(f.Sponsorship),
		Benefits:           f.Benefits,
		Industry:           f.Industry,
		CompanySize:        f.CompanySize,
		ApplicationChannel: f.ApplicationChannel,
		PostedWithinDays:   f.PostedWithinDays,
		PostedWithinHours:  f.PostedWithinHours,
		ExcludedCompanies:  f.ExcludedCompanies,
		ExcludedSkills:     f.ExcludedSkills,
		Roles:              f.Roles,
		ChangedWithinDays:  f.ChangedWithinDays,
		GhostRisk:          f.GhostRisk,
		Sort:               sort,
		ResumeID:           resumeID,
		Skills:             f.Skills,
		Lat:                f.Lat,
		Lng:                f.Lng,
		RadiusKm:           f.RadiusKm,
		IncludeRemote:      f.IncludeRemote,
		Limit:              int32(limit),
		Offset:             0,
	}
	// Alerts, feeds and previews only ever list postings that can still be
	// applied to.
	jf.ApplyableOnly = true
	jf.ExcludeClearance = f.ExcludeClearance != nil && *f.ExcludeClearance
	jf.ExcludeCitizenship = f.ExcludeCitizenship != nil && *f.ExcludeCitizenship
	jf.PayDisclosed = f.PayTransparency == payTransparencyDisclosed
	if resumeID != "" && matchFloor > 0 {
		jf.MatchFloor = int32(matchFloor)
	}
	return jf
}

func validCadence(c string) bool {
	switch c {
	case "instant", "hourly", "daily", "off":
		return true
	}
	return false
}

// normalizeChannels keeps only known channels, always including inbox so an
// alert can never become undeliverable.
func normalizeChannels(in []string) []string {
	hasEmail := false
	for _, c := range in {
		if strings.TrimSpace(strings.ToLower(c)) == "email" {
			hasEmail = true
		}
	}
	out := []string{"inbox"}
	if hasEmail {
		out = append(out, "email")
	}
	return out
}

func (h *Handler) savedSearchStore() (savedSearchStore, bool) {
	s, ok := h.repo.(savedSearchStore)
	return s, ok
}

// savedSearchLimit is the profile's saved-search cap from the plan catalog;
// unlimited (staff) maps to a cap nobody reaches.
func (h *Handler) savedSearchLimit(ctx context.Context, p *jobcontract.Profile) int {
	lim := access.MeterLimit(ctx, h.engine, p, jobcontract.MeterSavedSearches)
	if lim == jobcontract.Unlimited {
		return 1 << 20
	}
	return lim
}

func (h *Handler) handleListSavedSearches(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.savedSearchStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	list, err := store.ListSavedSearches(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if list == nil {
		list = []SavedSearch{}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"savedSearches": list, "priorityAlertsAvailable": h.priorityAlertsAvailable(r.Context(), p),
	})
}

// nullableField tells an omitted JSON key (Set false: keep the stored value)
// from an explicit null (Set true, Value nil: clear it).
type nullableField[T any] struct {
	Set   bool
	Value *T
}

func (f *nullableField[T]) UnmarshalJSON(b []byte) error {
	f.Set = true
	if string(b) == "null" {
		f.Value = nil
		return nil
	}
	var v T
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	f.Value = &v
	return nil
}

type savedSearchBody struct {
	Name           *string               `json:"name"`
	Filter         json.RawMessage       `json:"filter"`
	ResumeID       nullableField[string] `json:"resumeId"`
	MatchFloor     *int                  `json:"matchFloor"`
	Channels       []string              `json:"channels"`
	Cadence        *string               `json:"cadence"`
	QuietStart     nullableField[int]    `json:"quietStart"`
	QuietEnd       nullableField[int]    `json:"quietEnd"`
	Timezone       *string               `json:"timezone"`
	DailyCap       *int                  `json:"dailyCap"`
	Active         *bool                 `json:"active"`
	PriorityAlerts *bool                 `json:"priorityAlerts"`
}

func (h *Handler) handleCreateSavedSearch(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.savedSearchStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body savedSearchBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	name := ""
	if body.Name != nil {
		name = strings.TrimSpace(*body.Name)
	}
	if name == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "Name the search so you can find it later.")
		return
	}
	// The name becomes an alert's email subject, where a line break would
	// fail every send.
	name = clampLen(applymail.OneLineHeader(name), 120)

	// Cap check.
	limit := h.savedSearchLimit(r.Context(), p)
	count, err := store.CountSavedSearches(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if count >= limit {
		httputil.WriteErr(w, http.StatusPaymentRequired, savedSearchLimitMessage)
		return
	}

	in, code, msg := h.buildSavedSearchInput(r.Context(), p, body, SavedSearchInput{
		ProfileID:  p.ID,
		Name:       name,
		MatchFloor: 0,
		Channels:   []string{"inbox"},
		Cadence:    "hourly",
		Timezone:   "UTC",
		DailyCap:   20,
		Active:     true,
	})
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	in.Name = name
	in.MaxCount = &limit
	saved, err := store.CreateSavedSearch(r.Context(), in)
	if err != nil {
		if errors.Is(err, errSavedSearchLimit) {
			httputil.WriteErr(w, http.StatusPaymentRequired, savedSearchLimitMessage)
			return
		}
		if database.IsUniqueViolation(err) {
			httputil.WriteErr(w, http.StatusConflict, "You already have a saved search with that name.")
			return
		}
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"savedSearch": saved})
}

func (h *Handler) handleUpdateSavedSearch(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.savedSearchStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := r.PathValue("id")
	existing, err := store.GetSavedSearch(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if existing == nil {
		httputil.WriteErr(w, http.StatusNotFound, "That saved search is gone. Refresh to see your current ones.")
		return
	}
	var body savedSearchBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	// Seed the input with the existing row so an omitted field is preserved.
	base := SavedSearchInput{
		ID:                      existing.ID,
		ProfileID:               p.ID,
		Name:                    existing.Name,
		Filter:                  existing.Filter,
		ResumeID:                existing.ResumeID,
		MatchFloor:              existing.MatchFloor,
		Channels:                existing.Channels,
		Cadence:                 existing.Cadence,
		QuietStart:              existing.QuietStart,
		QuietEnd:                existing.QuietEnd,
		Timezone:                existing.Timezone,
		DailyCap:                existing.DailyCap,
		Active:                  existing.Active,
		PriorityAlertsEnabledAt: existing.PriorityAlertsEnabledAt,
	}
	if body.Name != nil {
		n := strings.TrimSpace(*body.Name)
		if n == "" {
			httputil.WriteErr(w, http.StatusBadRequest, "Name the search so you can find it later.")
			return
		}
		base.Name = clampLen(applymail.OneLineHeader(n), 120)
	}
	in, code, msg := h.buildSavedSearchInput(r.Context(), p, body, base)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	updated, err := store.UpdateSavedSearch(r.Context(), in)
	if err != nil {
		if database.IsUniqueViolation(err) {
			httputil.WriteErr(w, http.StatusConflict, "You already have a saved search with that name.")
			return
		}
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	if updated == nil {
		httputil.WriteErr(w, http.StatusNotFound, "That saved search is gone. Refresh to see your current ones.")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"savedSearch": updated})
}

// buildSavedSearchInput overlays the request body onto a base input, validating
// and normalizing every field. Returns (input, code, msg); code != 0 is an error
// the caller should write.
func (h *Handler) buildSavedSearchInput(ctx context.Context, p *jobcontract.Profile, body savedSearchBody, base SavedSearchInput) (SavedSearchInput, int, string) {
	in := base
	if body.Filter != nil {
		norm, _, err := normalizeSavedFilter(body.Filter)
		if err != nil {
			return in, http.StatusBadRequest, "Those filters can’t be saved. Clear one or two and try again."
		}
		in.Filter = norm
	} else if len(in.Filter) > 0 {
		// Re-normalize the existing filter so clamping stays current.
		norm, _, err := normalizeSavedFilter(in.Filter)
		if err == nil {
			in.Filter = norm
		}
	}
	if body.ResumeID.Set {
		rid := ""
		if body.ResumeID.Value != nil {
			rid = strings.TrimSpace(*body.ResumeID.Value)
		}
		if rid != "" && h.resumes != nil {
			_, found, err := h.resumes.ResumeMappingForOwner(ctx, rid, p.ID)
			if err != nil {
				return in, http.StatusInternalServerError, "query failed"
			}
			if !found {
				return in, http.StatusNotFound, "resume not found"
			}
		}
		in.ResumeID = rid
	}
	if body.MatchFloor != nil {
		in.MatchFloor = min(max(*body.MatchFloor, 0), 100)
	}
	if body.Channels != nil {
		in.Channels = normalizeChannels(body.Channels)
	}
	if body.Cadence != nil {
		c := strings.TrimSpace(*body.Cadence)
		if !validCadence(c) {
			return in, http.StatusBadRequest, "Pick how often to check: instant, hourly, daily, or off."
		}
		in.Cadence = c
	}
	if body.Timezone != nil {
		tz := strings.TrimSpace(*body.Timezone)
		if tz == "" {
			tz = "UTC"
		}
		if _, err := time.LoadLocation(tz); err != nil {
			return in, http.StatusBadRequest, "That time zone isn’t recognized."
		}
		in.Timezone = tz
	}
	if body.DailyCap != nil {
		in.DailyCap = min(max(*body.DailyCap, 1), 200)
	}
	if body.Active != nil {
		in.Active = *body.Active
	}
	// Quiet hours: both-or-neither, each 0..24; both null clears them.
	if body.QuietStart.Set || body.QuietEnd.Set {
		start, end := body.QuietStart.Value, body.QuietEnd.Value
		switch {
		case start == nil && end == nil && body.QuietStart.Set && body.QuietEnd.Set:
			in.QuietStart, in.QuietEnd = nil, nil
		case start == nil || end == nil:
			return in, http.StatusBadRequest, "Set both the start and end of quiet hours."
		default:
			qs := min(max(*start, 0), 24)
			qe := min(max(*end, 0), 24)
			in.QuietStart = &qs
			in.QuietEnd = &qe
		}
	}
	if body.PriorityAlerts != nil {
		in.PriorityAlertsSet = true
		if !*body.PriorityAlerts {
			in.PriorityAlertsEnabledAt = nil
		} else {
			if !h.priorityAlertsAvailable(ctx, p) {
				return in, http.StatusForbidden, "Priority in-app alerts are unavailable for this account."
			}
			if !priorityInAppOnly(in.Cadence, in.Channels) {
				return in, http.StatusBadRequest, "Priority alerts require Instant and in-app delivery only."
			}
			if in.ID != "" {
				if store, ok := h.repo.(interface {
					GetSavedSearchWebhook(context.Context, string) (string, error)
				}); ok {
					webhook, err := store.GetSavedSearchWebhook(ctx, in.ID)
					if err != nil {
						return in, http.StatusInternalServerError, "Unable to read the saved-search delivery settings."
					}
					if strings.TrimSpace(webhook) != "" {
						return in, http.StatusBadRequest, "Remove the webhook to enable priority in-app alerts."
					}
				}
			}
			if in.PriorityAlertsEnabledAt == nil {
				now := time.Now().UTC()
				in.PriorityAlertsEnabledAt = &now
			}
		}
	}
	return in, 0, ""
}

func (h *Handler) handleDeleteSavedSearch(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.savedSearchStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	deleted, err := store.DeleteSavedSearch(r.Context(), r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErr(w, http.StatusNotFound, "That saved search is gone. Refresh to see your current ones.")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// handledPreviewSavedSearch runs the saved filter now and returns what would
// alert — no writes, no hit rows.
func (h *Handler) handlePreviewSavedSearch(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.savedSearchStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	ss, err := store.GetSavedSearch(r.Context(), r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if ss == nil {
		httputil.WriteErr(w, http.StatusNotFound, "That saved search is gone. Refresh to see your current ones.")
		return
	}
	_, filter, err := normalizeSavedFilter(ss.Filter)
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid stored filter")
		return
	}
	jf := h.savedSearchJobFilter(r.Context(), ss.ProfileID, filter, ss.ResumeID, ss.MatchFloor, savedSearchPreviewCap)
	jf.MutedBy = p.ID
	jf.CountOnly = true
	page, err := h.repo.ListJobs(r.Context(), jf)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"jobs":  page.Jobs,
		"total": page.Total,
	})
}
