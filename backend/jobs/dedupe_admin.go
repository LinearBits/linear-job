package jobs

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type duplicateClusterJobDTO struct {
	ExternalID     string    `json:"externalId"`
	ID             string    `json:"id"`
	CompanyID      string    `json:"companyId"`
	CompanyName    string    `json:"companyName"`
	Provider       string    `json:"provider"`
	Title          string    `json:"title"`
	Location       string    `json:"location"`
	Remote         bool      `json:"remote"`
	ApplyURL       string    `json:"applyUrl"`
	IsCanonical    bool      `json:"isCanonical"`
	SourcePriority int32     `json:"sourcePriority"`
	SalaryMin      *int32    `json:"salaryMin,omitempty"`
	SalaryMax      *int32    `json:"salaryMax,omitempty"`
	SalaryCurrency string    `json:"salaryCurrency,omitempty"`
	LastSeenAt     time.Time `json:"lastSeenAt"`
}

type duplicateClusterDTO struct {
	RequisitionConflict bool                     `json:"requisitionConflict"`
	CanonicalID         string                   `json:"canonicalId"`
	Title               string                   `json:"title"`
	Location            string                   `json:"location"`
	Remote              bool                     `json:"remote"`
	ApplyURL            string                   `json:"applyUrl"`
	SourcePriority      int32                    `json:"sourcePriority"`
	CompanyID           string                   `json:"companyId"`
	CompanyName         string                   `json:"companyName"`
	PrimaryProvider     string                   `json:"primaryProvider"`
	DuplicateCount      int32                    `json:"duplicateCount"`
	DuplicateProviders  []string                 `json:"duplicateProviders"`
	Members             []duplicateClusterJobDTO `json:"members"`
}

var errSuggestionReviewed = errors.New("this suggestion has already been reviewed")

func (h *Handler) promoteVerifiedSuggestion(
	ctx context.Context,
	suggestionID, companyName, careersURL, provider, token string,
	liveCount *int,
	discoverySummary string,
) (Company, bool, error) {
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		return Company{}, false, errors.New("database not available")
	}
	sid, err := database.ParseUUID(suggestionID)
	if err != nil {
		return Company{}, false, err
	}
	tx, err := repo.db.Pool().Begin(ctx)
	if err != nil {
		return Company{}, false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var status string
	if err := tx.QueryRow(ctx, `select status from linear_job.jobtrace_company_suggestions where id = $1 for update`, sid).Scan(&status); err != nil {
		return Company{}, false, err
	}
	if status != "pending" {
		return Company{}, false, errSuggestionReviewed
	}
	q := repo.db.Q.WithTx(tx)
	promoted, err := ensureCuratedBoard(ctx, tx, q, companyName, careersURL, provider, token)
	if err != nil {
		return Company{}, false, err
	}
	cid, err := database.ParseUUID(promoted.ID)
	if err != nil {
		return Company{}, false, err
	}
	var liveVal pgtype.Int4
	if liveCount != nil {
		liveVal = pgtype.Int4{Int32: int32(*liveCount), Valid: true}
	}
	if _, err := q.ReviewCompanySuggestion(ctx, postgres.ReviewCompanySuggestionParams{
		ID: sid, Status: "approved", DetectedProvider: provider, DetectedToken: token,
		PromotedCompanyID: cid, LiveJobCount: liveVal, DiscoverySummary: discoverySummary,
	}); err != nil {
		return Company{}, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Company{}, false, err
	}
	ingest.ResolveBoardBestEffort(ctx, repo.db, promoted.ID)
	if ingest.DisabledATSProviders(ctx, repo.db)[provider] {
		return promoted, false, nil
	}
	return promoted, h.triggerCompanyPollAsync(promoted), nil
}

func (h *Handler) upsertCompanySafeSlug(ctx context.Context, companyName, careersURL, provider, token string) (Company, error) {
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		return h.repo.UpsertCompany(ctx, companyName, slugifyCompanyName(companyName), provider, token)
	}
	tx, err := repo.db.Pool().Begin(ctx)
	if err != nil {
		return Company{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	company, err := ensureCuratedBoard(ctx, tx, repo.db.Q.WithTx(tx), companyName, careersURL, provider, token)
	if err != nil {
		return Company{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Company{}, err
	}
	ingest.ResolveBoardBestEffort(ctx, repo.db, company.ID)
	h.triggerCompanyPollAsync(company)
	return company, nil
}

func ensureCuratedBoard(ctx context.Context, tx pgx.Tx, q *postgres.Queries, companyName, careersURL, provider, token string) (Company, error) {
	key := "jobs:company:" + provider + ":" + strings.ToLower(token)
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended($1, 0))`, key); err != nil {
		return Company{}, err
	}
	existing, err := q.FindJobtraceCompanyByProviderToken(ctx, postgres.FindJobtraceCompanyByProviderTokenParams{
		Column1: provider, Column2: token,
	})
	if err != nil && !database.IsNoRows(err) {
		return Company{}, err
	}
	id := existing.ID
	base := firstNonEmpty(slugifyCompanyName(companyName), slugifyCompanyName(token), "company")
	for attempt := 0; id == "" && attempt < 100; attempt++ {
		slug := base
		if attempt == 1 {
			slug = base + "-" + slugifyCompanyName(provider)
		} else if attempt > 1 {
			slug = base + "-" + slugifyCompanyName(provider) + "-" + strconv.Itoa(attempt)
		}
		id, err = q.InsertCuratedJobtraceCompany(ctx, postgres.InsertCuratedJobtraceCompanyParams{
			Name: companyName, Slug: slug, AtsProvider: provider, BoardToken: token, CareersUrl: careersURL,
		})
		if err != nil && !database.IsNoRows(err) {
			return Company{}, err
		}
	}
	uid, err := database.ParseUUID(id)
	if err != nil {
		return Company{}, errors.New("could not allocate a company board")
	}
	if careersURL != "" {
		if _, err := tx.Exec(ctx, `update linear_job.jobtrace_companies set careers_url = $2 where id = $1 and careers_url = ''`, uid, careersURL); err != nil {
			return Company{}, err
		}
	}
	row, err := q.GetJobtraceCompanyByID(ctx, uid)
	if err != nil {
		return Company{}, err
	}
	return companyFromDetailRow(row), nil
}

func (h *Handler) handleAdminDiscoverCompany(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	var body struct {
		CareersURL string `json:"careersUrl"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	careersURL := strings.TrimSpace(body.CareersURL)
	if careersURL == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "careersUrl is required")
		return
	}
	if !strings.Contains(careersURL, "://") {
		careersURL = "https://" + careersURL
	}
	if err := validatePublicHTTPURL(careersURL, false); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "careersUrl invalid: "+err.Error())
		return
	}
	dctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	discovered, err := ingest.DiscoverCompanyCareerSource(dctx, careersURL)
	if err != nil {
		httputil.WriteErr(w, http.StatusUnprocessableEntity, err.Error())
		return
	}

	var existingCompany *companyResponse
	if repo, ok := h.repo.(*Repository); ok && repo.db != nil && discovered.Provider != "" && discovered.BoardToken != "" {
		if row, qerr := repo.db.Q.FindJobtraceCompanyByProviderToken(r.Context(), postgres.FindJobtraceCompanyByProviderTokenParams{
			Column1: discovered.Provider,
			Column2: discovered.BoardToken,
		}); qerr == nil && row.ID != "" {
			if c, cerr := repo.GetCompany(r.Context(), row.ID); cerr == nil && c != nil {
				resp := toCompanyResponse(*c)
				existingCompany = &resp
			}
		}
	}

	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"discovery":       discovered,
		"existingCompany": existingCompany,
	})
}

func (h *Handler) handleAdminListCompanySuggestions(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	statusFilter := strings.TrimSpace(r.URL.Query().Get("status"))
	limit := parseBoundedInt(r.URL.Query().Get("limit"), 100, 1, 100)
	offset := parseBoundedInt(r.URL.Query().Get("offset"), 0, 0, 10_000_000)
	var total, pending int
	if err := repo.db.Pool().QueryRow(r.Context(), `
select count(*), count(*) filter (where status = 'pending')
from linear_job.jobtrace_company_suggestions where $1 = '' or status = $1`, statusFilter).Scan(&total, &pending); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	rows, err := repo.db.Q.ListCompanySuggestionsAdmin(r.Context(), postgres.ListCompanySuggestionsAdminParams{
		StatusFilter: statusFilter, PageLimit: int32(limit), PageOffset: int32(offset),
	})
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	out := make([]CompanySuggestionDTO, len(rows))
	for i, row := range rows {
		out[i] = CompanySuggestionDTO{
			ID:                row.SID,
			CompanyName:       row.CompanyName,
			CareersURL:        row.CareersUrl,
			DetectedProvider:  row.DetectedProvider,
			DetectedToken:     row.DetectedToken,
			Status:            row.Status,
			Notes:             row.Notes,
			PromotedCompanyID: row.PromotedCompanyID,
			DiscoverySummary:  row.DiscoverySummary,
			LiveJobCount:      suggestionLiveCount(row.LiveJobCount, row.DiscoverySummary),
			CreatedAt:         database.PgTimestamptzTime(row.CreatedAt),
			ReviewedAt:        pgTimestamptzPtr(row.ReviewedAt),
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"suggestions": out, "total": total, "pending": pending})
}

func (h *Handler) handleAdminApproveCompanySuggestion(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	sid, err := database.ParseUUID(r.PathValue("id"))
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid suggestion id")
		return
	}
	existing, err := repo.db.Q.GetCompanySuggestionByID(r.Context(), sid)
	if err != nil {
		if database.IsNoRows(err) {
			httputil.WriteErr(w, http.StatusNotFound, "suggestion not found")
			return
		}
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if existing.Status != "pending" {
		httputil.WriteErr(w, http.StatusConflict, errSuggestionReviewed.Error())
		return
	}

	var body struct {
		CompanyName string `json:"companyName"`
		ATSProvider string `json:"atsProvider"`
		BoardToken  string `json:"boardToken"`
		CareersURL  string `json:"careersUrl"`
	}
	if r.Body != nil && r.ContentLength != 0 {
		if !decodeJSONBody(w, r, &body) {
			return
		}
	}
	name := firstNonEmpty(strings.TrimSpace(body.CompanyName), existing.CompanyName)
	careersURL := firstNonEmpty(strings.TrimSpace(body.CareersURL), existing.CareersUrl)
	provider := firstNonEmpty(strings.TrimSpace(body.ATSProvider), existing.DetectedProvider)
	token := firstNonEmpty(strings.TrimSpace(body.BoardToken), existing.DetectedToken)
	liveVal := suggestionLiveCount(existing.LiveJobCount, existing.DiscoverySummary)
	summary := existing.DiscoverySummary

	if provider == "" || token == "" {
		dctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		discovered, derr := ingest.DiscoverCompanyCareerSource(dctx, careersURL)
		cancel()
		if derr != nil {
			httputil.WriteErr(w, http.StatusBadRequest, "could not discover provider/token: "+derr.Error())
			return
		}
		provider = firstNonEmpty(provider, discovered.Provider)
		token = firstNonEmpty(token, discovered.BoardToken)
		careersURL = firstNonEmpty(discovered.CareersURL, careersURL)
		liveVal = &discovered.LiveJobCount
		summary = discovered.Summary
	}
	if !ingest.IsATSProvider(provider) || !ingest.ValidBoardToken(provider, token) {
		httputil.WriteErr(w, http.StatusBadRequest, "resolved provider or board token is invalid")
		return
	}

	promoted, pollRequested, err := h.promoteVerifiedSuggestion(r.Context(), existing.ID, name, careersURL, provider, token, liveVal, summary)
	if errors.Is(err, errSuggestionReviewed) {
		httputil.WriteErr(w, http.StatusConflict, errSuggestionReviewed.Error())
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "promote failed")
		return
	}
	updated, err := repo.db.Q.GetCompanySuggestionByID(r.Context(), sid)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"company":       toCompanyResponse(promoted),
		"pollRequested": pollRequested,
		"suggestion": CompanySuggestionDTO{
			ID:                updated.ID,
			CompanyName:       updated.CompanyName,
			CareersURL:        updated.CareersUrl,
			DetectedProvider:  updated.DetectedProvider,
			DetectedToken:     updated.DetectedToken,
			Status:            updated.Status,
			Notes:             updated.Notes,
			PromotedCompanyID: updated.PromotedCompanyID,
			DiscoverySummary:  updated.DiscoverySummary,
			LiveJobCount:      suggestionLiveCount(updated.LiveJobCount, updated.DiscoverySummary),
			CreatedAt:         database.PgTimestamptzTime(updated.CreatedAt),
			ReviewedAt:        pgTimestamptzPtr(updated.ReviewedAt),
		},
	})
}

func (h *Handler) handleAdminRejectCompanySuggestion(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	sid, err := database.ParseUUID(r.PathValue("id"))
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid suggestion id")
		return
	}
	var body struct {
		Status string `json:"status"`
		Notes  string `json:"notes"`
	}
	if r.Body != nil && r.ContentLength != 0 {
		if !decodeJSONBody(w, r, &body) {
			return
		}
	}
	status := strings.TrimSpace(body.Status)
	if status != "duplicate" {
		status = "rejected"
	}
	row, err := repo.db.Q.ReviewCompanySuggestion(r.Context(), postgres.ReviewCompanySuggestionParams{
		ID:                sid,
		Status:            status,
		PromotedCompanyID: pgtype.UUID{},
		Notes:             strings.TrimSpace(body.Notes),
	})
	if err != nil {
		if database.IsNoRows(err) {
			if _, lookupErr := repo.db.Q.GetCompanySuggestionByID(r.Context(), sid); database.IsNoRows(lookupErr) {
				httputil.WriteErr(w, http.StatusNotFound, "suggestion not found")
			} else if lookupErr != nil {
				httputil.LogAndWriteErr(w, lookupErr, http.StatusInternalServerError, "query failed")
			} else {
				httputil.WriteErr(w, http.StatusConflict, errSuggestionReviewed.Error())
			}
			return
		}
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"suggestion": CompanySuggestionDTO{
			ID:                row.ID,
			CompanyName:       row.CompanyName,
			CareersURL:        row.CareersUrl,
			DetectedProvider:  row.DetectedProvider,
			DetectedToken:     row.DetectedToken,
			Status:            row.Status,
			Notes:             row.Notes,
			PromotedCompanyID: row.PromotedCompanyID,
			DiscoverySummary:  row.DiscoverySummary,
			CreatedAt:         database.PgTimestamptzTime(row.CreatedAt),
			ReviewedAt:        pgTimestamptzPtr(row.ReviewedAt),
		},
	})
}

func (h *Handler) handleAdminListDuplicates(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	clusterRows, err := repo.db.Q.ListDuplicateJobClusters(r.Context(), 50)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	canonicalIDs := make([]string, 0, len(clusterRows))
	for _, c := range clusterRows {
		canonicalIDs = append(canonicalIDs, c.CanonicalID)
	}
	membersByCluster, err := repo.listClusterMembers(r.Context(), canonicalIDs)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	clusters := make([]duplicateClusterDTO, 0, len(clusterRows))
	for _, c := range clusterRows {
		members := membersByCluster[c.CanonicalID]
		if members == nil {
			members = []duplicateClusterJobDTO{}
		}
		clusters = append(clusters, duplicateClusterDTO{
			RequisitionConflict: c.RequisitionConflict,
			CanonicalID:         c.CanonicalID,
			Title:               c.Title,
			Location:            c.Location,
			Remote:              c.Remote,
			ApplyURL:            c.ApplyUrl,
			SourcePriority:      c.SourcePriority,
			CompanyID:           c.CompanyID,
			CompanyName:         c.CompanyName,
			PrimaryProvider:     c.PrimaryProvider,
			DuplicateCount:      c.DuplicateCount,
			DuplicateProviders:  c.DuplicateProviders,
			Members:             members,
		})
	}
	companyCandidates, err := ingest.FindDuplicateCompanyCandidates(r.Context(), repo.db, 50)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "company candidate query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"jobClusters":       clusters,
		"companyCandidates": companyCandidates,
	})
}

// clusterMembersSQL lists the jobs of many clusters in one read, each row
// tagged with the canonical id it was listed under.
const clusterMembersSQL = `
select
  k.canonical_id::text,
  j.id::text,
  j.company_id::text,
  c.name,
  c.ats_provider,
  j.title,
  j.external_id,
  j.location,
  j.remote,
  j.apply_url,
  j.is_canonical,
  j.source_priority,
  j.salary_min,
  j.salary_max,
  j.salary_currency,
  j.last_seen_at
from unnest($1::uuid[]) as k(canonical_id)
join linear_job.jobtrace_jobs j on j.id = k.canonical_id or j.canonical_job_id = k.canonical_id
join linear_job.jobtrace_companies c on c.id = j.company_id
order by k.canonical_id, j.is_canonical desc, j.source_priority desc, j.first_seen_at asc`

// listClusterMembers reads every listed cluster's jobs at once: one query per
// cluster made the duplicates page 51 round trips, and a failed one silently
// dropped that cluster's members.
func (r *Repository) listClusterMembers(ctx context.Context, canonicalIDs []string) (map[string][]duplicateClusterJobDTO, error) {
	out := make(map[string][]duplicateClusterJobDTO, len(canonicalIDs))
	if len(canonicalIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, clusterMembersSQL, canonicalIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var cluster string
		var m duplicateClusterJobDTO
		if err := rows.Scan(&cluster, &m.ID, &m.CompanyID, &m.CompanyName, &m.Provider, &m.Title, &m.ExternalID,
			&m.Location, &m.Remote, &m.ApplyURL, &m.IsCanonical, &m.SourcePriority, &m.SalaryMin, &m.SalaryMax,
			&m.SalaryCurrency, &m.LastSeenAt); err != nil {
			return nil, err
		}
		out[cluster] = append(out[cluster], m)
	}
	return out, rows.Err()
}
