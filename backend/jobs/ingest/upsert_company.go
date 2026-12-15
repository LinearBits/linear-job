package ingest

import (
	"context"
	"encoding/json"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"log/slog"
	"math"
	"strings"
	"time"
)

type companyPollResult struct {
	updated, merged int
	listedAt        time.Time
}

func processCompanyJobs(ctx context.Context, db *database.DB, companyID string, jobs, listing []RawJob, completeListing bool) (companyPollResult, error) {
	compUID, err := database.ParseUUID(companyID)
	if err != nil {
		return companyPollResult{}, err
	}

	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		return companyPollResult{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	q := db.Q.WithTx(tx)
	// Every role this listing upserts gets last_seen_at = now(), the
	// transaction's start; a 304 later tells the listed roles apart by it.
	var listedAt time.Time
	if err := tx.QueryRow(ctx, `select now()`).Scan(&listedAt); err != nil {
		return companyPollResult{}, err
	}

	var provider, companyName, canonicalCompanyKey string
	var canonicalCompanyUID pgtype.UUID
	if err := tx.QueryRow(ctx, `
select ats_provider, name, coalesce(canonical_company_id::text, ''), canonical_company_id
from linear_job.jobtrace_companies
where id = $1::uuid`, compUID).Scan(&provider, &companyName, &canonicalCompanyKey, &canonicalCompanyUID); err != nil {
		provider = "manual"
		canonicalCompanyKey = companyID
	}
	if canonicalCompanyKey == "" {
		canonicalCompanyKey = companyNormalizedKey(companyName)
	}
	if canonicalCompanyKey == "" {
		canonicalCompanyKey = companyID
	}
	srcPriority := SourcePriority(provider)

	listedIDs := make([]string, 0, len(listing))
	seenExtIDs := make(map[string]bool, len(listing))
	for _, raw := range listing {
		id := SanitizeText(strings.TrimSpace(raw.ExternalID))
		if id != "" && !seenExtIDs[id] {
			listedIDs = append(listedIDs, id)
			seenExtIDs[id] = true
		}
	}
	eligibleIDs := make([]string, 0, len(jobs))
	for _, raw := range jobs {
		eligibleIDs = append(eligibleIDs, SanitizeText(strings.TrimSpace(raw.ExternalID)))
	}
	existing, err := q.ListJobtraceJobsForPoll(ctx, postgres.ListJobtraceJobsForPollParams{
		CompanyID: compUID, ExternalIds: listedIDs,
	})
	if err != nil {
		return companyPollResult{}, err
	}
	existingByExtID := make(map[string]postgres.ListJobtraceJobsForPollRow, len(existing))
	for _, e := range existing {
		existingByExtID[e.ExternalID] = e
	}

	type pendingEvent struct {
		jobUID  pgtype.UUID
		kind    string
		payload []byte
	}
	obsJobIDs := make([]pgtype.UUID, 0, len(jobs))
	obsHashes := make([]string, 0, len(jobs))
	obsRaws := make([][]byte, 0, len(jobs))
	ghostIDs := make([]pgtype.UUID, 0, len(jobs))
	ghostScores := make([]int32, 0, len(jobs))
	type pendingEnrich struct {
		jobID         string
		rj            RawJob
		ghost         int
		geocodeStatus string
	}
	enrichments := make([]pendingEnrich, 0, len(jobs))
	events := make([]pendingEvent, 0, 8)
	candidateNewUIDs := make([]pgtype.UUID, 0, 8)

	skippedNoExtID := 0
	updatedCount, mergedCount := 0, 0
	for _, rj := range jobs {
		// The unique key is (company_id, external_id); a blank external_id would
		// collapse every such job onto one row and corrupt the active-job set
		// used for gone-marking. Skip them.
		rj.ExternalID = SanitizeText(strings.TrimSpace(rj.ExternalID))
		if rj.ExternalID == "" {
			skippedNoExtID++
			continue
		}
		// ContentHash was computed from the source title, so cleaning here
		// never registers as a posting change.
		rj.Title = SanitizeText(CleanJobTitle(rj.Title))
		rj.Location = SanitizeText(rj.Location)
		rj.Department = SanitizeText(rj.Department)
		rj.ApplyURL = SanitizeText(rj.ApplyURL)
		if rj.ContentHash == "" {
			rj.ContentHash = hashJobContent(rj)
		}
		desc := SanitizeText(NormalizeDescription(rj.Description))

		canonURL := CanonicalizeApplyURL(rj.ApplyURL)
		// The fingerprint and clustering keep the source's own remote flag, so
		// existing duplicate clusters do not reshuffle.
		dedupeFP := BuildDedupeFingerprint(canonicalCompanyKey, rj.Title, rj.Location, rj.Remote)
		dims := dimensionsForRawJob(rj)
		// A posting date cannot be later than now: a feed's relative label
		// ("posted today") or clock skew must not date a job in the future.
		if now := time.Now(); rj.PostedAt.After(now) {
			rj.PostedAt = now
		}
		sponsBool, sponsDetails := ExtractSponsorshipDetails(rj.Title, desc, rj.Sponsorship)
		posting := contentForPosting(provider, companyName, srcPriority, rj, desc)
		desc = posting.description

		if _, spErr := tx.Exec(ctx, "SAVEPOINT sp_job"); spErr != nil {
			return companyPollResult{}, spErr
		}
		rollbackJob := func() {
			_, _ = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT sp_job")
			_, _ = tx.Exec(ctx, "RELEASE SAVEPOINT sp_job")
		}

		upserted, err := q.UpsertJobtraceJob(ctx, postgres.UpsertJobtraceJobParams{
			Column1:            compUID,
			ExternalID:         rj.ExternalID,
			Title:              rj.Title,
			Location:           rj.Location,
			Remote:             storedRemote(dims.WorkMode, rj.Remote),
			Department:         rj.Department,
			ApplyUrl:           rj.ApplyURL,
			ContentHash:        rj.ContentHash,
			Description:        desc,
			PostedAt:           pgtype.Timestamptz{Time: rj.PostedAt, Valid: !rj.PostedAt.IsZero()},
			Column11:           skillsForRawJob(rj),
			Column12:           string(roles.Classify(rj.Title, rj.Department)),
			DedupeFingerprint:  dedupeFP,
			CanonicalApplyUrl:  canonURL,
			SourcePriority:     srcPriority,
			Sponsorship:        sponsBool,
			SponsorshipDetails: sponsDetails,
		})
		if err != nil {
			rollbackJob()
			slog.Warn("jobs: upsert failed", "extID", rj.ExternalID, "error", err)
			continue
		}

		jobUID, err := database.ParseUUID(upserted.ID)
		if err != nil {
			rollbackJob()
			continue
		}
		// Track the LIVE apply method: always write apply_email from the current
		// apply_url (empty string when it's no longer a mailto), so a job that
		// switches from a mailto: to an https apply URL doesn't leave a stale
		// address behind for reviewed email applications.
		if err := q.SetJobtraceJobApplyEmail(ctx, postgres.SetJobtraceJobApplyEmailParams{
			ApplyEmail: extractMailto(upserted.ApplyUrl),
			ID:         jobUID,
		}); err != nil {
			rollbackJob()
			slog.Warn("jobs: apply email write failed", "extID", rj.ExternalID, "error", err)
			continue
		}
		if _, spErr := tx.Exec(ctx, "SAVEPOINT sp_post_upsert"); spErr == nil {
			postOK := true
			if err := setPostingDimensions(ctx, tx, jobUID, dims); err != nil {
				slog.Warn("jobs: posting dimensions write failed", "extID", rj.ExternalID, "error", err)
				_, _ = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT sp_post_upsert")
				postOK = false
			}
			if postOK {
				if err := setPostingFeedMetadata(ctx, tx, jobUID, rj); err != nil {
					slog.Warn("jobs: posting feed metadata write failed", "extID", rj.ExternalID, "error", err)
					_, _ = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT sp_post_upsert")
					postOK = false
				}
			}
			if postOK {
				if err := setPostingContent(ctx, tx, jobUID, posting); err != nil {
					slog.Warn("jobs: posting content write failed", "extID", rj.ExternalID, "error", err)
					_, _ = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT sp_post_upsert")
					postOK = false
				}
			}
			if postOK {
				if _, merged, cerr := clusterUpsertedJob(ctx, q, ClusterJobInput{
					JobID:              jobUID,
					CompanyID:          compUID,
					CanonicalCompanyID: canonicalCompanyUID,
					Title:              rj.Title,
					Location:           rj.Location,
					Remote:             rj.Remote,
					CanonicalApplyURL:  canonURL,
					DedupeFingerprint:  dedupeFP,
					SourcePriority:     srcPriority,
					Provider:           provider,
					CompanyName:        companyName,
					ExternalID:         rj.ExternalID,
					ApplyURL:           rj.ApplyURL,
				}); cerr != nil {
					slog.Warn("jobs: duplicate cluster step failed", "extID", rj.ExternalID, "error", cerr)
					_, _ = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT sp_post_upsert")
				} else if merged {
					mergedCount++
				}
			}
			_, _ = tx.Exec(ctx, "RELEASE SAVEPOINT sp_post_upsert")
		}
		if _, spErr := tx.Exec(ctx, "RELEASE SAVEPOINT sp_job"); spErr != nil {
			return companyPollResult{}, spErr
		}

		rawJSON, _ := json.Marshal(map[string]any{
			"externalId":  rj.ExternalID,
			"title":       rj.Title,
			"location":    rj.Location,
			"contentHash": rj.ContentHash,
		})
		obsJobIDs = append(obsJobIDs, jobUID)
		obsHashes = append(obsHashes, rj.ContentHash)
		obsRaws = append(obsRaws, rawJSON)

		prev, hadBefore := existingByExtID[rj.ExternalID]

		if kind, announce := resightingEvent(hadBefore, prev.Status); kind != "" {
			if announce {
				candidateNewUIDs = append(candidateNewUIDs, jobUID)
			}
			payload, _ := json.Marshal(map[string]any{"title": rj.Title})
			events = append(events, pendingEvent{jobUID: jobUID, kind: kind, payload: payload})
		}
		lastChanged := database.PgTimestamptzTime(upserted.LastChangedAt)
		if hadBefore && prev.ContentHash != rj.ContentHash {
			updatedCount++
			if err := q.UpdateJobtraceJobChanged(ctx, postgres.UpdateJobtraceJobChangedParams{
				Column1:     jobUID,
				ContentHash: rj.ContentHash,
			}); err != nil {
				return companyPollResult{}, err
			}
			lastChanged = listedAt
			payload, _ := json.Marshal(map[string]any{
				"prevHash": prev.ContentHash,
				"newHash":  rj.ContentHash,
			})
			events = append(events, pendingEvent{jobUID: jobUID, kind: "updated", payload: payload})
		}

		score := credibilityScore(
			database.PgTimestamptzTime(upserted.FirstSeenAt),
			lastChanged,
			database.PgTimestamptzTime(upserted.PostedAt),
			posting.flags, nil,
		)
		ghostIDs = append(ghostIDs, jobUID)
		ghostScores = append(ghostScores, int32(score))
		enrichments = append(enrichments, pendingEnrich{
			jobID:         upserted.ID,
			rj:            rj,
			ghost:         score,
			geocodeStatus: upserted.GeocodeStatus,
		})
	}
	if skippedNoExtID > 0 {
		slog.Warn("jobs: skipped jobs with empty external_id", "company", companyID, "count", skippedNoExtID)
	}

	if len(listedIDs) > 0 {
		// A source can still verify an existing role that current ingest filters skip.
		if _, err := tx.Exec(ctx, `
with seen as (
  update linear_job.jobtrace_jobs j
  set last_seen_at = now(),
      hidden = case when j.moderation_reason is null then true else j.hidden end,
      moderation_reason = case when not j.hidden and j.moderation_reason is null then 'ingest_policy' else j.moderation_reason end
  where j.company_id = $1::uuid and j.external_id = any($2::text[])
    and j.external_id <> all($3::text[]) and j.status = 'active' and j.owner_profile_id is null
  returning j.id, j.last_seen_at
)
update linear_job.jobtrace_job_sources s
set last_seen_at = greatest(s.last_seen_at, seen.last_seen_at)
from seen
where s.source_job_id = seen.id`, compUID, listedIDs, eligibleIDs); err != nil {
			return companyPollResult{}, err
		}
	}

	if completeListing {
		for extID, prev := range existingByExtID {
			if prev.Status != "active" || seenExtIDs[extID] {
				continue
			}
			jobUID, err := database.ParseUUID(prev.ID)
			if err != nil {
				continue
			}
			if err := q.MarkJobtraceJobGone(ctx, jobUID); err != nil {
				return companyPollResult{}, err
			}
			if err := promoteReplacementCanonicalOnGone(ctx, q, jobUID); err != nil {
				return companyPollResult{}, err
			}
			payload, _ := json.Marshal(map[string]any{
				"lastSeen": database.PgTimestamptzTime(prev.LastSeenAt).Format(time.RFC3339),
			})
			events = append(events, pendingEvent{jobUID: jobUID, kind: "disappeared", payload: payload})
		}
	}

	if len(obsJobIDs) > 0 {
		bestEffort(ctx, tx, "batch observation insert", func() error {
			return q.InsertJobtraceObservations(ctx, postgres.InsertJobtraceObservationsParams{
				Column1: obsJobIDs,
				Column2: obsHashes,
				Column3: obsRaws,
			})
		})
	}
	if len(ghostIDs) > 0 {
		bestEffort(ctx, tx, "batch ghost score update", func() error {
			if err := addReportScores(ctx, tx, ghostIDs, ghostScores); err != nil {
				return err
			}
			return q.UpdateJobtraceJobGhostScores(ctx, postgres.UpdateJobtraceJobGhostScoresParams{
				Column1: ghostIDs,
				Column2: ghostScores,
			})
		})
	}
	if len(events) > 0 {
		evIDs := make([]pgtype.UUID, len(events))
		evKinds := make([]string, len(events))
		evPayloads := make([][]byte, len(events))
		for i, e := range events {
			evIDs[i] = e.jobUID
			evKinds[i] = e.kind
			evPayloads[i] = e.payload
		}
		bestEffort(ctx, tx, "batch event insert", func() error {
			return q.InsertJobtraceEvents(ctx, postgres.InsertJobtraceEventsParams{
				Column1: evIDs,
				Column2: evKinds,
				Column3: evPayloads,
			})
		})
	}

	for _, e := range enrichments {
		jid, err := database.ParseUUID(e.jobID)
		if err != nil {
			continue
		}
		// Salary is part of the same commit as the posting. A successful current
		// payload with no disclosure clears only posting-owned pay; extension and
		// first-party values are protected by the SQL source guard.
		// comp_* is the range as posted (comp_unit, comp_currency); salary_* is
		// the same range annualized (hour×2080, day×260, week×52, fortnight×26,
		// month×12) in the same currency, written together by SetJobtraceJobComp.
		// Filters, sorting and salary insights read salary_*; job detail shows
		// comp_* so an hourly role still reads as hourly.
		if cr, ok := compRangeForRawJob(e.rj); ok {
			if err := q.SetJobtraceJobComp(ctx, postgres.SetJobtraceJobCompParams{
				CompMin:      pgtype.Int4{Int32: int32(cr.Min), Valid: cr.Min > 0},
				CompMax:      pgtype.Int4{Int32: int32(cr.Max), Valid: cr.Max > 0},
				CompCurrency: cr.Currency,
				CompUnit:     cr.Unit,
				CompSource:   cr.Source,
				ID:           jid,
			}); err != nil {
				return companyPollResult{}, err
			}
		} else if postingCompExplicitlyAbsent(e.rj) {
			if err := q.ClearJobtraceJobPostingComp(ctx, jid); err != nil {
				return companyPollResult{}, err
			}
		}
	}

	bestEffort(ctx, tx, "company polled touch", func() error {
		return q.TouchJobtraceCompanyPolled(ctx, compUID)
	})
	if err := tx.Commit(ctx); err != nil {
		return companyPollResult{}, err
	}
	if len(candidateNewUIDs) > 0 {
		notifyCompanyWatches(ctx, db, compUID, candidateNewUIDs)
	}
	for _, e := range enrichments {
		scheduleMLEnrichment(ctx, db, e.jobID, companyID, e.rj, e.ghost)
	}
	// Geocode after commit so the worker sees committed location text. Rows that
	// already have a terminal geocode_status are skipped inside scheduleGeocode;
	// location changes clear the status in UpsertJobtraceJob.
	for _, e := range enrichments {
		scheduleGeocode(ctx, db, e.jobID, e.rj.Location, e.rj.Remote, e.geocodeStatus)
	}
	slog.Info("jobs: company polled", "company", companyID, "fetched", len(jobs), "updated", updatedCount)
	return companyPollResult{updated: updatedCount, merged: mergedCount, listedAt: listedAt}, nil
}

// setPostingDimensions writes the derived product-filter fields. An empty
// derivation leaves the stored value alone (a poll that lost its description
// must not erase what an earlier poll read), and the distinct-from guard keeps
// an unchanged row from firing the salary-history trigger. First-party
// employer rows are never processed here.
func setPostingDimensions(ctx context.Context, tx pgx.Tx, jobUID pgtype.UUID, d postingDimensions) error {
	if d.WorkMode == "" && d.EmploymentType == "" && d.ContractType == "" && d.Seniority == "" {
		return nil
	}
	_, err := tx.Exec(ctx, `
update linear_job.jobtrace_jobs
set work_mode = coalesce(nullif($2::text, ''), work_mode),
    employment_type = coalesce(nullif($3::text, ''), employment_type),
    contract_type = coalesce(nullif($4::text, ''), contract_type),
    seniority = coalesce(nullif($5::text, ''), seniority)
where id = $1::uuid
  and (work_mode, employment_type, contract_type, seniority) is distinct from (
    coalesce(nullif($2::text, ''), work_mode),
    coalesce(nullif($3::text, ''), employment_type),
    coalesce(nullif($4::text, ''), contract_type),
    coalesce(nullif($5::text, ''), seniority)
  )`, jobUID, d.WorkMode, d.EmploymentType, d.ContractType, d.Seniority)
	return err
}

// setPostingFeedMetadata writes structured metadata (benefits, company_size,
// feed-supplied lat/lng) when the source supplied it directly, preserving
// richer or ML-extracted values that are already present.
func setPostingFeedMetadata(ctx context.Context, tx pgx.Tx, jobUID pgtype.UUID, rj RawJob) error {
	benefits := nonEmptyStrings(rj.Benefits...)
	companySize := strings.TrimSpace(rj.CompanySize)
	hasCoords := rj.Latitude != nil && rj.Longitude != nil &&
		!math.IsNaN(*rj.Latitude) && !math.IsNaN(*rj.Longitude) &&
		*rj.Latitude >= -90 && *rj.Latitude <= 90 &&
		*rj.Longitude >= -180 && *rj.Longitude <= 180 &&
		(*rj.Latitude != 0 || *rj.Longitude != 0)
	if len(benefits) == 0 && companySize == "" && !hasCoords {
		return nil
	}
	var lat, lng *float64
	if hasCoords {
		lat, lng = rj.Latitude, rj.Longitude
	}
	_, err := tx.Exec(ctx, `
update linear_job.jobtrace_jobs
set benefits = case
      when coalesce(array_length($2::text[], 1), 0) > 0 then (select array_agg(distinct benefit order by benefit) from unnest(benefits || $2::text[]) as benefit where trim(benefit) <> '')
      else benefits
    end,
    company_size = case
      when company_size = '' and $3::text <> '' then $3::text
      else company_size
    end,
    latitude = case
      when latitude is null and $4::float8 is not null and $5::float8 is not null then $4::float8
      else latitude
    end,
    longitude = case
      when longitude is null and $4::float8 is not null and $5::float8 is not null then $5::float8
      else longitude
    end,
    geocode_status = case
      when latitude is null and $4::float8 is not null and $5::float8 is not null then 'ok'
      else geocode_status
    end
where id = $1::uuid`, jobUID, benefits, companySize, lat, lng)
	return err
}

// calcGhostScore returns 0–100. Higher = more likely a ghost/stale posting.
//
// Scoring is based on days without any content change:
//   - 0–14d unchanged  → 0  (fresh)
//   - 15–30d unchanged → 20
//   - 31–60d unchanged → 40
//   - 61–90d unchanged → 60
//   - 90d+ unchanged   → 80
//
// An additional +20 is applied when the posting is older than 90 days total
// (first_seen), capped at 100, to flag evergreen postings that have never
// meaningfully changed.
// storedRemote keeps the remote flag in step with the derived work mode: a
// source that says "hybrid" in its workplace field and "Remote" in its location
// is hybrid, and a "remote" workplace is remote whatever the location says.
// With no work mode the source's own flag stands.
func storedRemote(workMode string, sourceRemote bool) bool {
	if workMode == "" {
		return sourceRemote
	}
	return workMode == workModeRemote
}

func calcGhostScore(firstSeen, lastChanged, postedAt time.Time) int {
	// A posting found long after the employer published it has been up at
	// least since then. While no change has been seen since it was found, its
	// posted date is the better measure of how long it has sat unchanged.
	if !postedAt.IsZero() && postedAt.Before(firstSeen) {
		if !lastChanged.After(firstSeen.Add(time.Minute)) {
			lastChanged = postedAt
		}
		firstSeen = postedAt
	}
	daysSinceChange := int(math.Round(time.Since(lastChanged).Hours() / 24))
	daysSinceFirst := int(math.Round(time.Since(firstSeen).Hours() / 24))

	var score int
	switch {
	case daysSinceChange > 90:
		score = 80
	case daysSinceChange > 60:
		score = 60
	case daysSinceChange > 30:
		score = 40
	case daysSinceChange > 14:
		score = 20
	default:
		score = 0
	}

	// Evergreen bonus: posting existed 90+ days with no structural change.
	if daysSinceFirst > 90 && daysSinceChange > 60 {
		score += 20
	}
	if score > 100 {
		return 100
	}
	return score
}

// bestEffort runs fn inside a savepoint: a failure is logged and rolled back
// alone instead of aborting the whole poll transaction.
func bestEffort(ctx context.Context, tx pgx.Tx, what string, fn func() error) {
	if _, err := tx.Exec(ctx, "SAVEPOINT sp_best_effort"); err != nil {
		slog.Warn("jobs: "+what+" skipped", "error", err)
		return
	}
	if err := fn(); err != nil {
		slog.Warn("jobs: "+what+" failed", "error", err)
		_, _ = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT sp_best_effort")
	}
	_, _ = tx.Exec(ctx, "RELEASE SAVEPOINT sp_best_effort")
}
