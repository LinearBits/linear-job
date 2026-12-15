package ingest

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type companyCandidateRow struct {
	ID          string
	Name        string
	Slug        string
	Provider    string
	Token       string
	AutoCreated bool
	PollEnabled bool
	CanonID     string
	Domain      string
	ActiveJobs  int
	CreatedAt   time.Time
}

func companyWinnerScore(c companyCandidateRow) int {
	score := int(SourcePriority(c.Provider)) * 10
	if !c.AutoCreated {
		score += 5000
	}
	if c.PollEnabled {
		score += 500
	}
	score += c.ActiveJobs
	return score
}

// FindDuplicateCompanyCandidates identifies pairs of jobtrace_companies rows that
// likely represent the same employer (shared canonical company, domain, or
// matching normalized name) so operators can review and merge them.
func FindDuplicateCompanyCandidates(ctx context.Context, db *database.DB, limit int) ([]DuplicateCompanyGroup, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := db.Pool().Query(ctx, `
with base as (
  select
    jc.id::text as id,
    jc.name,
    jc.slug,
    jc.ats_provider,
    jc.board_token,
    jc.auto_created,
    jc.poll_enabled,
    coalesce(jc.canonical_company_id::text, '') as canon_id,
    coalesce(co.domain, '') as domain,
    count(j.id) filter (where j.status = 'active' and not j.hidden)::int as active_jobs,
    jc.created_at,
    regexp_replace(lower(jc.name), '[^a-z0-9]+', '', 'g') as norm_name
  from linear_job.jobtrace_companies jc
  left join linear_job.companies co on co.id = jc.canonical_company_id
  left join linear_job.jobtrace_jobs j on j.company_id = jc.id
  where not exists (
    select 1 from linear_job.employer_organizations o where o.catalog_company_id = jc.id
  )
  group by jc.id, co.domain
),
dups as (
  select *,
    case when canon_id <> '' then count(*) over (partition by canon_id) else 1 end as canon_cnt,
    case when norm_name <> '' then count(*) over (partition by left(norm_name, 6)) else 1 end as prefix_cnt
  from base
)
select
  id,
  name,
  slug,
  ats_provider,
  board_token,
  auto_created,
  poll_enabled,
  canon_id,
  domain,
  active_jobs,
  created_at
from dups
where canon_cnt > 1 or prefix_cnt > 1
order by active_jobs desc, auto_created asc, created_at desc
limit 5000`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var all []companyCandidateRow
	for rows.Next() {
		var r companyCandidateRow
		if err := rows.Scan(&r.ID, &r.Name, &r.Slug, &r.Provider, &r.Token, &r.AutoCreated, &r.PollEnabled, &r.CanonID, &r.Domain, &r.ActiveJobs, &r.CreatedAt); err != nil {
			return nil, err
		}
		all = append(all, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	buckets := map[string][]companyCandidateRow{}
	for _, r := range all {
		key := companyNormalizedKey(r.Name)
		if key == "" {
			key = strings.ToLower(strings.TrimSpace(r.Slug))
		}
		if key == "" {
			continue
		}
		buckets[key] = append(buckets[key], r)
	}

	var out []DuplicateCompanyGroup
	seenPair := map[string]bool{}
	addPair := func(a, b companyCandidateRow, reason string, score float64) {
		if a.ID == b.ID {
			return
		}
		pk := a.ID + ":" + b.ID
		if a.ID > b.ID {
			pk = b.ID + ":" + a.ID
		}
		if seenPair[pk] {
			return
		}
		seenPair[pk] = true
		win, lose := a, b
		if companyWinnerScore(b) > companyWinnerScore(a) {
			win, lose = b, a
		}
		out = append(out, DuplicateCompanyGroup{
			KeepID:        win.ID,
			KeepName:      win.Name,
			KeepSlug:      win.Slug,
			KeepProvider:  win.Provider,
			KeepToken:     win.Token,
			KeepJobs:      win.ActiveJobs,
			MergeID:       lose.ID,
			MergeName:     lose.Name,
			MergeSlug:     lose.Slug,
			MergeProvider: lose.Provider,
			MergeToken:    lose.Token,
			MergeJobs:     lose.ActiveJobs,
			Reason:        reason,
			Score:         score,
		})
	}

	for _, group := range buckets {
		if len(group) < 2 {
			continue
		}
		for i := 0; i < len(group); i++ {
			for k := i + 1; k < len(group); k++ {
				if group[i].CanonID != "" && group[i].CanonID == group[k].CanonID {
					addPair(group[i], group[k], "same_canonical_company", 1.0)
				} else if companyNamesMatch(group[i].Name, group[k].Name) {
					addPair(group[i], group[k], "normalized_name_match", 0.95)
				}
			}
		}
	}

	sort.Slice(out, func(i, j int) bool {
		if out[i].Score != out[j].Score {
			return out[i].Score > out[j].Score
		}
		return (out[i].KeepJobs + out[i].MergeJobs) > (out[j].KeepJobs + out[j].MergeJobs)
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

// absorbCollidingJob folds mergeJob (a posting the kept company already has
// under the same external id) into keepJob's duplicate cluster instead of
// deleting it. Deleting it used to null every candidate's application, AI
// Apply run and mail thread link to it, cascade away their review decisions,
// saved-search hits and match scores, and orphan its own cluster children
// (is_canonical=false with no parent), hiding them from search for good.
// The absorbed row is renamed so it cannot collide on (company_id,
// external_id) when it moves, and is closed so polling never revives it.
func absorbCollidingJob(ctx context.Context, tx pgx.Tx, q *postgres.Queries, keepJob, mergeJob pgtype.UUID) error {
	keepRoot, err := q.ResolveCanonicalJobID(ctx, keepJob)
	if err != nil {
		return err
	}
	mergeRoot, err := q.ResolveCanonicalJobID(ctx, mergeJob)
	if err != nil {
		return err
	}
	winner, err := database.ParseUUID(keepRoot)
	if err != nil {
		return err
	}
	loser, err := database.ParseUUID(mergeRoot)
	if err != nil {
		return err
	}
	if winner != loser {
		if err := q.MergeJobRichFieldsToCanonical(ctx, postgres.MergeJobRichFieldsToCanonicalParams{
			WinnerID: winner,
			SourceID: loser,
		}); err != nil {
			return err
		}
		// Moves the merged root and every child of it under the kept root.
		if err := q.MarkJobDuplicateOf(ctx, postgres.MarkJobDuplicateOfParams{
			WinnerID: winner,
			ChildID:  loser,
		}); err != nil {
			return err
		}
		if err := q.RepointJobSourceSightings(ctx, postgres.RepointJobSourceSightingsParams{
			WinnerID: winner,
			OldID:    loser,
		}); err != nil {
			return err
		}
		if err := q.DeleteOldJobSourceSightings(ctx, postgres.DeleteOldJobSourceSightingsParams{
			OldID:    loser,
			WinnerID: winner,
		}); err != nil {
			return err
		}
		if err := q.RepointJobIdentity(ctx, postgres.RepointJobIdentityParams{WinnerID: winner, OldID: loser}); err != nil {
			return err
		}
	}
	if winner == mergeJob {
		// The colliding row already roots the kept posting's cluster: leave it
		// canonical and only free its external id.
		_, err = tx.Exec(ctx, `
update linear_job.jobtrace_jobs
set external_id = external_id || '#merged:' || id::text
where id = $1::uuid`, mergeJob)
		return err
	}
	_, err = tx.Exec(ctx, `
update linear_job.jobtrace_jobs
set external_id = external_id || '#merged:' || id::text,
    status = 'gone',
    disappeared_at = coalesce(disappeared_at, now())
where id = $1::uuid`, mergeJob)
	return err
}

// ErrEmployerCatalogCompany refuses a merge that involves an employer's own
// catalog company.
var ErrEmployerCatalogCompany error = &RefusedChange{Conflict: true, Reason: "an employer's own catalog company cannot be merged; its postings are managed from the employer workspace"}

// MergeCompanies consolidates mergeID into keepID inside a single transaction,
// transferring non-conflicting jobs, deduplicating external_id collisions,
// repointing watches/suggestions, and deleting the redundant company row.
func MergeCompanies(ctx context.Context, db *database.DB, keepID, mergeID string) (CompanyMergeResult, error) {
	if keepID == "" || mergeID == "" || keepID == mergeID {
		return CompanyMergeResult{}, invalidChange("keepId and mergeId must be distinct company UUIDs")
	}
	keepUID, err := database.ParseUUID(keepID)
	if err != nil {
		return CompanyMergeResult{}, invalidChange("invalid keepId")
	}
	mergeUID, err := database.ParseUUID(mergeID)
	if err != nil {
		return CompanyMergeResult{}, invalidChange("invalid mergeId")
	}

	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		return CompanyMergeResult{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	q := db.Q.WithTx(tx)

	// Verify both companies exist.
	var keepProvider, mergeProvider string
	if err := tx.QueryRow(ctx, `
select k.ats_provider, m.ats_provider
from linear_job.jobtrace_companies k cross join linear_job.jobtrace_companies m
where k.id = $1::uuid and m.id = $2::uuid`, keepUID, mergeUID).Scan(&keepProvider, &mergeProvider); err != nil {
		if database.IsNoRows(err) {
			return CompanyMergeResult{}, ErrCompanyNotFound
		}
		return CompanyMergeResult{}, err
	}
	// An employer's catalog company holds the postings it publishes from the
	// employer workspace, keyed to that row. Merged away, the employer is
	// unlinked and its next publish forks a duplicate while close and pause no
	// longer reach the moved jobs; merged into, a polled board's jobs land
	// under a row nothing polls or expires.
	var employerCatalog bool
	if err := tx.QueryRow(ctx, `
select exists(
  select 1 from linear_job.employer_organizations
  where catalog_company_id in ($1::uuid, $2::uuid)
)`, keepUID, mergeUID).Scan(&employerCatalog); err != nil {
		return CompanyMergeResult{}, err
	}
	if employerCatalog {
		return CompanyMergeResult{}, ErrEmployerCatalogCompany
	}
	if keepProvider != mergeProvider && SourcePriority(keepProvider) >= 90 && SourcePriority(mergeProvider) >= 90 {
		var hasPostings bool
		if err := tx.QueryRow(ctx, `select exists(select 1 from linear_job.jobtrace_jobs where company_id = $1)`, mergeUID).Scan(&hasPostings); err != nil {
			return CompanyMergeResult{}, err
		}
		if hasPostings {
			return CompanyMergeResult{}, conflictingChange("separate ATS providers must keep their own company postings")
		}
	}

	// Copy non-empty metadata fields onto keepID.
	if _, err := tx.Exec(ctx, `
update linear_job.jobtrace_companies as dst
set careers_url = case when dst.careers_url <> '' then dst.careers_url else src.careers_url end,
    logo_url = case when dst.logo_url <> '' then dst.logo_url else src.logo_url end,
    canonical_company_id = coalesce(dst.canonical_company_id, src.canonical_company_id)
from linear_job.jobtrace_companies as src
where dst.id = $1::uuid and src.id = $2::uuid`, keepUID, mergeUID); err != nil {
		return CompanyMergeResult{}, fmt.Errorf("merge company metadata: %w", err)
	}

	// Handle any external_id collisions before reassigning company_id.
	collRows, err := tx.Query(ctx, `
select k.id::text, k.source_priority, m.id::text, m.source_priority
from linear_job.jobtrace_jobs m
join linear_job.jobtrace_jobs k on k.company_id = $1::uuid and k.external_id = m.external_id
where m.company_id = $2::uuid`, keepUID, mergeUID)
	if err != nil {
		return CompanyMergeResult{}, err
	}
	type colPair struct {
		keepJobID  string
		keepPrio   int32
		mergeJobID string
		mergePrio  int32
	}
	var collisions []colPair
	for collRows.Next() {
		var p colPair
		if err := collRows.Scan(&p.keepJobID, &p.keepPrio, &p.mergeJobID, &p.mergePrio); err != nil {
			collRows.Close()
			return CompanyMergeResult{}, err
		}
		collisions = append(collisions, p)
	}
	if err := collRows.Err(); err != nil {
		collRows.Close()
		return CompanyMergeResult{}, err
	}
	collRows.Close()

	res := CompanyMergeResult{KeepID: keepID, MergeID: mergeID}
	for _, p := range collisions {
		kUID, kerr := database.ParseUUID(p.keepJobID)
		mUID, merr := database.ParseUUID(p.mergeJobID)
		if kerr != nil || merr != nil {
			continue
		}
		if err := absorbCollidingJob(ctx, tx, q, kUID, mUID); err != nil {
			return CompanyMergeResult{}, fmt.Errorf("merge job %s into %s: %w", p.mergeJobID, p.keepJobID, err)
		}
		res.MergedJobs++
	}

	tag, err := tx.Exec(ctx, `update linear_job.jobtrace_jobs set company_id = $1::uuid where company_id = $2::uuid`, keepUID, mergeUID)
	if err != nil {
		return CompanyMergeResult{}, err
	}
	res.MovedJobs = int(tag.RowsAffected())

	// Repoint watches without violating (profile_id, company_id) uniqueness.
	if _, err := tx.Exec(ctx, `
delete from linear_job.jobtrace_company_watches w
where w.company_id = $2::uuid
  and exists (
    select 1 from linear_job.jobtrace_company_watches k
    where k.company_id = $1::uuid and k.profile_id = w.profile_id
  )`, keepUID, mergeUID); err != nil {
		return CompanyMergeResult{}, fmt.Errorf("dedupe company watches: %w", err)
	}
	if _, err := tx.Exec(ctx, `update linear_job.jobtrace_company_watches set company_id = $1::uuid where company_id = $2::uuid`, keepUID, mergeUID); err != nil {
		return CompanyMergeResult{}, fmt.Errorf("repoint company watches: %w", err)
	}
	if _, err := tx.Exec(ctx, `update linear_job.jobtrace_company_suggestions set promoted_company_id = $1::uuid where promoted_company_id = $2::uuid`, keepUID, mergeUID); err != nil {
		return CompanyMergeResult{}, fmt.Errorf("repoint company suggestions: %w", err)
	}
	// These references are "on delete set null": deleting the merged row would
	// silently unlink members' contacts and application company discoveries.
	for _, stmt := range []string{
		`update linear_job.jobtrace_contacts set company_id = $1::uuid where company_id = $2::uuid`,
		`update linear_job.jobtrace_company_discovery set board_id = $1::uuid where board_id = $2::uuid`,
	} {
		if _, err := tx.Exec(ctx, stmt, keepUID, mergeUID); err != nil {
			return CompanyMergeResult{}, err
		}
	}
	if err := moveMergedCompanyLogo(ctx, tx, keepUID.String(), mergeUID.String()); err != nil {
		return CompanyMergeResult{}, err
	}

	if _, err := tx.Exec(ctx, `delete from linear_job.jobtrace_companies where id = $1::uuid`, mergeUID); err != nil {
		return CompanyMergeResult{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return CompanyMergeResult{}, err
	}
	return res, nil
}

// moveMergedCompanyLogo keeps a self-hosted logo alive through a merge. The
// merged row's cached bytes cascade away with it, while the kept row (filled
// from the merged one) and canonical employers may still point at the merged
// row's serve path, which would then answer 404 on every board render.
func moveMergedCompanyLogo(ctx context.Context, tx pgx.Tx, keepID, mergeID string) error {
	if _, err := tx.Exec(ctx, `
insert into linear_job.jobtrace_company_logos (company_id, content_type, bytes, source, etag, fetched_at)
select $1::uuid, content_type, bytes, source, etag, fetched_at
from linear_job.jobtrace_company_logos
where company_id = $2::uuid
on conflict (company_id) do nothing`, keepID, mergeID); err != nil {
		return err
	}
	keepPath, mergePath := companyLogoPath(keepID), companyLogoPath(mergeID)
	var kept bool
	if err := tx.QueryRow(ctx, `select exists(select 1 from linear_job.jobtrace_company_logos where company_id = $1::uuid)`, keepID).Scan(&kept); err != nil {
		return err
	}
	if !kept {
		keepPath = ""
	}
	if _, err := tx.Exec(ctx, `update linear_job.jobtrace_companies set logo_url = $1 where logo_url = $2`, keepPath, mergePath); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `update linear_job.companies set logo_url = $1 where logo_url = $2`, keepPath, mergePath)
	return err
}
