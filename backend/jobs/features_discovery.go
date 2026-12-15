package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5/pgtype"
)

// FeatureCountryFacet represents one country option and canonical job count.
type FeatureCountryFacet struct {
	Country string `json:"country"`
	Count   int64  `json:"count"`
}

// JobBookmarkDTO represents one saved job shortlist entry with catalog summary.
type JobBookmarkDTO struct {
	ID             string    `json:"id"`
	JobID          string    `json:"jobId"`
	Collection     string    `json:"collection"`
	Note           string    `json:"note"`
	Priority       int       `json:"priority"`
	Title          string    `json:"title,omitempty"`
	CompanyName    string    `json:"companyName,omitempty"`
	CompanySlug    string    `json:"companySlug,omitempty"`
	CompanyLogoURL string    `json:"companyLogoUrl,omitempty"`
	Location       string    `json:"location,omitempty"`
	Remote         bool      `json:"remote,omitempty"`
	JobStatus      string    `json:"jobStatus,omitempty"`
	ApplyURL       string    `json:"applyUrl,omitempty"`
	SalaryMin      *int      `json:"salaryMin,omitempty"`
	SalaryMax      *int      `json:"salaryMax,omitempty"`
	SalaryCurrency string    `json:"salaryCurrency,omitempty"`
	RoleCategory   string    `json:"roleCategory,omitempty"`
	CreatedAt      time.Time `json:"createdAt"`
	UpdatedAt      time.Time `json:"updatedAt"`
}

// JobMuteDTO represents a muted job, company, or keyword rule.
type JobMuteDTO struct {
	ID          string    `json:"id"`
	Kind        string    `json:"kind"` // job | company | keyword
	TargetID    string    `json:"targetId,omitempty"`
	TargetValue string    `json:"targetValue,omitempty"`
	Reason      string    `json:"reason,omitempty"`
	ReasonCode  string    `json:"reasonCode,omitempty"`
	CreatedAt   time.Time `json:"createdAt"`
}

// JobSourceSightingDTO represents one source sighting linked to a canonical job.
type JobSourceSightingDTO struct {
	ID             int64     `json:"id"`
	CanonicalJobID string    `json:"canonicalJobId"`
	SourceJobID    string    `json:"sourceJobId"`
	Source         string    `json:"source"`
	CompanyName    string    `json:"companyName"`
	ExternalID     string    `json:"externalId"`
	ApplyURL       string    `json:"applyUrl"`
	JobStatus      string    `json:"jobStatus"`
	Hidden         bool      `json:"-"`
	FirstSeenAt    time.Time `json:"firstSeenAt"`
	LastSeenAt     time.Time `json:"lastSeenAt"`
}

// SimilarJobDTO represents one similar canonical active job.
type SimilarJobDTO struct {
	ID                 string     `json:"id"`
	CompanyID          string     `json:"companyId"`
	CompanyName        string     `json:"companyName"`
	CompanySlug        string     `json:"companySlug"`
	CompanyATSProvider string     `json:"companyAtsProvider"`
	CompanyLogoURL     string     `json:"companyLogoUrl,omitempty"`
	Title              string     `json:"title"`
	Location           string     `json:"location"`
	Remote             bool       `json:"remote"`
	Department         string     `json:"department"`
	RoleCategory       string     `json:"roleCategory"`
	Seniority          string     `json:"seniority"`
	SalaryMin          *int       `json:"salaryMin,omitempty"`
	SalaryMax          *int       `json:"salaryMax,omitempty"`
	SalaryCurrency     string     `json:"salaryCurrency,omitempty"`
	ApplyURL           string     `json:"applyUrl"`
	GhostScore         int        `json:"ghostScore"`
	Skills             []string   `json:"skills"`
	PostedAt           *time.Time `json:"postedAt,omitempty"`
	FirstSeenAt        time.Time  `json:"firstSeenAt"`
}

// SavedSearchFeedConfig describes the RSS/JSON feed token and webhook state.
type SavedSearchFeedConfig struct {
	ID         string `json:"id"`
	FeedToken  string `json:"feedToken,omitempty"`
	WebhookURL string `json:"webhookUrl,omitempty"`
	JSONFeed   string `json:"jsonFeedUrl,omitempty"`
	RSSFeed    string `json:"rssFeedUrl,omitempty"`
}

type SavedSearchPublicFeed struct {
	SearchID   string
	ProfileID  string
	Name       string
	Filter     json.RawMessage
	ResumeID   string
	MatchFloor int
}

type featureDiscoveryStore interface {
	ListCountryFacets(ctx context.Context, status string) ([]FeatureCountryFacet, error)
	UpsertJobBookmark(ctx context.Context, profileID, jobID, collection, note string, priority int) (JobBookmarkDTO, error)
	DeleteJobBookmark(ctx context.Context, profileID, jobID string) (bool, error)
	ListJobBookmarks(ctx context.Context, profileID, collection string, limit, offset int) ([]JobBookmarkDTO, error)
	UpsertJobMute(ctx context.Context, profileID, kind, targetID, targetValue, reason string) (JobMuteDTO, error)
	DeleteJobMute(ctx context.Context, id, profileID string) (bool, error)
	ListJobMutes(ctx context.Context, profileID string) ([]JobMuteDTO, error)
	ListJobSourceSightings(ctx context.Context, jobID string) (canonicalID string, sightings []JobSourceSightingDTO, err error)
	ListSimilarJobs(ctx context.Context, jobID string, limit int) ([]SimilarJobDTO, error)
	UpdateSavedSearchFeedSettings(ctx context.Context, searchID, profileID, feedToken, webhookURL string, keepExisting bool) (SavedSearchFeedConfig, bool, error)
	GetSavedSearchByFeedToken(ctx context.Context, feedToken string) (*SavedSearchPublicFeed, error)
	GetSavedSearchWebhook(ctx context.Context, searchID string) (string, error)
}

func (h *Handler) registerFeatureRoutes(mux access.Router) {
	// #1 Multi-country facets
	mux.HandleFunc("GET /api/jobs/facets/countries", h.handleFacetCountries)
	// #2 Bookmarks & shortlist collections
	mux.HandleFunc("GET /api/jobs/bookmarks", h.handleListBookmarks)
	mux.HandleFunc("POST /api/jobs/bookmarks", h.handleUpsertBookmark)
	mux.HandleFunc("DELETE /api/jobs/bookmarks/{jobId}", h.handleDeleteBookmark)
	// #3 Saved search RSS/JSON feeds & webhook
	mux.HandleFunc("PUT /api/jobs/saved-searches/{id}/feed", h.handleUpdateSavedSearchFeed)
	mux.HandleFunc("GET /api/jobs/feeds/{feed}", h.handlePublicSavedSearchFeed)
	// #4 Similar roles
	mux.HandleFunc("GET /api/jobs/jobs/{id}/similar", h.handleSimilarJobs)
	// #5 Mutes
	mux.HandleFunc("GET /api/jobs/mutes", h.handleListMutes)
	mux.HandleFunc("POST /api/jobs/mutes", h.handleUpsertMute)
	mux.HandleFunc("DELETE /api/jobs/mutes/{id}", h.handleDeleteMute)
	// #6 Cross-source provenance sightings
	mux.HandleFunc("GET /api/jobs/jobs/{id}/sources", h.handleJobSourceSightings)
	// #7 Freshness & ghost-score breakdown
	mux.HandleFunc("GET /api/jobs/jobs/{id}/signals", h.handleJobSignals)
	// #8 Comp benchmark percentiles
	mux.HandleFunc("GET /api/jobs/comp/benchmark", h.handleCompBenchmark)
	// #9 Deep sponsorship & clearance classifier
	mux.HandleFunc("GET /api/jobs/jobs/{id}/sponsorship", h.handleJobSponsorship)
	// #10 Application stage audit timeline
	mux.HandleFunc("GET /api/jobs/applications/{id}/timeline", h.handleListApplicationTimeline)
	mux.HandleFunc("POST /api/jobs/applications/{id}/timeline", h.handleCreateApplicationTimelineEvent)
	// #11 Follow-up reminders & stale pipeline nudges
	mux.HandleFunc("GET /api/jobs/applications/{id}/reminders", h.handleListApplicationReminders)
	mux.HandleFunc("POST /api/jobs/applications/{id}/reminders", h.handleCreateApplicationReminder)
	mux.HandleFunc("POST /api/jobs/reminders/{id}/complete", h.handleCompleteReminder)
	mux.HandleFunc("GET /api/jobs/pipeline/nudges", h.handlePipelineNudges)
	// #12 Offers comparison & total comp calculator
	mux.HandleFunc("GET /api/jobs/offers", h.handleListOffers)
	mux.HandleFunc("POST /api/jobs/offers", h.handleCreateOffer)
	mux.HandleFunc("PATCH /api/jobs/offers/{id}", h.handleUpdateOffer)
	mux.HandleFunc("DELETE /api/jobs/offers/{id}", h.handleDeleteOffer)
	// #13 Interview prep notes, question bank & debriefs
	mux.HandleFunc("GET /api/jobs/applications/{id}/prep", h.handleListInterviewPrep)
	mux.HandleFunc("POST /api/jobs/applications/{id}/prep", h.handleCreateInterviewPrep)
	mux.HandleFunc("GET /api/jobs/prep", h.handleListAllInterviewPrep)
	mux.HandleFunc("PATCH /api/jobs/prep/{id}", h.handleUpdateInterviewPrep)
	mux.HandleFunc("DELETE /api/jobs/prep/{id}", h.handleDeleteInterviewPrep)
	// #14 Formula-safe CSV & JSON pipeline export
	mux.HandleFunc("GET /api/jobs/applications/export", h.handleExportApplications)
	// #15 Resume skill-gap & readiness audit
	mux.HandleFunc("POST /api/jobs/jobs/{id}/skill-gap", h.handleJobSkillGap)
	// #16 Company watchlist
	mux.HandleFunc("GET /api/jobs/company-watches", h.handleListCompanyWatches)
	mux.HandleFunc("POST /api/jobs/company-watches", h.handleUpsertCompanyWatch)
	mux.HandleFunc("DELETE /api/jobs/company-watches/{companyId}", h.handleDeleteCompanyWatch)
	// #17 Weekly search analytics & conversion funnel
	mux.HandleFunc("GET /api/jobs/analytics/funnel", h.handleAnalyticsFunnel)
	// #18 Admin ingest health observatory & live probe
	mux.HandleFunc("GET /api/jobs/admin/ingest-health", h.handleAdminIngestHealth)
	mux.HandleFunc("POST /api/jobs/admin/sources/{source}/test", h.audited("jobs.source.test", "source", h.handleAdminTestSource))
	// #19 Community ATS/careers suggestions & live verifier + Admin company discovery/dedupe
	mux.HandleFunc("GET /api/jobs/companies/suggest", h.handleListCompanySuggestions)
	mux.HandleFunc("POST /api/jobs/companies/suggest", h.handleCreateCompanySuggestion)
	mux.HandleFunc("POST /api/jobs/admin/companies/discover", h.audited("jobs.company.discover", "", h.handleAdminDiscoverCompany))
	mux.HandleFunc("GET /api/jobs/admin/company-suggestions", h.handleAdminListCompanySuggestions)
	mux.HandleFunc("GET /api/jobs/admin/company-discovery", h.handleCompanyDiscoveryQueue)
	mux.HandleFunc("PATCH /api/jobs/admin/company-discovery/{id}", h.audited("jobs.discovery.update", "id", h.handleUpdateCompanyDiscovery))
	mux.HandleFunc("POST /api/jobs/admin/company-suggestions/{id}/approve", h.audited("jobs.suggestion.approve", "id", h.handleAdminApproveCompanySuggestion))
	mux.HandleFunc("POST /api/jobs/admin/company-suggestions/{id}/reject", h.audited("jobs.suggestion.reject", "id", h.handleAdminRejectCompanySuggestion))
	mux.HandleFunc("GET /api/jobs/admin/duplicates", h.handleAdminListDuplicates)
	mux.HandleFunc("POST /api/jobs/admin/duplicates/sweep", h.audited("jobs.duplicates.sweep", "", h.handleAdminRunDedupeSweep))
	mux.HandleFunc("POST /api/jobs/admin/duplicates/jobs/merge", h.audited("jobs.duplicates.merge", "", h.handleAdminMergeJobs))
	mux.HandleFunc("POST /api/jobs/admin/duplicates/jobs/split", h.audited("jobs.duplicates.split", "", h.handleAdminSplitDuplicateJob))
	mux.HandleFunc("POST /api/jobs/admin/duplicates/companies/merge", h.audited("jobs.companies.merge", "", h.handleAdminMergeCompanies))
	// #20 Global hiring trends
	mux.HandleFunc("GET /api/jobs/market/trends", h.handleGlobalMarketTrends)
}

func (h *Handler) discoveryStore() (featureDiscoveryStore, bool) {
	if s, ok := h.repo.(featureDiscoveryStore); ok {
		return s, true
	}
	return nil, false
}

// --- Handlers ---

func (h *Handler) handleFacetCountries(w http.ResponseWriter, r *http.Request) {
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	if status == "" {
		status = "active"
	}
	items, err := store.ListCountryFacets(r.Context(), status)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"countries": items})
}

func (h *Handler) handleListBookmarks(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	collection := strings.TrimSpace(r.URL.Query().Get("collection"))
	limit := parseBoundedInt(r.URL.Query().Get("limit"), 50, 1, 200)
	offset := parseBoundedInt(r.URL.Query().Get("offset"), 0, 0, 5000)
	items, err := store.ListJobBookmarks(r.Context(), p.ID, collection, limit, offset)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"bookmarks": items})
}

func (h *Handler) handleUpsertBookmark(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body struct {
		JobID      string `json:"jobId"`
		Collection string `json:"collection"`
		Note       string `json:"note"`
		Priority   int    `json:"priority"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.JobID = strings.TrimSpace(body.JobID)
	if _, err := database.ParseUUID(body.JobID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid jobId")
		return
	}
	collection := strings.TrimSpace(body.Collection)
	if collection == "" {
		collection = "Shortlist"
	}
	if utf8.RuneCountInString(collection) > 64 {
		httputil.WriteErr(w, http.StatusBadRequest, "collection too long")
		return
	}
	note := strings.TrimSpace(body.Note)
	if utf8.RuneCountInString(note) > 2000 {
		httputil.WriteErr(w, http.StatusBadRequest, "note too long")
		return
	}
	priority := clampBookmarkPriority(body.Priority)
	if visible, verr := h.jobVisibleTo(r.Context(), body.JobID, p.ID); verr != nil {
		httputil.LogAndWriteErr(w, verr, http.StatusInternalServerError, "query failed")
		return
	} else if !visible {
		httputil.WriteErr(w, http.StatusNotFound, "job not found")
		return
	}
	item, err := store.UpsertJobBookmark(r.Context(), p.ID, body.JobID, collection, note, priority)
	if errors.Is(err, errBookmarkTargetNotFound) || database.IsForeignKeyViolation(err) {
		httputil.WriteErr(w, http.StatusNotFound, "job not found")
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"bookmark": item})
}

func (h *Handler) handleDeleteBookmark(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	jobID := strings.TrimSpace(r.PathValue("jobId"))
	if _, err := database.ParseUUID(jobID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid jobId")
		return
	}
	deleted, err := store.DeleteJobBookmark(r.Context(), p.ID, jobID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErr(w, http.StatusNotFound, "bookmark not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

func (h *Handler) handleListMutes(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	items, err := store.ListJobMutes(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"mutes": items})
}

func (h *Handler) handleUpsertMute(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	var body struct {
		Kind        string `json:"kind"`
		TargetID    string `json:"targetId"`
		TargetValue string `json:"targetValue"`
		Reason      string `json:"reason"`
		ReasonCode  string `json:"reasonCode"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	kind := strings.TrimSpace(strings.ToLower(body.Kind))
	targetID := strings.TrimSpace(body.TargetID)
	targetValue := strings.TrimSpace(body.TargetValue)
	switch kind {
	case "job", "company":
		if targetID == "" {
			httputil.WriteErr(w, http.StatusBadRequest, "targetId required for "+kind+" mute")
			return
		}
		if _, err := database.ParseUUID(targetID); err != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid targetId")
			return
		}
	case "keyword":
		if utf8.RuneCountInString(targetValue) < 2 || utf8.RuneCountInString(targetValue) > 80 {
			httputil.WriteErr(w, http.StatusBadRequest, "keyword must be 2-80 characters")
			return
		}
		targetID = ""
	default:
		httputil.WriteErr(w, http.StatusBadRequest, "kind must be job, company, or keyword")
		return
	}
	reason := strings.TrimSpace(body.Reason)
	if utf8.RuneCountInString(reason) > 240 {
		httputil.WriteErr(w, http.StatusBadRequest, "reason too long")
		return
	}
	reasonCode, okCode := normalizeDismissReason(body.ReasonCode)
	if !okCode || (reasonCode != "" && kind != "job") {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid reasonCode")
		return
	}
	item, err := store.UpsertJobMute(r.Context(), p.ID, kind, targetID, targetValue, reason)
	if errors.Is(err, errMuteTargetNotFound) {
		httputil.WriteErr(w, http.StatusNotFound, kind+" not found")
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if reasons, ok := h.repo.(dismissReasonStore); ok && kind == "job" {
		if err := reasons.SetJobMuteReasonCode(r.Context(), item.ID, p.ID, reasonCode); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
			return
		}
		item.ReasonCode = reasonCode
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"mute": item})
}

func (h *Handler) handleDeleteMute(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	deleted, err := store.DeleteJobMute(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErr(w, http.StatusNotFound, "mute not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

func (h *Handler) handleJobSourceSightings(w http.ResponseWriter, r *http.Request) {
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	if h.visibleJobDetail(w, r, id) == nil {
		return
	}
	canonicalID, sightings, err := store.ListJobSourceSightings(r.Context(), id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	visible := make([]JobSourceSightingDTO, 0, len(sightings))
	for _, sighting := range sightings {
		if !sighting.Hidden {
			visible = append(visible, sighting)
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"canonicalJobId": canonicalID,
		"sources":        visible,
	})
}

func (h *Handler) handleSimilarJobs(w http.ResponseWriter, r *http.Request) {
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	if h.visibleJobDetail(w, r, id) == nil {
		return
	}
	limit := parseBoundedInt(r.URL.Query().Get("limit"), 8, 1, 24)
	items, err := store.ListSimilarJobs(r.Context(), id, limit)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"jobs": items})
}

// --- Shared helpers & Repository implementations ---

func parseBoundedInt(raw string, def, minV, maxV int) int {
	if strings.TrimSpace(raw) == "" {
		return def
	}
	n, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil {
		return def
	}
	if n < minV {
		return minV
	}
	if n > maxV {
		return maxV
	}
	return n
}

// clampBookmarkPriority keeps a bookmark priority inside the column's check
// (0..3, migration 392); out-of-range input used to fail the insert with a 500.
func clampBookmarkPriority(p int) int {
	if p < 0 {
		return 0
	}
	if p > 3 {
		return 3
	}
	return p
}

func pgInt4Ptr(v pgtype.Int4) *int {
	if !v.Valid {
		return nil
	}
	n := int(v.Int32)
	return &n
}

func pgTimestamptzPtr(v pgtype.Timestamptz) *time.Time {
	if !v.Valid {
		return nil
	}
	t := v.Time
	return &t
}
