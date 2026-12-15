package ingest

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// promoteSiblingsOfClosedPrimaries runs inside the expiry transaction. For
// every cluster primary that is no longer active (gone or unverified) but
// still has an active public sibling, the sibling with the best source
// becomes primary. It inherits the old primary's sightings, match scores,
// saved-search alerts (moved, so each delivery is counted once) and member
// reports, so nobody is alerted to it twice. It takes the old primary's
// earlier first sighting and posting date only when the old primary is the
// same posting (canonical apply URL) or a source at least as trusted.
func promoteSiblingsOfClosedPrimaries(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
with dead_canon as (
  select id, first_seen_at, posted_at, source_priority, canonical_apply_url from linear_job.jobtrace_jobs
  where status <> 'active' and not hidden
    and exists (
      select 1 from linear_job.jobtrace_jobs s
      where s.canonical_job_id = jobtrace_jobs.id and s.status = 'active' and not s.hidden
        and s.owner_profile_id is null
    )
), next_canon as (
  select distinct on (s.canonical_job_id)
    s.canonical_job_id as old_id,
    s.id as winner_id,
    case when (d.canonical_apply_url <> '' and d.canonical_apply_url = s.canonical_apply_url)
              or d.source_priority >= s.source_priority
         then d.first_seen_at end as old_first_seen_at,
    case when (d.canonical_apply_url <> '' and d.canonical_apply_url = s.canonical_apply_url)
              or d.source_priority >= s.source_priority
         then d.posted_at end as old_posted_at
  from linear_job.jobtrace_jobs s
  join dead_canon d on d.id = s.canonical_job_id
  -- As FindReplacementCanonicalSibling: a private clip never parents a cluster.
  where s.status = 'active' and not s.hidden and s.owner_profile_id is null
  order by s.canonical_job_id, s.source_priority desc, length(s.description) desc, s.last_seen_at desc
), upd_jobs as (
  update linear_job.jobtrace_jobs j
  set is_canonical = (j.id = n.winner_id),
      canonical_job_id = case when j.id = n.winner_id then null else n.winner_id end,
      first_seen_at = case when j.id = n.winner_id then least(j.first_seen_at, n.old_first_seen_at) else j.first_seen_at end,
      posted_at = case when j.id = n.winner_id then least(j.posted_at, n.old_posted_at) else j.posted_at end
  from next_canon n
  where j.id = n.old_id or j.canonical_job_id = n.old_id or j.id = n.winner_id
  returning j.id
), ins_sources as (
  insert into linear_job.jobtrace_job_sources
    (canonical_job_id, source_job_id, source, company_name, external_id, apply_url, first_seen_at, last_seen_at)
  select
    n.winner_id, s.source_job_id, s.source, s.company_name, s.external_id, s.apply_url, s.first_seen_at, s.last_seen_at
  from linear_job.jobtrace_job_sources s
  join next_canon n on n.old_id = s.canonical_job_id
  on conflict (canonical_job_id, source_job_id) do update set
    last_seen_at = greatest(jobtrace_job_sources.last_seen_at, excluded.last_seen_at)
  returning id
), moved_scores as (
  insert into linear_job.jobtrace_match_scores
    (resume_id, job_id, score, skill_score, role_score, verdict, confidence, requirement_count,
     matched_skills, missing_skills, scored_at, vector_score, scorer_version)
  select m.resume_id, n.winner_id, m.score, m.skill_score, m.role_score, m.verdict, m.confidence,
         m.requirement_count, m.matched_skills, m.missing_skills, m.scored_at, m.vector_score, m.scorer_version
  from linear_job.jobtrace_match_scores m
  join next_canon n on n.old_id = m.job_id
  on conflict (resume_id, job_id) do nothing
), dropped_scores as (
  delete from linear_job.jobtrace_match_scores m
  using next_canon n
  where m.job_id = n.old_id
), moved_hits as (
  insert into linear_job.jobtrace_saved_search_hits (search_id, job_id, score, alerted_at, priority_in_app)
  select h.search_id, n.winner_id, h.score, h.alerted_at, h.priority_in_app
  from linear_job.jobtrace_saved_search_hits h
  join next_canon n on n.old_id = h.job_id
  on conflict (search_id, job_id) do nothing
), dropped_hits as (
  delete from linear_job.jobtrace_saved_search_hits h
  using next_canon n
  where h.job_id = n.old_id
), moved_reports as (
  insert into linear_job.jobtrace_job_reports (job_id, profile_id, reason, details, created_at)
  select n.winner_id, r.profile_id, r.reason, r.details, r.created_at
  from linear_job.jobtrace_job_reports r
  join next_canon n on n.old_id = r.job_id
  on conflict (job_id, profile_id) do nothing
)
delete from linear_job.jobtrace_job_sources s
using next_canon n
where s.canonical_job_id = n.old_id`)
	return err
}
