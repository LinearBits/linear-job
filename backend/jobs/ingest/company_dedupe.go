package ingest

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

// DedupeSweepReport summarizes one retroactive job & company deduplication pass.
type DedupeSweepReport struct {
	ScannedJobs     int `json:"scannedJobs"`
	MergedExact     int `json:"mergedExact"`
	MergedFuzzy     int `json:"mergedFuzzy"`
	LinkedCompanies int `json:"linkedCompanies"`
}

// DuplicateCompanyGroup represents two board rows that refer to the same employer
// (for example, an auto-created aggregator company and a curated direct ATS board).
type DuplicateCompanyGroup struct {
	KeepID        string  `json:"keepId"`
	KeepName      string  `json:"keepName"`
	KeepSlug      string  `json:"keepSlug"`
	KeepProvider  string  `json:"keepProvider"`
	KeepToken     string  `json:"keepToken"`
	KeepJobs      int     `json:"keepJobs"`
	MergeID       string  `json:"mergeId"`
	MergeName     string  `json:"mergeName"`
	MergeSlug     string  `json:"mergeSlug"`
	MergeProvider string  `json:"mergeProvider"`
	MergeToken    string  `json:"mergeToken"`
	MergeJobs     int     `json:"mergeJobs"`
	Reason        string  `json:"reason"`
	Score         float64 `json:"score"`
}

// CompanyMergeResult reports the outcome of merging two company board rows.
type CompanyMergeResult struct {
	KeepID     string `json:"keepId"`
	MergeID    string `json:"mergeId"`
	MovedJobs  int    `json:"movedJobs"`
	MergedJobs int    `json:"mergedJobs"`
}

// ErrJobNotFound is a manual merge naming a job id that does not exist.
var ErrJobNotFound = errors.New("job not found")

// ErrCompanyNotFound is a company merge naming a company that does not exist.
var ErrCompanyNotFound = errors.New("company not found")

// RefusedChange is a merge or split an operator asked for that cannot be made
// as asked. Its message is written for them; Conflict says the request was
// well formed but the catalog's current state refuses it.
type RefusedChange struct {
	Conflict bool
	Reason   string
}

func (e *RefusedChange) Error() string { return e.Reason }

func invalidChange(reason string) error { return &RefusedChange{Reason: reason} }

func conflictingChange(reason string) error { return &RefusedChange{Conflict: true, Reason: reason} }

// MergeJobsManual explicitly merges childID into winnerID and removes any prior
// split exclusion between the two jobs.
func MergeJobsManual(ctx context.Context, db *database.DB, winnerID, childID string) error {
	if winnerID == "" || childID == "" || winnerID == childID {
		return invalidChange("winnerId and childId must be distinct job UUIDs")
	}
	winUID, err := database.ParseUUID(winnerID)
	if err != nil {
		return invalidChange("invalid winnerId")
	}
	childUID, err := database.ParseUUID(childID)
	if err != nil {
		return invalidChange("invalid childId")
	}
	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// Unknown ids used to "merge" nothing and still report success (or, with a
	// missing winner, fail on the canonical_job_id foreign key).
	var found int
	var private, winnerAvailable, clusterAvailable bool
	if err := tx.QueryRow(ctx, `
with pair as materialized (
  select id, coalesce(canonical_job_id, id) as root_id, status, hidden, owner_profile_id
  from linear_job.jobtrace_jobs
  where id in ($1::uuid, $2::uuid)
  order by id
  for update
)
select (select count(*)::int from pair),
       exists (select 1 from pair where owner_profile_id is not null),
       exists (select 1 from pair where id = $1 and status = 'active' and not hidden),
       exists (
         select 1 from linear_job.jobtrace_jobs j join pair p on j.id = p.root_id or j.canonical_job_id = p.root_id
         where j.status = 'active' and not j.hidden and j.owner_profile_id is null
       )`, winUID, childUID).Scan(&found, &private, &winnerAvailable, &clusterAvailable); err != nil {
		return err
	}
	if found != 2 {
		return ErrJobNotFound
	}
	if private {
		return conflictingChange("private postings cannot join shared duplicate clusters")
	}
	if clusterAvailable && !winnerAvailable {
		return conflictingChange("choose an active, visible posting as primary")
	}
	q := db.Q.WithTx(tx)
	_ = q.DeleteDedupeExclusion(ctx, postgres.DeleteDedupeExclusionParams{
		JobID1: winUID,
		JobID2: childUID,
	})
	if _, _, err := mergeJobPair(ctx, q, childUID, -1, winUID, 1); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// SplitDuplicateJob detaches childID from winnerID into its own canonical job
// and persists a permanent exclusion so automated sweeps never re-merge them.
func SplitDuplicateJob(ctx context.Context, db *database.DB, winnerID, childID, reason, actor string) error {
	if winnerID == "" || childID == "" || winnerID == childID {
		return invalidChange("winnerId and childId must be distinct job UUIDs")
	}
	winUID, err := database.ParseUUID(winnerID)
	if err != nil {
		return invalidChange("invalid winnerId")
	}
	childUID, err := database.ParseUUID(childID)
	if err != nil {
		return invalidChange("invalid childId")
	}
	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	q := db.Q.WithTx(tx)
	if _, err := tx.Exec(ctx, `select id from linear_job.jobtrace_jobs where id in ($1::uuid,$2::uuid) order by id for update`, winUID, childUID); err != nil {
		return err
	}
	var parent string
	if err := tx.QueryRow(ctx, `select coalesce(canonical_job_id::text,'') from linear_job.jobtrace_jobs where id=$1::uuid`, childUID).Scan(&parent); err != nil {
		return fmt.Errorf("load split job: %w", err)
	}
	if parent != winUID.String() {
		return conflictingChange("job is no longer a member of this duplicate cluster")
	}
	if err := q.DetachJobFromCanonical(ctx, childUID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `insert into linear_job.jobtrace_dedupe_exclusions(job_id_a,job_id_b,reason,created_by)
select least($2::uuid,j.id),greatest($2::uuid,j.id),$3,$4 from linear_job.jobtrace_jobs j
where (j.id=$1::uuid or j.canonical_job_id=$1::uuid) and j.id<>$2::uuid
on conflict(job_id_a,job_id_b) do update set reason=excluded.reason,created_by=excluded.created_by`,
		winUID, childUID, SanitizeText(firstNonEmpty(reason, "operator_split")), SanitizeText(firstNonEmpty(actor, "admin"))); err != nil {
		return err
	}

	if _, err := tx.Exec(ctx, `
insert into linear_job.jobtrace_job_sources
  (canonical_job_id, source_job_id, source, company_name, external_id, apply_url, first_seen_at, last_seen_at)
select j.id, j.id, c.ats_provider, c.name, j.external_id, j.apply_url,
       coalesce(old.first_seen_at, j.first_seen_at), coalesce(old.last_seen_at, j.last_seen_at)
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
cross join (select min(first_seen_at) as first_seen_at, max(last_seen_at) as last_seen_at
            from linear_job.jobtrace_job_sources where source_job_id = $1::uuid) old
where j.id = $1::uuid
on conflict (canonical_job_id, source_job_id) do update
set first_seen_at = excluded.first_seen_at, last_seen_at = excluded.last_seen_at`, childUID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `delete from linear_job.jobtrace_job_sources where source_job_id=$1::uuid and canonical_job_id<>$1::uuid`, childUID); err != nil {
		return err
	}
	// Rich fields may have been copied between jobs during the old merge. Force
	// their own sources to refresh those fields on the next successful poll.
	if _, err := tx.Exec(ctx, `update linear_job.jobtrace_jobs set content_hash='' where id in ($1::uuid,$2::uuid)`, winUID, childUID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `update linear_job.jobtrace_companies set http_etag='',http_last_modified=''
where id in (select company_id from linear_job.jobtrace_jobs where id in ($1::uuid,$2::uuid))`, winUID, childUID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

type sweepJobRow struct {
	ID          string
	UID         pgtype.UUID
	CompanyID   string
	CanonCompID string
	CompanyNorm string
	Title       string
	Location    string
	Remote      bool
	CanonURL    string
	DedupeFP    string
	Priority    int32
	Provider    string
	CompanyName string
	ExternalID  string
	ApplyURL    string
	FirstSeen   time.Time
	HasSalary   bool
	DescLen     int
}

func sortSweepCandidates(jobs []sweepJobRow) {
	sort.SliceStable(jobs, func(i, j int) bool {
		if jobs[i].Priority != jobs[j].Priority {
			return jobs[i].Priority > jobs[j].Priority
		}
		if jobs[i].HasSalary != jobs[j].HasSalary {
			return jobs[i].HasSalary
		}
		if jobs[i].DescLen != jobs[j].DescLen {
			return jobs[i].DescLen > jobs[j].DescLen
		}
		return jobs[i].FirstSeen.Before(jobs[j].FirstSeen)
	})
}

// RunDedupeSweep scans active canonical jobs for unmerged exact or same-employer
// fuzzy duplicates (respecting operator split exclusions) and merges them onto
// the highest-priority canonical primary.
func RunDedupeSweep(ctx context.Context, db *database.DB, limit int) (DedupeSweepReport, error) {
	if limit <= 0 || limit > 5000 {
		limit = 2000
	}
	rows, err := db.Pool().Query(ctx, `
with active as (
  select
    j.id,
    j.company_id,
    coalesce(c.canonical_company_id::text, '') as canon_comp_id,
    c.name as company_name,
    c.ats_provider,
    j.title,
    j.location,
    j.remote,
    j.canonical_apply_url,
    j.dedupe_fingerprint,
    j.source_priority,
    j.external_id,
    j.apply_url,
    j.first_seen_at,
    (j.comp_min is not null or j.salary_min is not null) as has_salary,
    length(j.description)::int as desc_len,
    coalesce(nullif(c.canonical_company_id::text, ''), nullif(regexp_replace(lower(c.name), '[^a-z0-9]+', '', 'g'), ''), j.company_id::text) as emp_key,
    coalesce((regexp_match(lower(j.title), '[a-z0-9]+'))[1], '') as title_word
  from linear_job.jobtrace_jobs j
  join linear_job.jobtrace_companies c on c.id = j.company_id
  where j.is_canonical
    and j.status = 'active'
    and not j.hidden
    -- A member's extension clip is private: merged into a public cluster it
    -- would parent (and hide) public postings or publish its sighting, the
    -- damage migration 418 repaired. Ingest's cluster step skips clips too.
    and j.owner_profile_id is null
),
candidate_counts as (
  select *,
    case when canonical_apply_url <> '' then count(*) over (partition by canonical_apply_url) else 1 end as url_cnt,
    case when dedupe_fingerprint <> '' then count(*) over (partition by dedupe_fingerprint) else 1 end as fp_cnt,
    count(*) over (partition by emp_key) as emp_cnt
  from active
),
-- A correlated EXISTS over the unindexed CTE rescanned every active job per
-- candidate and hit the 90s statement timeout (~100k active jobs). An equi-join
-- on emp_key hashes, so the cost is the sum of squared employer sizes. Large
-- employers (about 30% of jobs) would dominate that sum, so past the cap they
-- pair only titles sharing a first word, which pass 2's 0.85 token Jaccard all
-- but requires anyway.
fuzzy as materialized (
  select a.id as a_id, b.id as b_id
  from candidate_counts a
  join candidate_counts b on b.emp_key = a.emp_key and b.id > a.id
  where a.emp_cnt between 2 and 400
    and (a.company_id <> b.company_id or a.external_id <> b.external_id)
    and similarity(lower(a.title), lower(b.title)) >= 0.45
  union all
  select a.id, b.id
  from candidate_counts a
  join candidate_counts b
    on b.emp_key = a.emp_key and b.title_word = a.title_word and b.id > a.id
  where a.emp_cnt > 400
    and a.title_word <> ''
    and (a.company_id <> b.company_id or a.external_id <> b.external_id)
    and similarity(lower(a.title), lower(b.title)) >= 0.45
),
fuzzy_ids as (
  select a_id as id from fuzzy
  union
  select b_id from fuzzy
),
prioritized as (
  select *,
    case when url_cnt > 1 or fp_cnt > 1 then 0 else 1 end as tier
  from candidate_counts
  where url_cnt > 1
     or fp_cnt > 1
     or id in (select id from fuzzy_ids)
)
select
  id::text,
  company_id::text,
  canon_comp_id,
  company_name,
  ats_provider,
  title,
  location,
  remote,
  canonical_apply_url,
  dedupe_fingerprint,
  source_priority,
  external_id,
  apply_url,
  first_seen_at,
  has_salary,
  desc_len
from prioritized
order by tier asc, source_priority desc, has_salary desc, desc_len desc, first_seen_at asc
limit $1`, limit)
	if err != nil {
		return DedupeSweepReport{}, err
	}
	defer rows.Close()

	var jobs []sweepJobRow
	for rows.Next() {
		var r sweepJobRow
		if err := rows.Scan(&r.ID, &r.CompanyID, &r.CanonCompID, &r.CompanyName, &r.Provider, &r.Title, &r.Location, &r.Remote, &r.CanonURL, &r.DedupeFP, &r.Priority, &r.ExternalID, &r.ApplyURL, &r.FirstSeen, &r.HasSalary, &r.DescLen); err != nil {
			return DedupeSweepReport{}, err
		}
		uid, perr := database.ParseUUID(r.ID)
		if perr != nil {
			continue
		}
		r.UID = uid
		r.CompanyNorm = companyNormalizedKey(r.CompanyName)
		jobs = append(jobs, r)
	}
	if err := rows.Err(); err != nil {
		return DedupeSweepReport{}, err
	}

	report := DedupeSweepReport{ScannedJobs: len(jobs)}
	retired := map[string]bool{}

	mergePairWithCheck := func(winner, loser sweepJobRow, isFuzzy bool) bool {
		if retired[winner.ID] || retired[loser.ID] || winner.ID == loser.ID {
			return false
		}
		if winner.CompanyID == loser.CompanyID && winner.ExternalID != "" && loser.ExternalID != "" && winner.ExternalID != loser.ExternalID {
			return false
		}
		tx, err := db.Pool().Begin(ctx)
		if err != nil {
			return false
		}
		defer tx.Rollback(ctx) //nolint:errcheck
		q := db.Q.WithTx(tx)
		allowed, err := canMergeAutomatically(ctx, q, winner.UID, loser.UID)
		if err != nil || !allowed {
			return false
		}
		_, _, merr := mergeJobPair(ctx, q, loser.UID, loser.Priority, winner.UID, winner.Priority)
		if merr == nil {
			merr = tx.Commit(ctx)
		}
		if merr != nil {
			return false
		}
		retired[loser.ID] = true
		if isFuzzy {
			report.MergedFuzzy++
		} else {
			report.MergedExact++
		}
		return true
	}

	sortSweepCandidates(jobs)

	// Pass 1: exact canonical URL or dedupe_fingerprint buckets.
	type exactURLKey struct {
		url, employer, title, location string
	}
	byURL := map[exactURLKey]sweepJobRow{}
	byFP := map[string]sweepJobRow{}
	for _, j := range jobs {
		if j.CanonURL != "" {
			key := exactURLKey{
				url: j.CanonURL, employer: firstNonEmpty(j.CanonCompID, j.CompanyNorm, j.CompanyID),
				title: strings.ToLower(strings.TrimSpace(j.Title)), location: strings.ToLower(strings.TrimSpace(j.Location)),
			}
			if postingApplyURL.MatchString(j.CanonURL) {
				key.employer, key.location = "", ""
			}
			if win, ok := byURL[key]; ok {
				if mergePairWithCheck(win, j, false) {
					continue
				}
			} else {
				byURL[key] = j
			}
		}
		if j.DedupeFP != "" {
			if win, ok := byFP[j.DedupeFP]; ok {
				if mergePairWithCheck(win, j, false) {
					continue
				}
			} else {
				byFP[j.DedupeFP] = j
			}
		}
	}

	// Pass 2: fuzzy near-duplicates within the same employer.
	byEmployer := map[string][]sweepJobRow{}
	for _, j := range jobs {
		if retired[j.ID] {
			continue
		}
		empKey := firstNonEmpty(j.CanonCompID, j.CompanyNorm, j.CompanyID)
		byEmployer[empKey] = append(byEmployer[empKey], j)
	}
	for _, group := range byEmployer {
		if len(group) < 2 {
			continue
		}
		sortSweepCandidates(group)
		for i := 0; i < len(group); i++ {
			if retired[group[i].ID] {
				continue
			}
			for k := i + 1; k < len(group); k++ {
				if retired[group[k].ID] {
					continue
				}
				if TitleTokenJaccard(group[i].Title, group[k].Title) < 0.85 {
					continue
				}
				if !LocationsCompatibleForFuzzy(group[i].Location, group[i].Remote, group[k].Location, group[k].Remote) {
					continue
				}
				mergePairWithCheck(group[i], group[k], true)
			}
		}
	}

	return report, nil
}
