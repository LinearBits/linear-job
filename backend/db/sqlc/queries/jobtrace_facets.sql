-- Facet value counts for the jobs hub filter sidebar.
-- Params match CountJobtraceJobs. Callers clear the dimension being counted
-- (disjunctive faceting) so selected options remain switchable.
-- Filters must stay identical to CountJobtraceJobs / ListJobtraceJobs.

-- name: FacetCountJobtraceSources :many
select
  trim(src_item) as value,
  count(distinct j.id)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
cross join lateral unnest(
  array[c.ats_provider] || array(
    select js.source
    from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id
  )
) src_item
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and trim(src_item) <> ''
group by trim(src_item)
order by value;

-- name: FacetCountJobtraceDepartments :many
select
  (mode() within group (order by trim(j.department)))::text as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and trim(j.department) <> ''
group by lower(trim(j.department))
order by value;

-- name: FacetCountJobtraceWorkModes :many
select
  case when j.work_mode <> '' then j.work_mode when j.remote then 'remote' else '' end as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and (j.work_mode <> '' or j.remote)
group by case when j.work_mode <> '' then j.work_mode when j.remote then 'remote' else '' end
order by value;

-- name: FacetCountJobtraceEmploymentTypes :many
select
  j.employment_type as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and j.employment_type <> ''
group by j.employment_type
order by value;

-- name: FacetCountJobtraceSeniorities :many
select
  j.seniority as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and j.seniority <> ''
group by j.seniority
order by value;

-- name: FacetCountJobtraceSalaryCurrencies :many
select
  j.salary_currency as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and j.salary_currency <> ''
group by j.salary_currency
order by value;

-- name: FacetCountJobtraceBenefits :many
select
  trim(benefit) as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
cross join lateral unnest(j.benefits) benefit
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and trim(benefit) <> ''
group by trim(benefit)
order by value;

-- name: FacetCountJobtraceIndustries :many
select
  j.industry as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and j.industry <> ''
group by j.industry
order by value;

-- name: FacetCountJobtraceCompanySizes :many
select
  j.company_size as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and j.company_size <> ''
group by j.company_size
order by value;

-- name: FacetCountJobtraceApplicationChannels :many
select
  j.application_channel as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and j.application_channel <> ''
group by j.application_channel
order by value;

-- name: FacetCountJobtraceRoleCategories :many
-- Role chips: callers clear $31 so every category stays switchable; the
-- unclassified and non-tech buckets are never counted.
select
  j.role_category as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  -- Words, a company/title substring or the skill token $37, matched through
  -- indexes by jobtrace_search_job_ids (migration 443) instead of row by row.
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    -- Every board of a hidden employer (migration 444), worked out once per query.
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        -- A remote role with no resolved country rides along only when its
        -- location says nothing but remote/worldwide.
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and j.role_category not in ('', 'other')
group by j.role_category
order by value;

-- name: FacetCountJobtraceContractTypes :many
select
  j.contract_type as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores s
  on s.job_id = j.id and s.resume_id = nullif($10::text, '')::uuid
where
  not j.hidden and
  j.is_canonical and
  (j.owner_profile_id is null or ($33::text <> '' and j.owner_profile_id = nullif($33::text, '')::uuid)) and
  ($1::text = '' or j.status = $1::text) and
  ($2::text = '' or c.slug = $2::text or lower(c.name) = lower($2::text) or c.canonical_company_id = (select sc.canonical_company_id from linear_job.jobtrace_companies sc where sc.slug = $2::text limit 1)) and
  ($3::text = '' or (j.work_mode = 'remote' or (j.work_mode = '' and j.remote)) = ($3::text = 'true')) and
  ($4::text = '' or j.id in (
    select s.id from linear_job.jobtrace_search_job_ids($4::text, $37::text) as s(id))) and
  ($5::text = '' or c.ats_provider = $5::text or exists (
    select 1 from linear_job.jobtrace_job_sources js
    where js.canonical_job_id = j.id and js.source = $5::text
  )) and
  ($16::text = '' or j.country = $16::text) and
  ($7::text = '' or lower(trim(j.department)) = lower(trim($7::text))) and
  ($17::text = '' or j.work_mode = $17::text or ($17::text = 'remote' and j.work_mode = '' and j.remote)) and
  ($18::text = '' or j.employment_type = any(string_to_array($18::text, ','))) and
  (coalesce(array_length(sqlc.arg('contract_types')::text[], 1), 0) = 0 or j.contract_type = any(sqlc.arg('contract_types')::text[])) and
  (sqlc.arg('pay_unit')::text = '' or j.comp_unit = sqlc.arg('pay_unit')::text) and
  ($19::text = '' or lower(trim(j.seniority)) = lower(trim($19::text))) and
  ($20::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_max, j.salary_min) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_max, j.salary_min) end), -1) >= $20::int) and
  ($21::int = 0 or coalesce((case when $22::text = '' then coalesce(j.salary_min, j.salary_max) * (case upper(j.salary_currency) when '' then 1.0 when 'USD' then 1.0 when 'EUR' then 1.08 when 'GBP' then 1.27 when 'CAD' then 0.73 when 'AUD' then 0.66 when 'NZD' then 0.6 when 'CHF' then 1.13 when 'SEK' then 0.095 when 'NOK' then 0.093 when 'DKK' then 0.145 when 'PLN' then 0.25 when 'CZK' then 0.043 when 'HUF' then 0.0027 when 'RON' then 0.22 when 'INR' then 0.012 when 'JPY' then 0.0067 when 'CNY' then 0.14 when 'HKD' then 0.128 when 'SGD' then 0.74 when 'KRW' then 0.00073 when 'TWD' then 0.031 when 'BRL' then 0.18 when 'MXN' then 0.055 when 'ARS' then 0.0011 when 'COP' then 0.00025 when 'CLP' then 0.0011 when 'ILS' then 0.27 when 'AED' then 0.27 when 'SAR' then 0.27 when 'ZAR' then 0.055 when 'NGN' then 0.00065 when 'PHP' then 0.018 when 'IDR' then 0.000063 when 'MYR' then 0.21 when 'THB' then 0.028 when 'VND' then 0.00004 when 'TRY' then 0.03 when 'UAH' then 0.024 end) else coalesce(j.salary_min, j.salary_max) end), 2147483647) <= $21::int) and
  ($22::text = '' or j.salary_currency = $22::text) and
  ($23::text = '' or j.sponsorship = ($23::text = 'true')) and
  (coalesce(array_length($24::text[], 1), 0) = 0 or exists (
    select 1 from unnest(j.benefits) benefit
    where lower(benefit) = any($24::text[])
  )) and
  ($25::text = '' or lower(trim(j.industry)) = lower(trim($25::text))) and
  ($26::text = '' or lower(trim(j.company_size)) = lower(trim($26::text))) and
  ($27::text = '' or j.application_channel = $27::text) and
  ($28::int = 0 or (
    case
      when $28::int < 0 then j.posted_at >= now() - ((-$28::int) * interval '1 hour')
      else j.posted_at >= now() - ($28::int * interval '1 day')
    end
  )) and
  (coalesce(array_length($29::text[], 1), 0) = 0 or not (
    lower(c.slug) = any($29::text[]) or lower(c.name) = any($29::text[]) or
    j.company_id = any((select linear_job.jobtrace_employer_board_ids_named($29::text[]))::uuid[])
  )) and
  (coalesce(array_length($30::text[], 1), 0) = 0 or not j.skills && $30::text[]) and
  (coalesce(array_length($31::text[], 1), 0) = 0 or j.role_category = any($31::text[])) and
  ($32::text = '' or not (
    j.id = any(array(
      select coalesce(mj.canonical_job_id, m.target_id)
      from linear_job.jobtrace_mutes m
      left join linear_job.jobtrace_jobs mj on mj.id = m.target_id
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'job' and m.target_id is not null)) or
    ($2::text = '' and (
      j.company_id = any(array(
        select m.target_id from linear_job.jobtrace_mutes m
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company' and m.target_id is not null)) or
      (c.canonical_company_id is not null and c.canonical_company_id = any(array(
        select mc.canonical_company_id from linear_job.jobtrace_mutes m
        join linear_job.jobtrace_companies mc on mc.id = m.target_id
        where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'company'
          and mc.canonical_company_id is not null))))) or
    lower(coalesce(j.title, '')) like any(array(
      select '%' || replace(replace(replace(lower(m.target_value), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      from linear_job.jobtrace_mutes m
      where m.profile_id = nullif($32::text, '')::uuid and m.kind = 'keyword' and m.target_value <> ''))
  )) and
  ($8::int = 0 or j.last_changed_at >= now() - ($8::int * interval '1 day')) and
  ($9::text = '' or
    ($9::text = 'fresh' and j.ghost_score < 30) or
    ($9::text = 'aging' and j.ghost_score >= 30 and j.ghost_score < 60) or
    ($9::text = 'stale' and j.ghost_score >= 60)) and
  ($11::int = 0 or coalesce(s.score, -1) >= $11::int) and
  (coalesce(array_length($12::text[], 1), 0) = 0 or j.skills && $12::text[]) and
  (
    ($15::float8 <= 0 and $6::text = '' and not ($36::bool and $35::text <> ''))
    or (
      $34::bool
      and $3::text <> 'false'
      and $17::text not in ('on_site', 'hybrid')
      and (j.work_mode = 'remote' or (j.work_mode = '' and j.remote))
      and ($35::text = '' or j.country = $35::text
        or (j.country = '' and j.location ~* '^[^[:alnum:]]*(?:(?:100%|remote|anywhere|worldwide|global|international|distributed|virtual|wfh|work from home|fully|first|only|friendly)[^[:alnum:]]*)*$'))
    )
    or (
      $15::float8 <= 0 and (
        ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
        or ($36::bool and $35::text <> '' and j.country = $35::text)
      )
    )
    or (
      $15::float8 > 0 and (
        (
          j.latitude is not null and j.longitude is not null and (
            6371.0 * acos(least(1.0::float8, greatest(-1.0::float8,
              cos(radians($13::float8)) * cos(radians(j.latitude))
              * cos(radians(j.longitude) - radians($14::float8))
              + sin(radians($13::float8)) * sin(radians(j.latitude))
            )))
          ) <= $15::float8
        )
        or (
          (j.latitude is null or j.longitude is null)
          and (
            ($6::text <> '' and concat_ws(' ‖ ', j.location, nullif(j.country, '')) ~* $6::text)
            or ($36::bool and $35::text <> '' and j.country = $35::text)
          )
        )
      )
    )
  )
  and j.contract_type <> ''
group by j.contract_type
order by value;

-- name: FacetCountJobtraceCountries :many
select
  trim(j.country) as value,
  count(*)::bigint as count
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
where
  not j.hidden and
  j.is_canonical and
  j.owner_profile_id is null and
  ($1::text = '' or j.status = $1::text) and
  trim(j.country) <> ''
group by trim(j.country)
order by count desc, value asc
limit 120;
