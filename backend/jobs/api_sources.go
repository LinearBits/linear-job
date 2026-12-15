package jobs

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// companyResponse is the public-facing representation of a company.
// It omits board_token (internal ATS credential).
type companyResponse struct {
	LastListingComplete  *bool   `json:"lastListingComplete,omitempty"`
	ID                   string  `json:"id"`
	Name                 string  `json:"name"`
	Slug                 string  `json:"slug"`
	ATSProvider          string  `json:"atsProvider"`
	BoardToken           string  `json:"boardToken"`
	CareersURL           string  `json:"careersUrl,omitempty"`
	PollEnabled          bool    `json:"pollEnabled"`
	AutoCreated          bool    `json:"autoCreated"`
	LogoURL              string  `json:"logoUrl"`
	ActiveJobCount       int     `json:"activeJobCount"`
	LastUpdatedJobsCount int     `json:"lastUpdatedJobsCount,omitempty"`
	LastPolledAt         *string `json:"lastPolledAt,omitempty"`
	LastPollStatus       string  `json:"lastPollStatus,omitempty"`
	LastError            string  `json:"lastError,omitempty"`
	ConsecutiveFailures  int     `json:"consecutiveFailures,omitempty"`
	CreatedAt            string  `json:"createdAt"`
}

func toCompanyResponse(c Company) companyResponse {
	r := companyResponse{
		LastListingComplete:  c.LastListingComplete,
		ID:                   c.ID,
		Name:                 c.Name,
		Slug:                 c.Slug,
		ATSProvider:          c.ATSProvider,
		BoardToken:           c.BoardToken,
		CareersURL:           c.CareersURL,
		PollEnabled:          c.PollEnabled,
		AutoCreated:          c.AutoCreated,
		LogoURL:              c.LogoURL,
		ActiveJobCount:       c.ActiveJobCount,
		LastUpdatedJobsCount: c.LastUpdatedJobsCount,
		LastPollStatus:       c.LastPollStatus,
		LastError:            c.LastError,
		ConsecutiveFailures:  c.ConsecutiveFailures,
		CreatedAt:            c.CreatedAt.Format("2006-01-02T15:04:05Z07:00"),
	}
	if c.LastPolledAt != nil {
		s := c.LastPolledAt.Format("2006-01-02T15:04:05Z07:00")
		r.LastPolledAt = &s
	}
	return r
}

const (
	maxConcurrentCompanyBackgroundTasks = 4
	adminPollTimeout                    = 30 * time.Minute
	adminLogoEnrichTimeout              = 15 * time.Minute
	companyRepollTimeout                = 5 * time.Minute
	companyLogoEnrichTimeout            = 2 * time.Minute
	autoCompanyPollTimeout              = 3 * time.Minute
)

type handlerBackgroundTasks struct {
	mu                      sync.Mutex
	baseCtx                 context.Context
	closed                  bool
	wg                      sync.WaitGroup
	companySem              chan struct{}
	companyPollRunning      map[string]bool
	companyLogoRunning      map[string]bool
	sourcePollRunning       map[string]bool
	adminPollRunning        atomic.Bool
	dedupeSweepRunning      atomic.Bool
	adminEnrichLogosRunning atomic.Bool
}

func newHandlerBackgroundTasks() *handlerBackgroundTasks {
	return &handlerBackgroundTasks{
		companySem:         make(chan struct{}, maxConcurrentCompanyBackgroundTasks),
		companyPollRunning: make(map[string]bool),
		companyLogoRunning: make(map[string]bool),
		sourcePollRunning:  make(map[string]bool),
	}
}

func (h *Handler) backgroundTasks() *handlerBackgroundTasks {
	if h.bg == nil {
		// Defensive fallback if a caller constructed &Handler{} directly.
		h.bg = newHandlerBackgroundTasks()
	}
	return h.bg
}

// AwaitBackgroundTasks binds operator background tasks to ctx and waits for
// active tasks to exit on server shutdown.
func (h *Handler) AwaitBackgroundTasks(ctx context.Context) {
	if h == nil {
		return
	}
	bg := h.backgroundTasks()
	bg.mu.Lock()
	bg.baseCtx = ctx
	bg.closed = false
	bg.mu.Unlock()

	<-ctx.Done()

	bg.mu.Lock()
	bg.closed = true
	bg.mu.Unlock()
	bg.wg.Wait()
}

func (h *Handler) spawnBackgroundTask(
	timeout time.Duration,
	onDone func(),
	panicLabel string,
	logAttrs []any,
	fn func(context.Context),
) bool {
	bg := h.backgroundTasks()
	bg.mu.Lock()
	base := bg.baseCtx
	if base == nil {
		base = context.Background()
	}
	if bg.closed || base.Err() != nil {
		bg.mu.Unlock()
		return false
	}
	bg.wg.Add(1)
	bg.mu.Unlock()

	go func() {
		defer bg.wg.Done()
		if onDone != nil {
			defer onDone()
		}
		// A panic inside ingest would otherwise take the whole API process down.
		defer func() {
			if rec := recover(); rec != nil {
				attrs := make([]any, 0, len(logAttrs)+2)
				attrs = append(attrs, logAttrs...)
				attrs = append(attrs, "panic", rec)
				slog.Error(panicLabel, attrs...)
			}
		}()
		ctx, cancel := context.WithTimeout(base, timeout)
		defer cancel()
		fn(ctx)
	}()
	return true
}

func (h *Handler) startCompanyBackgroundTask(
	kind string,
	companyID string,
	timeout time.Duration,
	panicLabel string,
	fn func(context.Context),
) (int, string) {
	bg := h.backgroundTasks()
	bg.mu.Lock()
	inFlight := bg.companyPollRunning
	if kind == "logo" {
		inFlight = bg.companyLogoRunning
	}
	if bg.closed || (bg.baseCtx != nil && bg.baseCtx.Err() != nil) {
		bg.mu.Unlock()
		return http.StatusServiceUnavailable, "server shutting down"
	}
	if inFlight[companyID] {
		bg.mu.Unlock()
		return http.StatusConflict, "a task is already running for this company"
	}
	select {
	case bg.companySem <- struct{}{}:
	default:
		bg.mu.Unlock()
		return http.StatusTooManyRequests, "too many background company tasks running; try again shortly"
	}
	inFlight[companyID] = true
	bg.mu.Unlock()

	release := func() {
		bg.mu.Lock()
		delete(inFlight, companyID)
		bg.mu.Unlock()
		<-bg.companySem
	}
	if !h.spawnBackgroundTask(timeout, release, panicLabel, []any{"company", companyID}, fn) {
		release()
		return http.StatusServiceUnavailable, "server shutting down"
	}
	return 0, ""
}

func (h *Handler) triggerCompanyPollAsync(c Company) bool {
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil || !c.PollEnabled || c.ATSProvider == "" || c.BoardToken == "" {
		return false
	}
	status, _ := h.startCompanyBackgroundTask(
		"poll",
		c.ID,
		autoCompanyPollTimeout,
		"jobs: background company poll panic",
		func(ctx context.Context) {
			pctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
			defer cancel()
			logCompanyPoll("background company poll", c.ID, ingest.PollCompany(pctx, repo.db, c.ID, c.ATSProvider, c.BoardToken))
			// Its own deadline: a poll that used up pctx must not cancel the logo.
			lctx, cancelLogo := context.WithTimeout(ctx, time.Minute)
			defer cancelLogo()
			_ = ingest.EnrichCompanyLogo(lctx, repo.db, c.ID)
		},
	)
	return status == 0
}

// logCompanyPoll reports an operator-started board poll's outcome.
func logCompanyPoll(what, companyID string, err error) {
	switch {
	case errors.Is(err, ingest.ErrCompanyPollBusy):
		slog.Info("jobs: "+what+" skipped; the board is already polling", "company", companyID)
	case err != nil:
		slog.Warn("jobs: "+what+" failed", "company", companyID, "error", err)
	}
}

func (h *Handler) handleListCompanies(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	companies, err := h.repo.ListCompanies(r.Context())
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	resp := make([]companyResponse, len(companies))
	for i, c := range companies {
		resp[i] = toCompanyResponse(c)
	}
	httputil.WriteJSON(w, http.StatusOK, resp)
}

func (h *Handler) handleGetCompanyProfile(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "missing company id")
		return
	}
	profile, err := h.repo.GetCompanyProfile(r.Context(), id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if profile == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, profile)
}

// handleWorkerStatus reports the background poll loops' liveness (admin only).
func (h *Handler) handleWorkerStatus(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"loops": ingest.WorkerStatus()})
}

// handleAdminPoll runs one board sweep and one feed pass now (admin only):
// the next batch of stalest boards (JOBTRACE_POLL_BATCH), paced and skipping
// paused providers, then every feed that is due. Press again to reach the next
// batch; the scheduled loop keeps cycling through the rest.
func (h *Handler) handleAdminPoll(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}

	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	// The scheduled sweep (on whichever replica leads ingest) holds the same
	// advisory lock, so a click during it is refused instead of polling the
	// same boards again in lockstep.
	if ingest.BoardSweepBusy(r.Context(), repo.db) {
		httputil.WriteErr(w, http.StatusConflict, "a board sweep is already running")
		return
	}
	bg := h.backgroundTasks()
	if !bg.adminPollRunning.CompareAndSwap(false, true) {
		httputil.WriteErr(w, http.StatusConflict, "a poll is already running")
		return
	}

	if !h.spawnBackgroundTask(
		adminPollTimeout,
		func() { bg.adminPollRunning.Store(false) },
		"jobs: admin poll panic",
		nil,
		func(ctx context.Context) {
			if !ingest.RunBoardSweep(ctx, repo.db) {
				slog.Info("jobs: admin poll skipped the board sweep; one started meanwhile")
			}
			ingest.RunAggregatorPoll(ctx, repo.db)
		},
	) {
		bg.adminPollRunning.Store(false)
		httputil.WriteErr(w, http.StatusServiceUnavailable, "server shutting down")
		return
	}

	httputil.WriteJSON(w, http.StatusOK, map[string]string{"status": "poll started"})
}

// handleRepollCompany kicks off a single-company re-poll asynchronously and
// returns 202 Accepted (admin only). The HTTP request must not block on
// ProcessCompany — ingest can take many seconds for large boards.
func (h *Handler) handleRepollCompany(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := r.PathValue("id")
	c, err := repo.GetCompany(r.Context(), id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if c == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	companyID, atsProvider, boardToken := c.ID, c.ATSProvider, c.BoardToken
	if status, msg := h.startCompanyBackgroundTask(
		"poll",
		companyID,
		companyRepollTimeout,
		"jobs: company repoll panic",
		func(ctx context.Context) {
			ingest.RefreshSettings(ctx, repo.db)
			logCompanyPoll("company repoll", companyID, ingest.PollCompany(ctx, repo.db, companyID, atsProvider, boardToken))
		},
	); status != 0 {
		httputil.WriteErr(w, status, msg)
		return
	}
	httputil.WriteJSON(w, http.StatusAccepted, map[string]any{
		"status":  "accepted",
		"company": toCompanyResponse(*c),
	})
}
