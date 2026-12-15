-- Disclosed pay range on a job. Comp is only ever written from a real posting or
-- extension capture (comp_source), never a model estimate; an absent range keeps
-- comp_source empty and renders as absent.

-- name: SetJobtraceJobComp :exec
update linear_job.jobtrace_jobs as j
set comp_min      = sqlc.narg(comp_min)::int,
    comp_max      = sqlc.narg(comp_max)::int,
    comp_currency = sqlc.arg(comp_currency),
    comp_unit     = sqlc.arg(comp_unit),
    comp_source   = sqlc.arg(comp_source),
    salary_min    = (
      case sqlc.arg(comp_unit)
        when 'hour' then sqlc.narg(comp_min)::bigint * 2080
        when 'day' then sqlc.narg(comp_min)::bigint * 260
        when 'week' then sqlc.narg(comp_min)::bigint * 52
        when 'fortnight' then sqlc.narg(comp_min)::bigint * 26
        when 'month' then sqlc.narg(comp_min)::bigint * 12
        when 'year' then sqlc.narg(comp_min)::bigint
      end
    )::int,
    salary_max    = (
      case sqlc.arg(comp_unit)
        when 'hour' then sqlc.narg(comp_max)::bigint * 2080
        when 'day' then sqlc.narg(comp_max)::bigint * 260
        when 'week' then sqlc.narg(comp_max)::bigint * 52
        when 'fortnight' then sqlc.narg(comp_max)::bigint * 26
        when 'month' then sqlc.narg(comp_max)::bigint * 12
        when 'year' then sqlc.narg(comp_max)::bigint
      end
    )::int,
    salary_currency = sqlc.arg(comp_currency)
where j.id = sqlc.arg(id)::uuid
  and sqlc.arg(comp_source) in ('posting', 'extension')
  and sqlc.arg(comp_unit) in ('hour', 'day', 'week', 'fortnight', 'month', 'year')
  and (sqlc.narg(comp_min)::int > 0 or sqlc.narg(comp_max)::int > 0)
  and (sqlc.narg(comp_min)::int is null or sqlc.narg(comp_min)::int > 0)
  and (sqlc.narg(comp_max)::int is null or sqlc.narg(comp_max)::int > 0)
  and (
    sqlc.narg(comp_min)::int is null
    or sqlc.narg(comp_max)::int is null
    or sqlc.narg(comp_max)::int >= sqlc.narg(comp_min)::int
  )
  and coalesce((
        case sqlc.arg(comp_unit)
          when 'hour' then sqlc.narg(comp_min)::bigint * 2080
          when 'day' then sqlc.narg(comp_min)::bigint * 260
          when 'week' then sqlc.narg(comp_min)::bigint * 52
          when 'fortnight' then sqlc.narg(comp_min)::bigint * 26
          when 'month' then sqlc.narg(comp_min)::bigint * 12
          when 'year' then sqlc.narg(comp_min)::bigint
        end
      ), 0) <= 2147483647
  and coalesce((
        case sqlc.arg(comp_unit)
          when 'hour' then sqlc.narg(comp_max)::bigint * 2080
          when 'day' then sqlc.narg(comp_max)::bigint * 260
          when 'week' then sqlc.narg(comp_max)::bigint * 52
          when 'fortnight' then sqlc.narg(comp_max)::bigint * 26
          when 'month' then sqlc.narg(comp_max)::bigint * 12
          when 'year' then sqlc.narg(comp_max)::bigint
        end
      ), 0) <= 2147483647
  and (
    j.comp_source = sqlc.arg(comp_source)
    or (
      j.comp_source = ''
      and j.salary_min is null
      and j.salary_max is null
      and j.salary_currency = ''
    )
    or (
      sqlc.arg(comp_source) = 'extension'
      and j.comp_source = 'posting'
    )
  );

-- name: ClearJobtraceJobPostingComp :exec
update linear_job.jobtrace_jobs
set comp_min = null,
    comp_max = null,
    comp_currency = '',
    comp_unit = '',
    comp_source = '',
    salary_min = null,
    salary_max = null,
    salary_currency = ''
where id = sqlc.arg(id)::uuid
  and comp_source = 'posting';
