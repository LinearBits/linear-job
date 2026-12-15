// Package ingest — upsert engine: takes raw jobs, diffs against DB,
// writes observations, emits lifecycle events, recalculates ghost scores.
package ingest

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"sort"
	"strconv"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

// ProcessCompany polls one company board and persists the results, recording
// source-health (last attempt, status, error, consecutive failures) either way.
func ProcessCompany(ctx context.Context, db *database.DB, companyID, atsProvider, boardToken string) error {
	kept, err := operatorKeptExternalIDs(ctx, db, companyID)
	if err != nil {
		recordPollHealth(ctx, db, companyID, err)
		return err
	}
	// Validators are stored with the filter policy their listing was kept
	// under; after an operator changes the market or role filters they no
	// longer apply, so the board is fetched in full and filtered again.
	keptIDs := make([]string, 0, len(kept))
	for id := range kept {
		keptIDs = append(keptIDs, id)
	}
	sort.Strings(keptIDs)
	fingerprint := ingestFilterFingerprint(keptIDs...)
	var prev listingValidators
	if uid, err := database.ParseUUID(companyID); err == nil {
		if cacheRow, cerr := db.Q.GetJobtraceCompanyConditionalCache(ctx, uid); cerr == nil {
			prev = readListingValidators(fingerprint, cacheRow.HttpEtag, cacheRow.HttpLastModified)
		}
	}
	jobs, complete, notModified, etag, lastMod, err := FetchBoardListingConditional(ctx, atsProvider, boardToken, prev.etag, prev.lastModified)
	if err != nil {
		recordPollHealth(ctx, db, companyID, err)
		return err
	}
	if notModified {
		uid, err := database.ParseUUID(companyID)
		if err == nil && prev.listedAt.IsZero() {
			err = errors.New("board sent an unchanged response without a prior listing")
		}
		if err == nil {
			err = touchUnchangedListing(ctx, db, uid, prev.listedAt,
				storedValidator(fingerprint, prev.listedAt, firstNonEmpty(etag, prev.etag)),
				storedValidator(fingerprint, prev.listedAt, firstNonEmpty(lastMod, prev.lastModified)))
		}
		if err != nil {
			recordPollHealth(ctx, db, companyID, err)
		}
		return err
	}
	filtered, _ := applyIngestFilters(jobs, kept)
	result, err := processCompanyJobs(ctx, db, companyID, filtered, jobs, complete)
	if err != nil {
		recordPollHealth(ctx, db, companyID, err)
		return err
	}
	if uid, perr := database.ParseUUID(companyID); perr == nil {
		// A full fetch replaces the validators outright: ones it did not get
		// belong to an older listing and must not be sent again.
		if _, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_companies
set http_etag = $2, http_last_modified = $3, last_updated_jobs_count = $4, last_listing_complete = $5
where id = $1::uuid`, uid, storedValidator(fingerprint, result.listedAt, etag), storedValidator(fingerprint, result.listedAt, lastMod), result.updated, complete); err != nil {
			slog.Warn("jobs: conditional cache write failed", "company", companyID, "error", err)
		}
	}
	recordPollHealth(ctx, db, companyID, nil)
	return nil
}

// touchUnchangedListing records a 304 and keeps alive exactly the roles the
// unchanged page listed: the last full fetch stamped them with last_seen_at
// listedAt, and later touches only move that forward. Each role is rewritten
// at most hourly. A role marked unverified while the board could not be
// reached is listed again, so it is active again, with a resurrected event.
func touchUnchangedListing(ctx context.Context, db *database.DB, companyID pgtype.UUID, listedAt time.Time, etag, lastMod string) error {
	_, err := db.Pool().Exec(ctx, `
with seen as (
  update linear_job.jobtrace_jobs j
  set last_seen_at = now(), status = 'active'
  where j.company_id = $1::uuid and j.status in ('active', 'unverified')
    and j.last_seen_at >= $4::timestamptz
    and (j.status = 'unverified' or j.last_seen_at < now() - interval '1 hour')
  returning j.id, j.last_seen_at
), revived as (
  insert into linear_job.jobtrace_events (job_id, kind, payload)
  select j.id, 'resurrected', jsonb_build_object('title', j.title, 'reason', 'listing_unchanged')
  from linear_job.jobtrace_jobs j
  where j.company_id = $1::uuid and j.status = 'unverified'
    and j.last_seen_at >= $4::timestamptz
), sightings as (
  update linear_job.jobtrace_job_sources s
  set last_seen_at = greatest(s.last_seen_at, seen.last_seen_at)
  from seen
  where s.source_job_id = seen.id
)
update linear_job.jobtrace_companies
set last_attempted_at = now(),
    last_polled_at = now(),
    last_unchanged_at = now(),
    last_poll_status = 'ok',
    last_error = null,
    consecutive_failures = 0,
    http_etag = $2,
    http_last_modified = $3
where id = $1::uuid`, companyID, etag, lastMod, listedAt)
	return err
}

// validatorTag prefixes a stored HTTP validator with the ingest filter policy
// it was earned under and when that listing was written:
// "lbf1:<fingerprint>:<listedAt unix µs>:<validator>".
const validatorTag = "lbf1:"

// listingValidators are what a board's last full listing left to send
// upstream, and when that listing was written.
type listingValidators struct {
	etag, lastModified string
	listedAt           time.Time
}

// ingestFilterFingerprint names the filters applyIngestFilters runs now.
func ingestFilterFingerprint(keptIDs ...string) string {
	s := CurrentSettings().Normalized()
	parts := []string{string(s.Market)}
	if ITOnly() {
		parts = append(parts, "it")
		for _, category := range s.RoleCategories {
			parts = append(parts, string(category))
		}
		if len(keptIDs) > 0 {
			encoded, _ := json.Marshal(keptIDs)
			parts = append(parts, string(encoded))
		}
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, ",")))
	return hex.EncodeToString(sum[:6])
}

func storedValidator(fingerprint string, listedAt time.Time, value string) string {
	if value == "" || listedAt.IsZero() {
		return ""
	}
	return validatorTag + fingerprint + ":" + strconv.FormatInt(listedAt.UnixMicro(), 10) + ":" + value
}

// readListingValidators keeps the stored validators earned under the current
// filters; ones stored before the filters last changed (or untagged) are
// dropped so the board is fetched in full.
func readListingValidators(fingerprint, etag, lastModified string) listingValidators {
	var out listingValidators
	parse := func(stored string) string {
		rest, ok := strings.CutPrefix(stored, validatorTag)
		if !ok {
			return ""
		}
		parts := strings.SplitN(rest, ":", 3)
		if len(parts) != 3 || parts[0] != fingerprint {
			return ""
		}
		micros, err := strconv.ParseInt(parts[1], 10, 64)
		if err != nil {
			return ""
		}
		out.listedAt = time.UnixMicro(micros)
		return parts[2]
	}
	out.etag, out.lastModified = parse(etag), parse(lastModified)
	return out
}

// recordPollHealth writes the source-health columns for a company after a poll.
func recordPollHealth(ctx context.Context, db *database.DB, companyID string, pollErr error) {
	uid, err := database.ParseUUID(companyID)
	if err != nil {
		return
	}
	if pollErr == nil {
		if _, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_companies
set last_attempted_at = now(), last_poll_status = 'ok', last_error = null, consecutive_failures = 0
where id = $1`, uid); err != nil {
			slog.Warn("jobs: poll health write failed", "company", companyID, "error", err)
		}
		return
	}
	// A board ingest registered on its own (discovered_from) stops polling
	// after repeated failures, so a dead link cannot hold a slot at the front
	// of every batch. Curated boards keep retrying until an operator acts.
	msg := truncateRunes(pollErr.Error(), 500)
	if _, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_companies
set last_attempted_at = now(), last_poll_status = 'error', last_error = $2,
    consecutive_failures = consecutive_failures + 1,
    poll_enabled = case
      when discovered_from <> '' and consecutive_failures + 1 >= $3 then false
      else poll_enabled
    end
where id = $1`, uid, msg, discoveredBoardFailureLimit); err != nil {
		slog.Warn("jobs: poll health write failed", "company", companyID, "error", err)
	}
}

// truncateRunes caps s at max runes without splitting a multi-byte rune, so a
// truncated value stays valid UTF-8 for Postgres.
func truncateRunes(s string, max int) string {
	if len(s) <= max {
		return s
	}
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max])
}

// ProcessCompanyJobsPartial diffs a jobs slice
// known to be an incomplete sample of a company's current postings — e.g.
// the aggregator poll, which caps each source to its newest N jobs across
// every employer combined, so any one employer's slice may omit postings
// that are still live but simply didn't make this cycle's cut. It upserts
// and tracks everything it sees, but never marks an untouched job gone:
// absence from a partial sample doesn't mean the posting left the source.
// It reports what the market and tech-role filters kept and dropped.
func ProcessCompanyJobsPartial(ctx context.Context, db *database.DB, companyID string, jobs []RawJob) (FilterStats, error) {
	kept, err := operatorKeptExternalIDs(ctx, db, companyID)
	if err != nil {
		return FilterStats{Fetched: len(jobs)}, err
	}
	filtered, stats := applyIngestFilters(jobs, kept)
	result, err := processCompanyJobs(ctx, db, companyID, filtered, jobs, false)
	stats.Merged = result.merged
	return stats, err
}
