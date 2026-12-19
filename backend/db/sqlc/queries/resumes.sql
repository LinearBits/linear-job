-- name: ListResumeSummaries :many
select
  r.id::text as id,
  r.title,
  r.original_filename,
  r.is_public,
  r.file_size_bytes,
  r.parse_status,
  r.parse_mode,
  r.parse_error,
  r.mapping_version,
  -- Only the scalar, never the whole blob: a list of 200 résumés must not carry
  -- 200 copies of the full diagnostics document.
  coalesce((r.parse_diagnostics #>> '{diagnostics,confidence}')::float8, 0)::float8 as parse_confidence,
  (select count(*)::int from linear_job.resume_chunks c where c.resume_id = r.id) as chunk_count,
  exists (
    select 1 from linear_job.resume_chunks c
    where c.resume_id = r.id
    having bool_and(c.embedding_dimensions > 0 and c.embedding_model <> '')
  ) as semantic_ready,
  (r.parse_proposal is not null)::boolean as has_parse_proposal,
  r.updated_at
from linear_job.resumes r
where r.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and r.deleted_at is null
order by r.created_at desc
limit 200;

-- name: CountResumesForOwner :one
-- Live résumés only: a deleted one waiting out its restore window takes no slot.
select count(*)::int
from linear_job.resumes
where owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and deleted_at is null;

-- name: LatestResumeIDForOwner :one
select r.id::text as id
from linear_job.resumes r
where r.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and r.deleted_at is null
order by r.created_at desc
limit 1;

-- name: ListPublicResumeDirectory :many
select
  r.id::text as id,
  r.title,
  r.original_filename,
  r.updated_at,
  p.id::text as owner_profile_id,
  p.display_name as owner_display_name,
  p.avatar_seed as owner_avatar_seed
from linear_job.resumes r
join public.profiles p on p.id = r.owner_profile_id
where r.is_public = true
  and r.deleted_at is null
order by r.updated_at desc
limit 500;

-- name: CreateResume :one
insert into linear_job.resumes (
  owner_profile_id,
  title,
  original_filename,
  content_type,
  file_bytes,
  raw_text,
  mapping,
  is_public,
  file_size_bytes,
  file_sha256,
  parse_status,
  parse_mode,
  parse_error,
  parse_diagnostics,
  mapping_version,
  parsed_at
)
values (
  sqlc.arg(owner_profile_id)::uuid,
  sqlc.arg(title),
  sqlc.arg(original_filename),
  sqlc.arg(content_type),
  sqlc.arg(file_bytes),
  sqlc.arg(raw_text),
  sqlc.arg(mapping),
  sqlc.arg(is_public),
  sqlc.arg(file_size_bytes),
  sqlc.arg(file_sha256),
  sqlc.arg(parse_status),
  sqlc.arg(parse_mode),
  sqlc.arg(parse_error),
  sqlc.arg(parse_diagnostics),
  sqlc.arg(mapping_version),
  sqlc.narg(parsed_at)
)
returning
  id::text,
  owner_profile_id::text,
  title,
  original_filename,
  content_type,
  raw_text,
  mapping,
  is_public,
  file_size_bytes,
  file_sha256,
  parse_status,
  parse_mode,
  parse_error,
  parse_diagnostics,
  mapping_version,
  parsed_at,
  created_at,
  updated_at;

-- name: GetResumeByID :one
select
  r.id::text as id,
  r.owner_profile_id::text as owner_profile_id,
  r.title,
  r.original_filename,
  r.content_type,
  r.raw_text,
  r.mapping,
  r.is_public,
  r.file_size_bytes,
  r.file_sha256,
  r.parse_status,
  r.parse_mode,
  r.parse_error,
  r.parse_diagnostics,
  r.mapping_version,
  r.parsed_at,
  r.parse_proposal,
  (select count(*)::int from linear_job.resume_chunks c where c.resume_id = r.id) as chunk_count,
  exists (
    select 1 from linear_job.resume_chunks c
    where c.resume_id = r.id
    having bool_and(c.embedding_dimensions > 0 and c.embedding_model <> '')
  ) as semantic_ready,
  r.created_at,
  r.updated_at
from linear_job.resumes r
where r.id = sqlc.arg(id)::uuid
  and r.deleted_at is null;

-- name: GetResumeByIDForOwner :one
select
  r.id::text as id,
  r.owner_profile_id::text as owner_profile_id,
  r.title,
  r.original_filename,
  r.content_type,
  r.raw_text,
  r.mapping,
  r.is_public,
  r.file_size_bytes,
  r.file_sha256,
  r.parse_status,
  r.parse_mode,
  r.parse_error,
  r.parse_diagnostics,
  r.mapping_version,
  r.parsed_at,
  r.parse_proposal,
  (select count(*)::int from linear_job.resume_chunks c where c.resume_id = r.id) as chunk_count,
  exists (
    select 1 from linear_job.resume_chunks c
    where c.resume_id = r.id
    having bool_and(c.embedding_dimensions > 0 and c.embedding_model <> '')
  ) as semantic_ready,
  r.created_at,
  r.updated_at
from linear_job.resumes r
where r.id = sqlc.arg(id)::uuid
  and r.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and r.deleted_at is null;

-- name: UpdateResume :execrows
update linear_job.resumes
set
  title = coalesce(sqlc.narg(title), title),
  mapping = coalesce(sqlc.narg(mapping), mapping),
  is_public = coalesce(sqlc.narg(is_public), is_public),
  mapping_version = case
    when sqlc.narg(mapping)::jsonb is null then mapping_version
    else mapping_version + 1
  end,
  -- A save during a reading leaves it running: its result arrives as a
  -- proposal and never touches the mapping, so the edit cannot be lost.
  parse_status = case
    when sqlc.narg(mapping)::jsonb is null or parse_status = 'processing' then parse_status
    else 'ready'
  end,
  parse_error = case
    when sqlc.narg(mapping)::jsonb is null then parse_error
    else ''
  end,
  -- A hand-edited mapping is no longer what any engine produced, so the
  -- provenance must be dropped alongside parse_status/parse_error rather than
  -- letting the résumé keep claiming "layout-v1, 92% confidence".
  parse_diagnostics = case
    when sqlc.narg(mapping)::jsonb is null then parse_diagnostics
    else '{}'::jsonb
  end,
  updated_at = now()
where id = sqlc.arg(id)::uuid
  and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and deleted_at is null;

-- name: BeginResumeProcessing :execrows
update linear_job.resumes
set
  parse_status = 'processing',
  parse_error = '',
  updated_at = now()
where id = sqlc.arg(id)::uuid
  and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and deleted_at is null
  and mapping_version = sqlc.arg(expected_mapping_version);

-- name: CompleteResumeProcessing :execrows
update linear_job.resumes
set
  raw_text = sqlc.arg(raw_text),
  mapping = sqlc.arg(mapping),
  parse_status = sqlc.arg(parse_status),
  parse_mode = sqlc.arg(parse_mode),
  parse_error = sqlc.arg(parse_error),
  parse_diagnostics = sqlc.arg(parse_diagnostics),
  mapping_version = mapping_version + 1,
  parsed_at = now(),
  updated_at = now()
where id = sqlc.arg(id)::uuid
  and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and deleted_at is null
  and parse_status = 'processing'
  and mapping_version = sqlc.arg(expected_mapping_version);

-- name: RecoverStaleResumeProcessing :execrows
-- updated_at is the durable processing lease timestamp. Active jobs are bounded
-- to nine minutes; anything older than the caller's cutoff cannot still own a
-- live worker and is made retryable without changing its mapping/version.
update linear_job.resumes
set
  parse_status = 'needs_review',
  parse_error = 'Resume processing was interrupted. Retry from the resume editor.',
  updated_at = now()
where parse_status = 'processing'
  and updated_at < sqlc.arg(stale_before)::timestamptz;

-- name: DeleteResumeChunks :exec
delete from linear_job.resume_chunks
where resume_id = sqlc.arg(resume_id)::uuid;

-- name: ListResumeChunks :many
select
  content_hash,
  embedding,
  embedding_model
from linear_job.resume_chunks
where resume_id = sqlc.arg(resume_id)::uuid
order by ordinal;

-- name: SoftDeleteResume :execrows
-- Deleting moves a résumé out of every read path but keeps the row, file and
-- history for the restore window. updated_at is left alone: it is the
-- processing lease clock and the library's "edited" order after a restore.
update linear_job.resumes
set deleted_at = now()
where id = sqlc.arg(id)::uuid
  and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and deleted_at is null;

-- name: RestoreResume :execrows
-- Brings a deleted résumé back while its restore window is open. The quota
-- trigger refuses it (resume_limit_reached) when four live résumés exist.
update linear_job.resumes
set deleted_at = null
where id = sqlc.arg(id)::uuid
  and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and deleted_at is not null
  and deleted_at > sqlc.arg(restorable_after)::timestamptz;

-- name: ListDeletedResumeSummaries :many
-- The owner's "Recently deleted": résumés still inside the restore window.
-- The limit matches MaxRetainedResumes: trash counts toward that cap, so a
-- shorter list would hide files the owner must restore or wait out.
select
  r.id::text as id,
  r.title,
  r.original_filename,
  r.deleted_at::timestamptz as deleted_at,
  r.updated_at
from linear_job.resumes r
where r.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and r.deleted_at is not null
  and r.deleted_at > sqlc.arg(restorable_after)::timestamptz
order by r.deleted_at desc
limit 64;

-- name: UpdateResumePresentation :execrows
-- Updates only template_id/presentation (and keeps mapping in sync) without
-- changing mapping_version, content_hash, section_hashes, raw_text, or resume_chunks.
update linear_job.resumes
set
  template_id = sqlc.arg(template_id),
  presentation = sqlc.arg(presentation),
  mapping = sqlc.arg(mapping),
  updated_at = now()
where id = sqlc.arg(id)::uuid
  and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and deleted_at is null;

-- name: CreateResumeVariant :one
insert into linear_job.resume_variants (
  resume_id,
  owner_profile_id,
  label,
  focus,
  target_role,
  mode,
  mapping,
  job_id,
  job_title,
  job_company,
  base_mapping_version,
  base_content_hash,
  patch,
  template_id,
  presentation,
  source_cache_key,
  provider,
  model,
  is_materialized_legacy
)
values (
  sqlc.arg(resume_id)::uuid,
  sqlc.arg(owner_profile_id)::uuid,
  sqlc.arg(label),
  sqlc.arg(focus),
  sqlc.arg(target_role),
  sqlc.arg(mode),
  sqlc.arg(mapping),
  sqlc.narg(job_id)::uuid,
  sqlc.arg(job_title),
  sqlc.arg(job_company),
  sqlc.narg(base_mapping_version),
  sqlc.arg(base_content_hash),
  sqlc.narg(patch),
  sqlc.arg(template_id),
  sqlc.narg(presentation),
  sqlc.arg(source_cache_key),
  sqlc.arg(provider),
  sqlc.arg(model),
  sqlc.arg(is_materialized_legacy)
)
returning
  id::text,
  resume_id::text,
  owner_profile_id::text,
  label,
  focus,
  target_role,
  mode,
  mapping,
  job_id,
  job_title,
  job_company,
  base_mapping_version,
  base_content_hash,
  patch,
  template_id,
  presentation,
  source_cache_key,
  provider,
  model,
  is_materialized_legacy,
  created_at;

-- name: ListResumeVariants :many
select
  v.id::text as id,
  v.resume_id::text as resume_id,
  v.owner_profile_id::text as owner_profile_id,
  v.label,
  v.focus,
  v.target_role,
  v.mode,
  v.mapping,
  v.job_id,
  v.job_title,
  v.job_company,
  v.base_mapping_version,
  v.base_content_hash,
  v.patch,
  v.template_id,
  v.presentation,
  v.source_cache_key,
  v.provider,
  v.model,
  v.is_materialized_legacy,
  v.created_at,
  r.mapping as base_mapping,
  r.content_hash as current_base_content_hash
from linear_job.resume_variants v
join linear_job.resumes r on r.id = v.resume_id
where v.resume_id = sqlc.arg(resume_id)::uuid
  and v.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and r.deleted_at is null
order by v.created_at desc
limit 100;

-- name: UpdateResumeVariantTemplate :one
update linear_job.resume_variants v
set
  template_id = sqlc.arg(template_id),
  presentation = sqlc.narg(presentation)
where v.id = sqlc.arg(id)::uuid
  and v.resume_id = sqlc.arg(resume_id)::uuid
  and v.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
returning
  v.id::text as id,
  v.resume_id::text as resume_id,
  v.owner_profile_id::text as owner_profile_id,
  v.label,
  v.focus,
  v.target_role,
  v.mode,
  v.mapping,
  v.job_id,
  v.job_title,
  v.job_company,
  v.base_mapping_version,
  v.base_content_hash,
  v.patch,
  v.template_id,
  v.presentation,
  v.source_cache_key,
  v.provider,
  v.model,
  v.is_materialized_legacy,
  v.created_at;

-- name: DeleteResumeVariant :execrows
delete from linear_job.resume_variants
where id = sqlc.arg(id)::uuid and owner_profile_id = sqlc.arg(owner_profile_id)::uuid;

-- name: ResumeVariantExistsForOwner :one
select exists (
  select 1 from linear_job.resume_variants v
  join linear_job.resumes r on r.id = v.resume_id
  where v.id = sqlc.arg(id)::uuid
    and v.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
    and r.deleted_at is null
);

-- name: GetResumeFileForOwner :one
-- Returns the original uploaded résumé file for attaching to an application
-- email. Owner-scoped so one profile can never attach another's résumé.
select original_filename, content_type, file_bytes, file_size_bytes
from linear_job.resumes
where id = sqlc.arg(id)::uuid
  and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and deleted_at is null;

-- name: GetResumeFileForVariant :one
-- Returns the underlying uploaded résumé file for a tailored variant (the
-- variant itself is just a customized mapping, not a file). Owner-scoped.
select r.id::text as resume_id
from linear_job.resume_variants v
join linear_job.resumes r on r.id = v.resume_id
where v.id = sqlc.arg(id)::uuid
  and v.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and r.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and r.deleted_at is null;

-- name: GetResumeVariantForExport :one
-- Everything needed to render a tailored variant to a file. GetResumeFileForVariant
-- deliberately returns the PARENT's bytes (the original upload); this returns the
-- variant's delta patch and template/presentation overrides alongside the parent
-- mapping so exports stay synced with template inheritance and base fixes.
select
  v.id::text as id,
  v.resume_id::text as resume_id,
  v.label,
  v.focus,
  v.target_role,
  v.mode,
  v.mapping,
  v.patch,
  v.template_id,
  v.presentation,
  v.is_materialized_legacy,
  v.created_at,
  r.title as resume_title,
  r.original_filename,
  r.content_type,
  r.raw_text,
  r.mapping as base_mapping
from linear_job.resume_variants v
join linear_job.resumes r on r.id = v.resume_id
where v.id = sqlc.arg(id)::uuid
  and v.owner_profile_id = sqlc.arg(owner_profile_id)::uuid
  and r.deleted_at is null;

-- name: CreateResumeSnapshot :one
insert into linear_job.resume_snapshots (
  resume_id,
  owner_profile_id,
  title,
  label,
  kind,
  note,
  mapping
)
values (
  sqlc.arg(resume_id)::uuid,
  sqlc.arg(owner_profile_id)::uuid,
  sqlc.arg(title),
  sqlc.arg(label),
  sqlc.arg(kind),
  sqlc.arg(note),
  sqlc.arg(mapping)
)
returning
  id::text,
  resume_id::text,
  owner_profile_id::text,
  title,
  label,
  kind,
  note,
  mapping,
  created_at;

-- name: ListResumeSnapshots :many
select
  id::text,
  resume_id::text,
  owner_profile_id::text,
  title,
  label,
  kind,
  note,
  mapping,
  created_at
from linear_job.resume_snapshots
where resume_id = sqlc.arg(resume_id)::uuid and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
order by created_at desc
-- Room for every kept snapshot: maxAutoSnapshotsPerResume autos plus
-- maxManualSnapshotsPerResume pinned ones, so a pinned checkpoint never
-- drops out of the list it is restored from.
limit 100;

-- name: GetLatestResumeSnapshot :one
-- The newest snapshot alone: an automatic snapshot is skipped when it would
-- repeat it, and that check runs on every autosave.
select
  id::text,
  resume_id::text,
  owner_profile_id::text,
  title,
  label,
  kind,
  note,
  mapping,
  created_at
from linear_job.resume_snapshots
where resume_id = sqlc.arg(resume_id)::uuid and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
order by created_at desc
limit 1;

-- name: UpdateResumeSnapshotMeta :one
update linear_job.resume_snapshots
set
  label = sqlc.arg(label),
  kind = coalesce(sqlc.narg(kind), kind),
  note = coalesce(sqlc.narg(note), note)
where id = sqlc.arg(id)::uuid
  and resume_id = sqlc.arg(resume_id)::uuid
  and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
returning
  id::text,
  resume_id::text,
  owner_profile_id::text,
  title,
  label,
  kind,
  note,
  mapping,
  created_at;

-- name: DeleteResumeSnapshot :execrows
delete from linear_job.resume_snapshots
where id = sqlc.arg(id)::uuid
  and resume_id = sqlc.arg(resume_id)::uuid
  and owner_profile_id = sqlc.arg(owner_profile_id)::uuid;

-- name: PruneAutoResumeSnapshots :exec
delete from linear_job.resume_snapshots
where id in (
  select id from linear_job.resume_snapshots
  where resume_id = sqlc.arg(resume_id)::uuid
    and owner_profile_id = sqlc.arg(owner_profile_id)::uuid
    and kind <> 'manual'
  order by created_at desc
  offset sqlc.arg(keep_count)::int
);
