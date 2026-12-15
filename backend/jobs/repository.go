package jobs

import (
	"context"
	"log/slog"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// Repository wraps the sqlc queries for jobs.
type Repository struct {
	db            *database.DB
	serialCatalog bool
	// catalogTx is the no-parallel read transaction the catalog retry runs
	// in; raw catalog reads use it so they get the same plan settings.
	catalogTx pgx.Tx
}

func NewRepository(db *database.DB) *Repository { return &Repository{db: db} }

func (r *Repository) ListCompanies(ctx context.Context) ([]Company, error) {
	rows, err := r.db.Q.ListJobtraceCompanies(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]Company, len(rows))
	for i, row := range rows {
		c := Company{
			ID:             row.CID,
			Name:           row.Name,
			Slug:           row.Slug,
			ATSProvider:    row.AtsProvider,
			BoardToken:     row.BoardToken,
			PollEnabled:    row.PollEnabled,
			AutoCreated:    row.AutoCreated,
			LogoURL:        row.LogoUrl,
			ActiveJobCount: int(row.ActiveJobCount),
			CreatedAt:      database.PgTimestamptzTime(row.CreatedAt),
		}
		if row.LastPolledAt.Valid {
			t := row.LastPolledAt.Time
			c.LastPolledAt = &t
		}
		if row.LastListingComplete.Valid {
			complete := row.LastListingComplete.Bool
			c.LastListingComplete = &complete
		}
		c.LastPollStatus = row.LastPollStatus
		c.LastError = row.LastError
		c.ConsecutiveFailures = int(row.ConsecutiveFailures)
		out[i] = c
	}
	return out, nil
}

func (r *Repository) GetCompany(ctx context.Context, id string) (*Company, error) {
	uid, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	row, err := r.db.Q.GetJobtraceCompanyByID(ctx, uid)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	c := companyFromDetailRow(row)
	return &c, nil
}

func companyFromDetailRow(row postgres.GetJobtraceCompanyByIDRow) Company {
	c := Company{
		ID:                   row.CID,
		Name:                 row.Name,
		Slug:                 row.Slug,
		ATSProvider:          row.AtsProvider,
		BoardToken:           row.BoardToken,
		CareersURL:           row.CareersUrl,
		PollEnabled:          row.PollEnabled,
		AutoCreated:          row.AutoCreated,
		LogoURL:              row.LogoUrl,
		ActiveJobCount:       int(row.ActiveJobCount),
		LastUpdatedJobsCount: int(row.LastUpdatedJobsCount),
		CreatedAt:            database.PgTimestamptzTime(row.CreatedAt),
	}
	if row.LastPolledAt.Valid {
		t := row.LastPolledAt.Time
		c.LastPolledAt = &t
	}
	return c
}

// GetCompanyProfile returns the public employer profile for a board id or slug.
// When the board is unresolved, it kickstarts resolve+enrich at urgent priority.
func (r *Repository) GetCompanyProfile(ctx context.Context, idOrSlug string) (*CompanyProfile, error) {
	idOrSlug = strings.TrimSpace(idOrSlug)
	if idOrSlug == "" {
		return nil, nil
	}

	var (
		id               string
		boardID          string
		slug             string
		name             string
		logoURL          string
		websiteURL       string
		careersURL       string
		linkedinURL      string
		shortDescription string
		industry         string
		employeeRange    string
		hqCity           string
		hqRegion         string
		hqCountry        string
		domain           string
		enrichmentStatus string
		activeJobCount   int32
		resolved         bool
	)

	if uid, err := database.ParseUUID(idOrSlug); err == nil {
		row, err := r.db.Q.GetCompanyProfileByBoardID(ctx, uid)
		if database.IsNoRows(err) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		id, boardID, slug, name = row.ID, row.BoardID, row.Slug, row.Name
		logoURL, websiteURL, careersURL, linkedinURL = row.LogoUrl, row.WebsiteUrl, row.CareersUrl, row.LinkedinUrl
		shortDescription, industry, employeeRange = row.ShortDescription, row.Industry, row.EmployeeRange
		hqCity, hqRegion, hqCountry, domain = row.HqCity, row.HqRegion, row.HqCountry, row.Domain
		enrichmentStatus, activeJobCount, resolved = row.EnrichmentStatus, row.ActiveJobCount, row.Resolved
	} else {
		row, err := r.db.Q.GetCompanyProfileBySlug(ctx, idOrSlug)
		if database.IsNoRows(err) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		id, boardID, slug, name = row.ID, row.BoardID, row.Slug, row.Name
		logoURL, websiteURL, careersURL, linkedinURL = row.LogoUrl, row.WebsiteUrl, row.CareersUrl, row.LinkedinUrl
		shortDescription, industry, employeeRange = row.ShortDescription, row.Industry, row.EmployeeRange
		hqCity, hqRegion, hqCountry, domain = row.HqCity, row.HqRegion, row.HqCountry, row.Domain
		enrichmentStatus, activeJobCount, resolved = row.EnrichmentStatus, row.ActiveJobCount, row.Resolved
	}

	if !resolved {
		startBoardResolve(boardID, func() {
			bg, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			_ = ingest.ResolveBoardToCanonical(bg, r.db, boardID, 0)
		})
	} else if id != "" && firstEnrichmentBump(id, time.Now()) {
		// Bump enrichment priority in one round-trip when a user opens the popover.
		if cid, err := database.ParseUUID(id); err == nil {
			_, _ = r.db.Pool().Exec(ctx, `
				insert into linear_job.company_enrichment_queue (company_id, source, status, priority, next_attempt_at)
				select $1::uuid, s, 'pending', 0, now()
				from unnest(ARRAY['domain', 'website', 'wikidata', 'logo']) as s
				on conflict (company_id, source) do update
				  set priority = least(linear_job.company_enrichment_queue.priority, excluded.priority),
				      status = case
				        when linear_job.company_enrichment_queue.status in ('done', 'skipped')
				          and excluded.priority < linear_job.company_enrichment_queue.priority
				          then 'pending'
				        else linear_job.company_enrichment_queue.status
				      end,
				      next_attempt_at = case
				        when linear_job.company_enrichment_queue.status in ('done', 'skipped')
				          and excluded.priority < linear_job.company_enrichment_queue.priority
				          then now()
				        else linear_job.company_enrichment_queue.next_attempt_at
				      end,
				      updated_at = now()
			`, cid)
		}
	}

	active := int(activeJobCount)
	if resolved && id != "" {
		if cid, err := database.ParseUUID(id); err == nil {
			if n, err := r.db.Q.CountActiveJobsForCanonical(ctx, cid); err == nil {
				active = int(n)
			}
		}
	}
	return &CompanyProfile{
		ID:               id,
		BoardID:          boardID,
		Slug:             slug,
		Name:             name,
		LogoURL:          logoURL,
		WebsiteURL:       websiteURL,
		CareersURL:       careersURL,
		LinkedinURL:      linkedinURL,
		ShortDescription: shortDescription,
		Industry:         industry,
		EmployeeRange:    employeeRange,
		HQCity:           hqCity,
		HQRegion:         hqRegion,
		HQCountry:        hqCountry,
		Domain:           domain,
		EnrichmentStatus: enrichmentStatus,
		ActiveJobCount:   active,
		Resolved:         resolved,
	}, nil
}

// enrichmentBumps remembers the companies a profile view re-queued lately. The
// route is public and the bump is four upserts that also send a failed source
// straight back to the queue, so bumping on every view let a crawler or a
// popular company turn reads into writes and re-fetch third-party sites
// without backoff.
var enrichmentBumps = struct {
	sync.Mutex
	at map[string]time.Time
}{at: map[string]time.Time{}}

const (
	enrichmentBumpInterval = time.Hour
	maxEnrichmentBumps     = 10000
)

func firstEnrichmentBump(companyID string, now time.Time) bool {
	enrichmentBumps.Lock()
	defer enrichmentBumps.Unlock()
	if at, ok := enrichmentBumps.at[companyID]; ok && now.Sub(at) < enrichmentBumpInterval {
		return false
	}
	if len(enrichmentBumps.at) >= maxEnrichmentBumps {
		enrichmentBumps.at = make(map[string]time.Time, 1024)
	}
	enrichmentBumps.at[companyID] = now
	return true
}

// boardResolveSlots bounds the detached resolves public profile reads start.
// Each one holds pool connections for up to 30s, and the route is public: one
// goroutine per request let a crawler, or a popular unresolved board, park an
// unbounded number of them and drain the pool.
var (
	boardResolveSlots    = make(chan struct{}, 4)
	boardResolveInFlight sync.Map
)

// startBoardResolve runs resolve in the background unless that board is
// already resolving or every slot is busy; a skipped board resolves on a
// later view or in the enrichment loop.
func startBoardResolve(boardID string, resolve func()) bool {
	if _, busy := boardResolveInFlight.LoadOrStore(boardID, struct{}{}); busy {
		return false
	}
	select {
	case boardResolveSlots <- struct{}{}:
	default:
		boardResolveInFlight.Delete(boardID)
		return false
	}
	go func() {
		defer boardResolveInFlight.Delete(boardID)
		defer func() { <-boardResolveSlots }()
		// User-traffic-triggered, not a scheduled worker: an unrecovered panic
		// here would crash the whole API process.
		defer func() {
			if r := recover(); r != nil {
				slog.Error("jobs: resolve board to canonical panicked; recovered",
					"board_id", boardID, "panic", r, "stack", string(debug.Stack()))
			}
		}()
		resolve()
	}()
	return true
}

// UpdateCompany applies an operator edit; nil fields keep their value.
func (r *Repository) UpdateCompany(ctx context.Context, id string, upd CompanyUpdate) (bool, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	params := postgres.UpdateJobtraceCompanyParams{ID: uid}
	if upd.Name != nil {
		params.Name = pgtype.Text{String: *upd.Name, Valid: true}
	}
	if upd.ATSProvider != nil {
		params.AtsProvider = pgtype.Text{String: *upd.ATSProvider, Valid: true}
	}
	if upd.BoardToken != nil {
		params.BoardToken = pgtype.Text{String: *upd.BoardToken, Valid: true}
	}
	if upd.PollEnabled != nil {
		params.PollEnabled = pgtype.Bool{Bool: *upd.PollEnabled, Valid: true}
	}
	n, err := r.db.Q.UpdateJobtraceCompany(ctx, params)
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (r *Repository) DeleteCompany(ctx context.Context, id string) (bool, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteJobtraceCompany(ctx, uid)
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

// allCompaniesForPollCap bounds this "give me effectively everything" caller
// of ListJobtraceCompaniesForPoll at a single generous page (the admin
// poll-now handler runs a paced ingest.RunBoardSweep instead). Unlike the scheduled poll loop
// (ingest.runAllCompanies, which takes a small per-tick batch and relies on
// the query's last_polled_at self-cursoring to resume next tick), these
// callers want one-shot "everything" semantics — and since last_polled_at
// only advances for rows actually processed, repeatedly re-querying with the
// same cap in a tight loop would re-return already-seen rows instead of
// terminating, so this stays a single call rather than a drain loop. Beyond
// this cap a caller only sees the stalest allCompaniesForPollCap companies;
// call again after they've been processed (and so sunk to the back) to reach
// the rest.
const allCompaniesForPollCap = 5000

func (r *Repository) ListCompaniesForPoll(ctx context.Context) ([]Company, error) {
	rows, err := r.db.Q.ListJobtraceCompaniesForPoll(ctx, allCompaniesForPollCap)
	if err != nil {
		return nil, err
	}
	out := make([]Company, len(rows))
	for i, row := range rows {
		c := Company{
			ID:          row.ID,
			Name:        row.Name,
			Slug:        row.Slug,
			ATSProvider: row.AtsProvider,
			BoardToken:  row.BoardToken,
			PollEnabled: row.PollEnabled,
			CreatedAt:   database.PgTimestamptzTime(row.CreatedAt),
		}
		if row.LastPolledAt.Valid {
			t := row.LastPolledAt.Time
			c.LastPolledAt = &t
		}
		out[i] = c
	}
	return out, nil
}

// UpsertCompany adds/updates a curated, actively-polled ATS company (as
// opposed to the auto-discovered aggregator companies RunAggregatorPoll
// creates directly via db.Q.UpsertJobtraceCompany — package ingest can't
// call this method without an import cycle, since jobs imports ingest).
func (r *Repository) UpsertCompany(ctx context.Context, name, slug, atsProvider, boardToken string) (Company, error) {
	row, err := r.db.Q.UpsertJobtraceCompany(ctx, postgres.UpsertJobtraceCompanyParams{
		Name:        name,
		Slug:        slug,
		AtsProvider: atsProvider,
		BoardToken:  boardToken,
		PollEnabled: true,
		AutoCreated: false,
		LogoUrl:     "",
	})
	if err != nil {
		return Company{}, err
	}
	ingest.ResolveBoardBestEffort(ctx, r.db, row.ID)
	c := Company{
		ID:          row.ID,
		Name:        row.Name,
		Slug:        row.Slug,
		ATSProvider: row.AtsProvider,
		BoardToken:  row.BoardToken,
		PollEnabled: row.PollEnabled,
		AutoCreated: row.AutoCreated,
		LogoURL:     row.LogoUrl,
		CreatedAt:   database.PgTimestamptzTime(row.CreatedAt),
	}
	if row.LastPolledAt.Valid {
		t := row.LastPolledAt.Time
		c.LastPolledAt = &t
	}
	return c, nil
}

func (r *Repository) TouchCompanyPolled(ctx context.Context, id string) error {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return err
	}
	return r.db.Q.TouchJobtraceCompanyPolled(ctx, uid)
}

func (r *Repository) Stats(ctx context.Context) (Stats, error) {
	row, err := r.db.Q.JobtraceStats(ctx)
	if err != nil {
		return Stats{}, err
	}
	return Stats{
		NewToday:     int(row.NewToday),
		UpdatedToday: int(row.UpdatedToday),
		ActiveTotal:  int(row.ActiveTotal),
		HighGhost:    int(row.HighGhost),
	}, nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}
