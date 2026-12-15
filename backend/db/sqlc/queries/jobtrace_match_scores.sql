-- name: UpsertJobtraceMatchScore :exec
-- Re-scoring the same (resume, job) pair overwrites in place; scored_at moves
-- so callers can tell a fresh row from one carried over from an earlier run.
insert into linear_job.jobtrace_match_scores
  (resume_id, job_id, score, skill_score, role_score, vector_score, verdict, confidence,
   requirement_count, matched_skills, missing_skills, scored_at)
values ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
on conflict (resume_id, job_id) do update
  set score             = excluded.score,
      skill_score       = excluded.skill_score,
      role_score        = excluded.role_score,
      vector_score      = excluded.vector_score,
      verdict           = excluded.verdict,
      confidence        = excluded.confidence,
      requirement_count = excluded.requirement_count,
      matched_skills    = excluded.matched_skills,
      missing_skills    = excluded.missing_skills,
      scored_at         = now();

-- name: CountJobtraceMatchScoresAtOrAbove :one
-- The "Job Matches Found: N" tile. Counts every scored job at or above the
-- floor across the whole board, not just the loaded page — which is the point
-- of persisting the score. Hidden and gone jobs are excluded so the tile
-- counts jobs the user could actually still apply to.
select count(*)::bigint
from linear_job.jobtrace_match_scores s
join linear_job.jobtrace_jobs j on j.id = s.job_id
where s.resume_id = $1::uuid
  and s.score >= $2::int
  and not j.hidden
  and j.is_canonical
  and (j.owner_profile_id is null or j.owner_profile_id = (
    select r.owner_profile_id from linear_job.resumes r where r.id = s.resume_id))
  and j.status = 'active';

-- name: CountJobtraceMatchScoresForResume :one
-- Any stored score for the résumé against an active visible job. Used by
-- GET /api/jobs/matches to decide scoring=pending vs ready.
select count(*)::bigint
from linear_job.jobtrace_match_scores s
join linear_job.jobtrace_jobs j on j.id = s.job_id
where s.resume_id = $1::uuid
  and not j.hidden
  and j.is_canonical
  and (j.owner_profile_id is null or j.owner_profile_id = (
    select r.owner_profile_id from linear_job.resumes r where r.id = s.resume_id))
  and j.status = 'active';

-- name: ListTopJobtraceMatchesForResume :many
-- Catalog-ranked matches for ResumeLab: persisted hybrid scores joined to the
-- job summary shape the board already uses.
select
  j.id::text as jid,
  j.company_id::text as j_company_id,
  c.name as company_name,
  c.slug as company_slug,
  c.ats_provider as company_ats_provider,
  c.logo_url as company_logo_url,
  j.title,
  j.location,
  j.remote,
  j.department,
  j.role_category,
  j.apply_url,
  j.apply_email,
  j.status,
  j.ghost_score,
  j.posted_at,
  j.first_seen_at,
  j.last_seen_at,
  j.last_changed_at,
  j.disappeared_at,
  j.latitude,
  j.longitude,
  s.score,
  s.skill_score,
  s.role_score,
  s.vector_score,
  s.verdict,
  s.confidence,
  s.requirement_count,
  s.matched_skills,
  s.missing_skills
from linear_job.jobtrace_match_scores s
join linear_job.jobtrace_jobs j on j.id = s.job_id
join linear_job.jobtrace_companies c on c.id = j.company_id
where s.resume_id = $1::uuid
  and s.score >= $2::int
  and ($4::text = '' or j.country = $4::text)
  and not j.hidden
  and j.is_canonical
  and (j.owner_profile_id is null or j.owner_profile_id = (
    select r.owner_profile_id from linear_job.resumes r where r.id = s.resume_id))
  and j.status = 'active'
order by
  case when least(j.posted_at, j.first_seen_at) <= now() - interval '720 hours' then 1 else 0 end asc,
  s.score desc, j.last_seen_at desc
limit $3::int;

-- name: DeleteJobtraceMatchScoresByResume :execrows
-- Invalidation. A score describes the resume text it was computed from, so
-- every path that changes a resume's mapping must call this; the rows are
-- recomputed on next scoring. Resume deletion is already handled by the FK.
delete from linear_job.jobtrace_match_scores
where resume_id = $1::uuid;
