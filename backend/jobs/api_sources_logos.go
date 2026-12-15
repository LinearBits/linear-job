package jobs

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// handleEnrichCompanyLogo kicks off a single-company logo enrichment
// asynchronously and returns 202 Accepted (admin only), mirroring
// handleRepollCompany. The guarded, upgrade-only write means this can only add
// a logo where one is missing (or a low-confidence guess) — it never overwrites
// a real logo.
func (h *Handler) handleEnrichCompanyLogo(w http.ResponseWriter, r *http.Request) {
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
	companyID := c.ID
	if status, msg := h.startCompanyBackgroundTask(
		"logo",
		companyID,
		companyLogoEnrichTimeout,
		"jobs: company logo enrich panic",
		func(ctx context.Context) {
			if err := ingest.EnrichCompanyLogo(ctx, repo.db, companyID); err != nil {
				slog.Warn("jobs: company logo enrich failed", "company", companyID, "error", err)
			}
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

// handleServeCompanyLogo serves a company's self-hosted logo image bytes from
// our own origin, so the board never hotlinks a third-party logo/favicon
// provider. Public (no auth): a logo is not sensitive and the big company-logo
// cards render for anonymous visitors. Long-cached and ETag-validated, so
// repeat/conditional loads are cheap.
func (h *Handler) handleServeCompanyLogo(w http.ResponseWriter, r *http.Request) {
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	uid, err := database.ParseUUID(r.PathValue("id"))
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid id")
		return
	}
	row, err := repo.db.Q.GetJobtraceCompanyLogoBytes(r.Context(), uid)
	if err != nil {
		if database.IsNoRows(err) {
			httputil.WriteErr(w, http.StatusNotFound, "not found")
			return
		}
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	// Defense-in-depth: only ever serve a known raster type. Anything else
	// (notably a stored image/svg+xml, which could execute script) is downgraded
	// to a non-executable octet-stream so it can never run as a document.
	contentType, safe := ingest.SafeLogoContentType(row.ContentType)
	if !safe {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	if row.Etag != "" {
		w.Header().Set("ETag", row.Etag)
		if etagMatches(r.Header.Get("If-None-Match"), row.Etag) {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	w.Write(row.Bytes)
}

// etagMatches reports whether an If-None-Match header value matches etag. It
// accepts the "*" wildcard and a comma-separated list of validators, tolerating
// the weak-validator "W/" prefix (logos are static bytes, so weak/strong is not
// meaningful here).
func etagMatches(ifNoneMatch, etag string) bool {
	ifNoneMatch = strings.TrimSpace(ifNoneMatch)
	if ifNoneMatch == "" {
		return false
	}
	if ifNoneMatch == "*" {
		return true
	}
	for _, tok := range strings.Split(ifNoneMatch, ",") {
		if strings.TrimPrefix(strings.TrimSpace(tok), "W/") == etag {
			return true
		}
	}
	return false
}

// handleAdminEnrichLogos runs one logo-enrichment pass immediately (admin only),
// guarded so only one runs at a time — mirrors handleAdminPoll.
func (h *Handler) handleAdminEnrichLogos(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	bg := h.backgroundTasks()
	if !bg.adminEnrichLogosRunning.CompareAndSwap(false, true) {
		httputil.WriteErr(w, http.StatusConflict, "a logo enrichment run is already in progress")
		return
	}
	if !h.spawnBackgroundTask(
		adminLogoEnrichTimeout,
		func() { bg.adminEnrichLogosRunning.Store(false) },
		"jobs: admin logo enrichment panic",
		nil,
		func(ctx context.Context) {
			ingest.RunLogoEnrichmentOnce(ctx, repo.db)
		},
	) {
		bg.adminEnrichLogosRunning.Store(false)
		httputil.WriteErr(w, http.StatusServiceUnavailable, "server shutting down")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]string{"status": "logo enrichment started"})
}

type sourceBoardHealth struct {
	Enabled   int `json:"enabled"`
	Succeeded int `json:"succeeded"`
	Failed    int `json:"failed"`
}

// handleListSources returns the DB-configured ingestion sources (aggregator
// enable/disable + per-source cap). Admin only.
func (h *Handler) handleListSources(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	rows, err := repo.db.Q.ListJobtraceSourceConfig(r.Context())
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	boardHealth := make(map[string]sourceBoardHealth)
	healthRows, err := repo.db.Pool().Query(r.Context(), `
select ats_provider,
       count(*) filter (where poll_enabled)::int,
       count(*) filter (where poll_enabled and last_poll_status = 'ok')::int,
       count(*) filter (where poll_enabled and last_poll_status = 'error')::int
from linear_job.jobtrace_companies
group by ats_provider`)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	for healthRows.Next() {
		var source string
		var health sourceBoardHealth
		if err := healthRows.Scan(&source, &health.Enabled, &health.Succeeded, &health.Failed); err != nil {
			healthRows.Close()
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		boardHealth[source] = health
	}
	err = healthRows.Err()
	healthRows.Close()
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	sources := make([]map[string]any, 0, len(rows))
	for _, s := range rows {
		implemented := ingest.AggregatorSourceAllowed(s.Source)
		if s.Kind == "ats" {
			implemented = ingest.IsATSProvider(s.Source)
		}
		missing := ingest.MissingSourceCredentials(s.Source)
		if missing == nil {
			missing = []string{}
		}
		credentials := ingest.SourceCredentialEnv(s.Source)
		if credentials == nil {
			credentials = []string{}
		}
		item := map[string]any{
			"source":              s.Source,
			"kind":                s.Kind,
			"enabled":             s.Enabled,
			"fetchCap":            s.FetchCap,
			"priority":            s.Priority,
			"pollIntervalMinutes": s.PollIntervalMinutes,
			"displayName":         s.DisplayName,
			"description":         s.Description,
			"homepageUrl":         s.HomepageUrl,
			"lastPolledAt":        jsonTimestamp(s.LastPolledAt.Time, s.LastPolledAt.Valid),
			"lastSucceededAt":     jsonTimestamp(s.LastSucceededAt.Time, s.LastSucceededAt.Valid),
			"lastError":           s.LastError,
			"lastJobCount":        s.LastJobCount,
			"lastKeptCount":       s.LastKeptCount,
			"lastSkippedCount":    s.LastSkippedCount,
			"implemented":         implemented,
			"credentialEnv":       credentials,
			"missingCredentials":  missing,
		}
		if s.Kind == "ats" {
			if health, ok := boardHealth[s.Source]; ok {
				item["boardHealth"] = health
			}
		}
		sources = append(sources, item)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"sources": sources})
}

// handleUpdateSource toggles a source's enabled flag and/or its per-cycle cap.
// Admin only. A source with no Go adapter can still be disabled here; the worker
// only ever polls the intersection of enabled ∩ implemented.
func (h *Handler) handleUpdateSource(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	source := r.PathValue("source")
	var body struct {
		Enabled             *bool  `json:"enabled"`
		FetchCap            *int32 `json:"fetchCap"`
		Priority            *int32 `json:"priority"`
		PollIntervalMinutes *int32 `json:"pollIntervalMinutes"`
	}
	decoder := json.NewDecoder(io.LimitReader(r.Body, 16<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	if body.Enabled == nil && body.FetchCap == nil && body.Priority == nil && body.PollIntervalMinutes == nil {
		httputil.WriteErr(w, http.StatusBadRequest, "enabled, fetchCap, priority, or pollIntervalMinutes required")
		return
	}
	rows, err := repo.db.Q.ListJobtraceSourceConfig(r.Context())
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	kind := ""
	for _, item := range rows {
		if item.Source == source {
			kind = item.Kind
			break
		}
	}
	if kind == "" {
		httputil.WriteErr(w, http.StatusNotFound, "source not found")
		return
	}
	ctx := r.Context()
	tx, err := repo.db.Pool().Begin(ctx)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	q := repo.db.Q.WithTx(tx)
	if body.Enabled != nil {
		implemented := ingest.AggregatorSourceAllowed(source)
		if kind == "ats" {
			implemented = ingest.IsATSProvider(source)
		}
		if *body.Enabled && !implemented {
			httputil.WriteErr(w, http.StatusBadRequest, "this source has no client yet")
			return
		}
		if _, err := q.SetJobtraceSourceEnabled(ctx, postgres.SetJobtraceSourceEnabledParams{
			Source:  source,
			Enabled: *body.Enabled,
		}); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
			return
		}
	}
	if body.FetchCap != nil {
		capValue := *body.FetchCap
		if capValue < 0 {
			capValue = 0
		} else if capValue > 50000 {
			capValue = 50000
		}
		if _, err := q.SetJobtraceSourceCap(ctx, postgres.SetJobtraceSourceCapParams{
			Source:   source,
			FetchCap: capValue,
		}); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
			return
		}
	}
	if body.Priority != nil {
		priority := *body.Priority
		if priority < 1 {
			priority = 1
		} else if priority > 1000 {
			priority = 1000
		}
		if _, err := q.SetJobtraceSourcePriority(ctx, postgres.SetJobtraceSourcePriorityParams{
			Source:   source,
			Priority: priority,
		}); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
			return
		}
	}
	if body.PollIntervalMinutes != nil {
		interval := min(max(*body.PollIntervalMinutes, 15), 10080)
		if _, err := q.SetJobtraceSourcePollInterval(ctx, postgres.SetJobtraceSourcePollIntervalParams{
			Source:              source,
			PollIntervalMinutes: interval,
		}); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
			return
		}
	}
	if err := tx.Commit(ctx); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"updated": true})
}

func jsonTimestamp(value time.Time, valid bool) any {
	if !valid {
		return nil
	}
	return value.UTC().Format(time.RFC3339)
}
