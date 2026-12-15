// Package ingest — background company-logo enrichment pass and on-demand trigger.
package ingest

import (
	"context"
	"log/slog"
	"runtime/debug"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

// logoEnrichBatch bounds how many companies one logo-enrichment pass processes,
// so a single pass stays bounded no matter how large the backlog is.
const logoEnrichBatch = 200

// logoCandidate is the minimal company info the logo loop needs, shared by the
// batch loop and the on-demand single-company enrich.
type logoCandidate struct {
	ID          string
	Name        string
	Slug        string
	Domain      string
	SampleApply string
	Attempts    int32
	LogoURL     string
	LogoSource  string
}

// hasConfidentLogo reports whether a company already carries a real logo that the
// upgrade-only guard protects — i.e. a non-empty logo_url whose source is not a
// low-confidence guess/fallback. Mirrors the SetJobtraceCompanyLogo SQL guard's
// negation exactly, so enrichment is a true no-op (no byte-cache churn) for such
// companies even on the unfiltered admin single-company path.
func (c logoCandidate) hasConfidentLogo() bool {
	return c.LogoURL != "" && c.LogoSource != "guess" && c.LogoSource != "fallback"
}

// runLogoEnrichment gives companies still lacking a confident logo a real one.
// For each candidate it resolves a domain, tries the logo providers, and either
// records the winning logo (guarded, upgrade-only) or schedules a backed-off
// retry. It never marks a job gone and never writes jobtrace_jobs — it only
// touches jobtrace_companies logo bookkeeping — and all network I/O happens
// outside any DB transaction.
func runLogoEnrichment(ctx context.Context, db *database.DB) {
	rows, err := db.Q.ListJobtraceCompaniesNeedingLogo(ctx, logoEnrichBatch)
	if err != nil {
		slog.Warn("jobs: could not load companies needing logo", "error", err)
		return
	}
	slog.Info("jobs: enriching company logos", "count", len(rows))
	enriched := 0
	for i, row := range rows {
		func() {
			// Recover per company so one bad row is skipped, not the whole pass.
			defer func() {
				if r := recover(); r != nil {
					slog.Error("jobs: logo enrichment panicked; recovered",
						"slug", row.Slug, "panic", r, "stack", string(debug.Stack()))
				}
			}()
			if enrichOneCompanyLogo(ctx, db, logoCandidate{
				ID:          row.ID,
				Name:        row.Name,
				Slug:        row.Slug,
				Domain:      row.Domain,
				SampleApply: row.SampleApplyUrl,
				Attempts:    row.LogoAttempts,
				LogoURL:     row.LogoUrl,
				LogoSource:  row.LogoSource,
			}) {
				enriched++
			}
		}()
		// Pace between companies — these hit third-party logo/favicon hosts.
		if i < len(rows)-1 && !sleepOrDone(ctx, 300*time.Millisecond) {
			return
		}
	}
	slog.Info("jobs: logo enrichment pass done", "processed", len(rows), "enriched", enriched)
}

// enrichOneCompanyLogo resolves a domain for one company and tries to fetch a
// logo. It returns true only when a logo was actually stored. On a miss it
// records the failed attempt with a growing backoff. Writes are guarded and
// upgrade-only, so a company that already has a real logo is never changed.
func enrichOneCompanyLogo(ctx context.Context, db *database.DB, c logoCandidate) bool {
	uid, err := database.ParseUUID(c.ID)
	if err != nil {
		slog.Warn("jobs: logo enrichment invalid company id", "id", c.ID, "error", err)
		return false
	}

	// A company that already has a confident logo is a true no-op: skip the fetch
	// AND the byte-cache write, so re-running enrichment (e.g. the admin re-fetch
	// button, whose query has no needs-logo predicate) can never overwrite the
	// served bytes or orphan a fresh cache entry behind the frozen pointer.
	if c.hasConfidentLogo() {
		return false
	}

	domain, confidence := resolveDomain(c.Domain, c.Name, c.SampleApply)
	// Persist a freshly-derived, non-guess domain so future passes start from a
	// known domain. This also clears the retry gate, which is harmless: we're
	// about to attempt a fetch right now.
	if confidence != "guess" && domain != "" && domain != c.Domain &&
		!domainOwnedByOtherName(ctx, db, domain, c.Name) {
		if err := db.Q.SetJobtraceCompanyDomain(ctx, postgres.SetJobtraceCompanyDomainParams{
			Domain: domain,
			ID:     uid,
		}); err != nil {
			slog.Warn("jobs: could not persist company domain", "slug", c.Slug, "error", err)
		}
	}

	if _, source, body, contentType, ok := fetchLogo(ctx, domain); ok {
		// Self-host the validated bytes so end users load the logo from our own
		// serve endpoint instead of hotlinking the third-party provider. Cache
		// the bytes first, then point the company row at the internal path — that
		// ordering guarantees the bytes exist whenever logo_url references them.
		// The provider URL fetchLogo returns is deliberately not stored.
		if err := db.Q.UpsertJobtraceCompanyLogoBytes(ctx, postgres.UpsertJobtraceCompanyLogoBytesParams{
			CompanyID:   uid,
			ContentType: contentType,
			Bytes:       body,
			Source:      source,
			Etag:        logoETag(body),
		}); err != nil {
			slog.Warn("jobs: could not cache company logo bytes", "slug", c.Slug, "error", err)
			return false
		}
		n, err := db.Q.SetJobtraceCompanyLogo(ctx, postgres.SetJobtraceCompanyLogoParams{
			LogoUrl:    companyLogoPath(c.ID),
			LogoSource: source,
			ID:         uid,
		})
		if err != nil {
			slog.Warn("jobs: could not save company logo", "slug", c.Slug, "error", err)
			return false
		}
		return n > 0
	}

	// No logo found — back off before the next attempt.
	next := time.Now().Add(logoRetryBackoff(c.Attempts))
	if err := db.Q.MarkJobtraceCompanyLogoFailed(ctx, postgres.MarkJobtraceCompanyLogoFailedParams{
		ID:          uid,
		NextAttempt: pgtype.Timestamptz{Time: next, Valid: true},
	}); err != nil {
		slog.Warn("jobs: could not record logo failure", "slug", c.Slug, "error", err)
	}
	return false
}

// logoRetryBackoff grows the retry delay with the number of prior attempts:
// ~1 day after the first miss, +1 day each miss, capped at ~7 days, so a company
// with no findable logo isn't retried hot.
func logoRetryBackoff(attempts int32) time.Duration {
	n := int(attempts) + 1
	if n > 7 {
		n = 7
	}
	return time.Duration(n) * 24 * time.Hour
}

// EnrichCompanyLogo runs one company's logo enrichment on demand (admin action).
// It resolves a domain and fetches/stores a logo through the same guarded,
// upgrade-only path the batch loop uses. Safe to call from an HTTP handler
// goroutine: its network I/O runs outside any transaction.
func EnrichCompanyLogo(ctx context.Context, db *database.DB, companyID string) error {
	uid, err := database.ParseUUID(companyID)
	if err != nil {
		return err
	}
	row, err := db.Q.GetJobtraceCompanyForLogo(ctx, uid)
	if err != nil {
		return err
	}
	enrichOneCompanyLogo(ctx, db, logoCandidate{
		ID:          row.ID,
		Name:        row.Name,
		Slug:        row.Slug,
		Domain:      row.Domain,
		SampleApply: row.SampleApplyUrl,
		Attempts:    row.LogoAttempts,
		LogoURL:     row.LogoUrl,
		LogoSource:  row.LogoSource,
	})
	return nil
}

// RunLogoEnrichmentOnce runs a single logo-enrichment pass on demand (admin
// action), mirroring the scheduled loop's per-pass work.
func RunLogoEnrichmentOnce(ctx context.Context, db *database.DB) {
	runLogoEnrichment(ctx, db)
}
