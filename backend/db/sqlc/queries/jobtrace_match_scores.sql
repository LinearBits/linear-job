-- name: UpsertJobtraceMatchScore :exec
-- Re-scoring the same (resume, job) pair overwrites in place; scored_at moves
-- so callers can tell a fresh row from one carried over from an earlier run.
-- A lexicon-only write (vector_score 0) never overwrites a blended row.
insert into linear_job.jobtrace_match_scores
  (resume_id, job_id, score, skill_score, role_score, vector_score, verdict, confidence,
   requirement_count, matched_skills, missing_skills, scorer_version, scored_at)
values ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, sqlc.arg(scorer_version)::text, now())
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
      scorer_version    = excluded.scorer_version,
      scored_at         = now()
  where excluded.vector_score > 0 or linear_job.jobtrace_match_scores.vector_score = 0;

-- name: ListJobtraceMatchVectorScores :many
-- The stored vector (cosine) part of a résumé's blended scores for jobs, so a
-- request-time fit of a catalog job blends exactly like the board did.
select s.job_id::text as job_id, s.vector_score
from linear_job.jobtrace_match_scores s
where s.resume_id = sqlc.arg(resume_id)::uuid
  and s.job_id = any(sqlc.arg(job_ids)::uuid[])
  and s.vector_score > 0;

-- name: CountJobtraceMatchCoverage :one
-- "Scored N of M": active canonical jobs the résumé's owner can see, and how
-- many of them have a stored score for it.
select
  count(s.job_id)::bigint as scored,
  count(*)::bigint as total
from linear_job.jobtrace_jobs j
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = sqlc.arg(resume_id)::uuid
where j.status = 'active'
  and not j.hidden
  and j.is_canonical
  and (j.owner_profile_id is null or j.owner_profile_id = sqlc.narg(owner_profile_id)::uuid);

-- name: ListActiveFitResumes :many
-- Résumés scored on ingest: those an active saved search uses, the newest
-- résumé of each profile with autopilot on, and those used on the board in
-- the last 14 days. Deleted résumés never qualify.
with active as (
  select s.resume_id, s.profile_id
  from linear_job.jobtrace_saved_searches s
  where s.active and s.resume_id is not null
  union
  select (
    select r.id from linear_job.resumes r
    where r.owner_profile_id = p.profile_id and r.deleted_at is null
    order by r.updated_at desc, r.id desc limit 1
  ), p.profile_id
  from linear_job.jobtrace_apply_preferences p
  where p.autopilot_enabled
  union
  select a.resume_id, a.profile_id
  from linear_job.jobtrace_fit_resume_activity a
  where a.last_used_at >= now() - interval '14 days'
)
select r.id::text as resume_id, r.owner_profile_id::text as profile_id
from active a
join linear_job.resumes r on r.id = a.resume_id and r.owner_profile_id = a.profile_id
where r.deleted_at is null
order by r.updated_at desc, r.id
limit sqlc.arg(row_limit)::int;

-- name: TouchJobtraceFitResumeActivity :exec
-- Marks a résumé as used on the board; at most one write an hour per résumé.
insert into linear_job.jobtrace_fit_resume_activity (resume_id, profile_id, last_used_at)
values (sqlc.arg(resume_id)::uuid, sqlc.arg(profile_id)::uuid, now())
on conflict (resume_id) do update
  set last_used_at = now(), profile_id = excluded.profile_id
  where linear_job.jobtrace_fit_resume_activity.last_used_at < now() - interval '1 hour';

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
  s.missing_skills,
  coalesce(nullif(s.scorer_version, ''), case when s.vector_score > 0 then 'hybrid-v1' else 'lexicon-v1' end)::text as scorer_version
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
  case when not (least(j.posted_at, j.first_seen_at) > now() - interval '720 hours'
    or (least(j.posted_at, j.first_seen_at) > now() - interval '2160 hours'
      and j.last_seen_at between now() - interval '48 hours' and now()
      and j.last_seen_at >= j.first_seen_at + interval '168 hours')) then 1 else 0 end asc,
  s.score desc, j.last_seen_at desc
limit $3::int;

-- name: DeleteJobtraceMatchScoresByResume :execrows
-- Invalidation. A score describes the resume text it was computed from, so
-- every path that changes a resume's mapping must call this; the rows are
-- recomputed on next scoring. Resume deletion is already handled by the FK.
delete from linear_job.jobtrace_match_scores
where resume_id = $1::uuid;
