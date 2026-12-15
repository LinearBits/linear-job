package jobs

import (
	"fmt"
	"strings"
)

// salaryCurrentBaseCTE is the shared market cohort for overview/titles/distribution.
// Keep work-mode/seniority derivation out of this path — those helpers scan
// description text and must not run for every active posting on every request.
// salary_currency is stored already normalized (uppercase ISO), so compare it
// directly and keep the compensation btree index usable.
//
// The title key (two regexes per row) is computed for disclosed rows only:
// the overview and distribution never group by title, and roughly four in
// five postings disclose no pay. The titles query keys `base` itself.
const salaryCurrentBaseCTE = `
with base as (
  select
    j.id,
    j.company_id,
    j.title,
    j.role,
    j.first_seen_at,
    j.salary_min,
    j.salary_max,
    j.salary_currency
  from linear_job.jobtrace_jobs j
  where j.status = 'active'
    and not j.hidden
    and j.is_canonical
    and j.owner_profile_id is null
    and ($ROLE::text = '' or j.role_category = $ROLE::text)
    and ($2::text = '' or j.country = $2::text)
    and coalesce(j.posted_at, j.first_seen_at) >=
      $1::timestamptz - make_interval(days => $4::int)
),
disclosed as (
  select b.*, linear_job.job_salary_title_key(b.title, b.role) as title_key
  from base b
  where b.salary_currency = $3::text
    and (coalesce(b.salary_min, 0) > 0 or coalesce(b.salary_max, 0) > 0)
),
complete_raw as (
  select
    *,
    ((salary_min::double precision + salary_max::double precision) / 2.0) as midpoint,
    ln((salary_min::double precision + salary_max::double precision) / 2.0) as log_midpoint
  from disclosed
  where salary_min > 0 and salary_max > 0 and salary_min <= salary_max
),
complete_centers as (
  select
    title_key,
    count(*)::bigint as cohort_size,
    percentile_cont(0.50) within group (order by log_midpoint) as center_log
  from complete_raw
  group by title_key
  having count(*) >= 20
),
complete_spreads as (
  select
    r.title_key,
    c.cohort_size,
    c.center_log,
    percentile_cont(0.50) within group (
      order by abs(r.log_midpoint - c.center_log)
    ) as mad_log
  from complete_raw r
  join complete_centers c on c.title_key = r.title_key
  group by r.title_key, c.cohort_size, c.center_log
),
complete_scored as (
  select
    r.*,
    coalesce(
      s.mad_log > 0
      and (
        0.6744897501960817 * abs(r.log_midpoint - s.center_log) / s.mad_log
      ) > 3.5,
      false
    ) as is_outlier
  from complete_raw r
  left join complete_spreads s on s.title_key = r.title_key
),
complete as (
  select *
  from complete_scored
  where not is_outlier
)`

const salaryOverviewQuery = salaryCurrentBaseCTE + `
select
  (select count(*)::bigint from base),
  (select count(*)::bigint from disclosed),
  (select count(*)::bigint from complete_scored where is_outlier),
  count(*)::bigint,
  count(distinct company_id)::bigint,
  case when count(*) >= 5 and count(distinct company_id) >= 2
    then round(percentile_cont(0.10) within group (order by midpoint))::bigint end,
  case when count(*) >= 5 and count(distinct company_id) >= 2
    then round(percentile_cont(0.25) within group (order by midpoint))::bigint end,
  case when count(*) >= 5 and count(distinct company_id) >= 2
    then round(percentile_cont(0.50) within group (order by midpoint))::bigint end,
  case when count(*) >= 5 and count(distinct company_id) >= 2
    then round(percentile_cont(0.75) within group (order by midpoint))::bigint end,
  case when count(*) >= 5 and count(distinct company_id) >= 2
    then round(percentile_cont(0.90) within group (order by midpoint))::bigint end
from complete`

const salaryBaselineQuery = `
with baseline_raw as (
  select
    h.title_key,
    h.company_id,
    ((h.annual_min::double precision + h.annual_max::double precision) / 2.0) as midpoint,
    ln((h.annual_min::double precision + h.annual_max::double precision) / 2.0) as log_midpoint
  from linear_job.jobtrace_salary_history h
  join linear_job.jobtrace_jobs hj on hj.id = h.job_id
  where hj.owner_profile_id is null
    and hj.is_canonical
    and h.valid_from <= $1::timestamptz - interval '90 days'
    and (h.valid_to is null or h.valid_to > $1::timestamptz - interval '90 days')
    and ($2::text = '' or h.country = $2::text)
    and ($ROLE::text = '' or hj.role_category = $ROLE::text)
    and h.annual_currency = $3::text
    and h.annual_min > 0
    and h.annual_max > 0
    and h.annual_min <= h.annual_max
    and coalesce(h.posted_at, h.first_seen_at) >=
      $1::timestamptz - interval '90 days' - make_interval(days => $4::int)
    and coalesce(h.posted_at, h.first_seen_at) <= $1::timestamptz - interval '90 days'
),
baseline_centers as (
  select
    title_key,
    count(*)::bigint as cohort_size,
    percentile_cont(0.50) within group (order by log_midpoint) as center_log
  from baseline_raw
  group by title_key
  having count(*) >= 20
),
baseline_spreads as (
  select
    r.title_key,
    c.cohort_size,
    c.center_log,
    percentile_cont(0.50) within group (
      order by abs(r.log_midpoint - c.center_log)
    ) as mad_log
  from baseline_raw r
  join baseline_centers c on c.title_key = r.title_key
  group by r.title_key, c.cohort_size, c.center_log
),
baseline as (
  select r.*
  from baseline_raw r
  left join baseline_spreads s on s.title_key = r.title_key
  where not coalesce(
    s.mad_log > 0
    and (
      0.6744897501960817 * abs(r.log_midpoint - s.center_log) / s.mad_log
    ) > 3.5,
    false
  )
)
select
  count(*)::bigint,
  count(distinct company_id)::bigint,
  case when count(*) >= 5 and count(distinct company_id) >= 2
    then round(percentile_cont(0.50) within group (order by midpoint))::bigint end
from baseline`

// salaryTitleGroupStats are the per-title percentiles over the complete,
// non-outlier ranges of the groups in $TITLE_GROUPS.
const salaryTitleGroupStats = `
    c.title_key,
    mode() within group (order by c.title) as label,
    count(*)::bigint as sample_size,
    count(distinct c.company_id)::bigint as company_count,
    case when count(*) >= 5 and count(distinct c.company_id) >= 2
      then round(percentile_cont(0.10) within group (order by c.midpoint))::bigint end as p10,
    case when count(*) >= 5 and count(distinct c.company_id) >= 2
      then round(percentile_cont(0.25) within group (order by c.midpoint))::bigint end as p25,
    case when count(*) >= 5 and count(distinct c.company_id) >= 2
      then round(percentile_cont(0.50) within group (order by c.midpoint))::bigint end as median,
    case when count(*) >= 5 and count(distinct c.company_id) >= 2
      then round(percentile_cont(0.75) within group (order by c.midpoint))::bigint end as p75,
    case when count(*) >= 5 and count(distinct c.company_id) >= 2
      then round(percentile_cont(0.90) within group (order by c.midpoint))::bigint end as p90`

// salaryTitleBaselineCTE is each title group's median 90 days earlier, from
// public canonical postings only ($TITLE_JOIN narrows it to matched groups).
const salaryTitleBaselineCTE = `
baseline_raw as (
  select
    h.title_key,
    h.company_id,
    ((h.annual_min::double precision + h.annual_max::double precision) / 2.0) as midpoint,
    ln((h.annual_min::double precision + h.annual_max::double precision) / 2.0) as log_midpoint
  from linear_job.jobtrace_salary_history h
  join linear_job.jobtrace_jobs hj on hj.id = h.job_id$TITLE_JOIN
  where hj.owner_profile_id is null
    and hj.is_canonical
    and h.valid_from <= $1::timestamptz - interval '90 days'
    and (h.valid_to is null or h.valid_to > $1::timestamptz - interval '90 days')
    and ($2::text = '' or h.country = $2::text)
    and ($ROLE::text = '' or hj.role_category = $ROLE::text)
    and h.annual_currency = $3::text
    and h.annual_min > 0
    and h.annual_max > 0
    and h.annual_min <= h.annual_max
    and coalesce(h.posted_at, h.first_seen_at) >=
      $1::timestamptz - interval '90 days' - make_interval(days => $4::int)
    and coalesce(h.posted_at, h.first_seen_at) <= $1::timestamptz - interval '90 days'
),
baseline_centers as (
  select
    title_key,
    count(*)::bigint as cohort_size,
    percentile_cont(0.50) within group (order by log_midpoint) as center_log
  from baseline_raw
  group by title_key
  having count(*) >= 20
),
baseline_spreads as (
  select
    r.title_key,
    c.cohort_size,
    c.center_log,
    percentile_cont(0.50) within group (
      order by abs(r.log_midpoint - c.center_log)
    ) as mad_log
  from baseline_raw r
  join baseline_centers c on c.title_key = r.title_key
  group by r.title_key, c.cohort_size, c.center_log
),
baseline as (
  select r.*
  from baseline_raw r
  left join baseline_spreads s on s.title_key = r.title_key
  where not coalesce(
    s.mad_log > 0
    and (
      0.6744897501960817 * abs(r.log_midpoint - s.center_log) / s.mad_log
    ) > 3.5,
    false
  )
),
baseline_grouped as (
  select
    title_key,
    count(*)::bigint as sample_size,
    count(distinct company_id)::bigint as company_count,
    percentile_cont(0.50) within group (order by midpoint) as median
  from baseline
  group by title_key
)`

// salaryTitleRowSelect is one title row, in the column order
// scanSalaryTitleRows reads.
const salaryTitleRowSelect = `
select
  cg.title_key,
  cg.label,
  cg.sample_size,
  cg.company_count,
  coalesce(eg.excluded_count, 0)::bigint,
  cg.p10,
  cg.p25,
  cg.median,
  cg.p75,
  cg.p90,
  case
    when bg.sample_size >= 5 and bg.company_count >= 2 and bg.median > 0
      then round(((cg.median::double precision - bg.median) / bg.median * 100.0)::numeric, 1)::double precision
  end as change_percent_90d,
  og.open_jobs,
  og.new_jobs_30d
from current_grouped cg
join open_grouped og on og.title_key = cg.title_key
left join excluded_grouped eg on eg.title_key = cg.title_key
left join baseline_grouped bg on bg.title_key = cg.title_key`

// salaryTitlesQuery searches title groups live: $5 matches a group's key or
// any posted title in it. Snapshots use salaryTitleIndexQuery instead.
var salaryTitlesQuery = salaryCurrentBaseCTE + `,
keyed_base as (
  select b.*, linear_job.job_salary_title_key(b.title, b.role) as title_key
  from base b
),
matched_title_keys as (
  select distinct title_key
  from keyed_base
  where $5::text = ''
    or position(lower($5::text) in lower(title_key)) > 0
    or position(lower($5::text) in lower(title)) > 0
),
current_grouped as (
  select` + salaryTitleGroupStats + `
  from complete c
  join matched_title_keys m on m.title_key = c.title_key
  group by c.title_key
),
excluded_grouped as (
  select
    c.title_key,
    count(*)::bigint as excluded_count
  from complete_scored c
  join matched_title_keys m on m.title_key = c.title_key
  where c.is_outlier
  group by c.title_key
),
open_grouped as (
  select
    b.title_key,
    count(*)::bigint as open_jobs,
    count(*) filter (
      where b.first_seen_at >= $1::timestamptz - interval '30 days'
    )::bigint as new_jobs_30d
  from keyed_base b
  join matched_title_keys m on m.title_key = b.title_key
  group by b.title_key
),` + strings.ReplaceAll(salaryTitleBaselineCTE, "$TITLE_JOIN", `
  join matched_title_keys m on m.title_key = h.title_key`) + salaryTitleRowSelect + `
where (
  ($5::text = '' and cg.sample_size >= 5 and cg.company_count >= 2)
  or ($5::text <> '' and cg.sample_size >= 1)
)
order by cg.sample_size desc, cg.label asc
limit 50`

// salaryTitleIndexQuery is every title group with a complete range in the
// cohort, in list order (most ranges, then label). A snapshot keeps it so a
// title search is a lookup instead of another full aggregation. It avoids the
// live query's matched-key joins, which the planner turns into nested loops
// over tens of thousands of groups.
var salaryTitleIndexQuery = salaryCurrentBaseCTE + `,
keyed_base as (
  select b.first_seen_at, linear_job.job_salary_title_key(b.title, b.role) as title_key
  from base b
),
current_grouped as (
  select` + salaryTitleGroupStats + `
  from complete c
  group by c.title_key
),
excluded_grouped as (
  select title_key, count(*)::bigint as excluded_count
  from complete_scored
  where is_outlier
  group by title_key
),
open_grouped as (
  select
    title_key,
    count(*)::bigint as open_jobs,
    count(*) filter (
      where first_seen_at >= $1::timestamptz - interval '30 days'
    )::bigint as new_jobs_30d
  from keyed_base
  group by title_key
),` + strings.ReplaceAll(salaryTitleBaselineCTE, "$TITLE_JOIN", "") + salaryTitleRowSelect + `
order by cg.sample_size desc, cg.label asc`

const salaryDistributionQuery = salaryCurrentBaseCTE + `,
bounds as (
  select
    min(midpoint) as min_midpoint,
    max(midpoint) as max_midpoint,
    percentile_cont(0.10) within group (order by midpoint) as p10_midpoint,
    percentile_cont(0.90) within group (order by midpoint) as p90_midpoint,
    count(*)::bigint as total
  from complete
),
bucketed as (
  select
    case
      when b.p10_midpoint = b.p90_midpoint then 1
      when c.midpoint <= b.p10_midpoint then 1
      when c.midpoint >= b.p90_midpoint then 8
      else width_bucket(c.midpoint, b.p10_midpoint, b.p90_midpoint + 0.000001, 8)
    end as bucket,
    c.midpoint,
    b.min_midpoint,
    b.max_midpoint,
    b.p10_midpoint,
    b.p90_midpoint,
    b.total
  from complete c
  cross join bounds b
)
select
  bucket,
  case
    when p10_midpoint = p90_midpoint or bucket = 1 then round(min_midpoint)::bigint
    else round(p10_midpoint + ((bucket - 1) * (p90_midpoint - p10_midpoint) / 8.0))::bigint
  end as lower_bound,
  case
    when p10_midpoint = p90_midpoint then round(max_midpoint)::bigint
    when bucket = 8 then round(max_midpoint)::bigint
    else round(p10_midpoint + (bucket * (p90_midpoint - p10_midpoint) / 8.0))::bigint
  end as upper_bound,
  count(*)::bigint,
  round((count(*)::numeric * 100.0 / nullif(max(total), 0)), 1)::double precision
from bucketed
group by bucket, min_midpoint, max_midpoint, p10_midpoint, p90_midpoint
order by bucket`

const salaryHistoryQuery = `
with buckets as (
  select
    $1::timestamptz - make_interval(days => (g.i * $5::int)) as observed_at
  from generate_series(0, ($4::int / $5::int)) as g(i)
),
samples_raw as (
  select
    b.observed_at,
    h.title_key,
    h.company_id,
    ((h.annual_min::double precision + h.annual_max::double precision) / 2.0) as midpoint,
    ln((h.annual_min::double precision + h.annual_max::double precision) / 2.0) as log_midpoint
  from buckets b
  join linear_job.jobtrace_salary_history h
    on h.valid_from <= b.observed_at
   and (h.valid_to is null or h.valid_to > b.observed_at)
  join linear_job.jobtrace_jobs hj on hj.id = h.job_id
  where hj.owner_profile_id is null
    and hj.is_canonical
    and ($2::text = '' or h.country = $2::text)
    and ($ROLE::text = '' or hj.role_category = $ROLE::text)
    and h.annual_currency = $3::text
    and h.annual_min > 0
    and h.annual_max > 0
    and h.annual_min <= h.annual_max
    and coalesce(h.posted_at, h.first_seen_at) >=
      b.observed_at - make_interval(days => $4::int)
    and coalesce(h.posted_at, h.first_seen_at) <= b.observed_at
),
sample_centers as (
  select
    observed_at,
    title_key,
    count(*)::bigint as cohort_size,
    percentile_cont(0.50) within group (order by log_midpoint) as center_log
  from samples_raw
  group by observed_at, title_key
  having count(*) >= 20
),
sample_spreads as (
  select
    r.observed_at,
    r.title_key,
    c.cohort_size,
    c.center_log,
    percentile_cont(0.50) within group (
      order by abs(r.log_midpoint - c.center_log)
    ) as mad_log
  from samples_raw r
  join sample_centers c
    on c.observed_at = r.observed_at
   and c.title_key = r.title_key
  group by r.observed_at, r.title_key, c.cohort_size, c.center_log
),
samples as (
  select r.*
  from samples_raw r
  left join sample_spreads s
    on s.observed_at = r.observed_at
   and s.title_key = r.title_key
  where not coalesce(
    s.mad_log > 0
    and (
      0.6744897501960817 * abs(r.log_midpoint - s.center_log) / s.mad_log
    ) > 3.5,
    false
  )
)
select
  to_char(observed_at at time zone 'UTC', 'YYYY-MM-DD'),
  count(*)::bigint,
  count(distinct company_id)::bigint,
  round(percentile_cont(0.25) within group (order by midpoint))::bigint,
  round(percentile_cont(0.50) within group (order by midpoint))::bigint,
  round(percentile_cont(0.75) within group (order by midpoint))::bigint
from samples
group by observed_at
having count(*) >= 5 and count(distinct company_id) >= 2
order by observed_at`

// salaryCurrenciesQuery counts disclosed ranges per currency in the same
// market, role and window as the rest of the page (currency unfiltered).
const salaryCurrenciesQuery = `
select j.salary_currency, count(*)::bigint
from linear_job.jobtrace_jobs j
where j.status = 'active'
  and not j.hidden
  and j.is_canonical
  and j.owner_profile_id is null
  and ($ROLE::text = '' or j.role_category = $ROLE::text)
  and ($2::text = '' or j.country = $2::text)
  and coalesce(j.posted_at, j.first_seen_at) >= $1::timestamptz - make_interval(days => $3::int)
  and j.salary_currency <> ''
  and (coalesce(j.salary_min, 0) > 0 or coalesce(j.salary_max, 0) > 0)
group by j.salary_currency
order by count(*) desc, j.salary_currency`

// salaryDimensionQueryTemplate derives work mode / seniority only for disclosed,
// non-outlier salary rows so description regex stays off the hot overview path.
const salaryDimensionQueryTemplate = `
with disclosed as (
  select
    j.company_id,
    j.title,
    linear_job.job_salary_title_key(j.title, j.role) as title_key,
    j.external_id,
    j.work_mode,
    j.remote,
    j.location,
    j.description,
    j.seniority,
    j.salary_min,
    j.salary_max
  from linear_job.jobtrace_jobs j
  where j.status = 'active'
    and not j.hidden
    and j.is_canonical
    and j.owner_profile_id is null
    and ($ROLE::text = '' or j.role_category = $ROLE::text)
    and ($2::text = '' or j.country = $2::text)
    and coalesce(j.posted_at, j.first_seen_at) >=
      $1::timestamptz - make_interval(days => $4::int)
    and j.salary_currency = $3::text
    and (coalesce(j.salary_min, 0) > 0 or coalesce(j.salary_max, 0) > 0)
),
complete_raw as (
  select
    *,
    ((salary_min::double precision + salary_max::double precision) / 2.0) as midpoint,
    ln((salary_min::double precision + salary_max::double precision) / 2.0) as log_midpoint
  from disclosed
  where salary_min > 0 and salary_max > 0 and salary_min <= salary_max
),
complete_centers as (
  select
    title_key,
    count(*)::bigint as cohort_size,
    percentile_cont(0.50) within group (order by log_midpoint) as center_log
  from complete_raw
  group by title_key
  having count(*) >= 20
),
complete_spreads as (
  select
    r.title_key,
    c.cohort_size,
    c.center_log,
    percentile_cont(0.50) within group (
      order by abs(r.log_midpoint - c.center_log)
    ) as mad_log
  from complete_raw r
  join complete_centers c on c.title_key = r.title_key
  group by r.title_key, c.cohort_size, c.center_log
),
complete_scored as (
  select
    r.*,
    coalesce(
      s.mad_log > 0
      and (
        0.6744897501960817 * abs(r.log_midpoint - s.center_log) / s.mad_log
      ) > 3.5,
      false
    ) as is_outlier
  from complete_raw r
  left join complete_spreads s on s.title_key = r.title_key
),
complete as (
  select *
  from complete_scored
  where not is_outlier
),
dimension_source as (
  select
    company_id,
    midpoint,
    linear_job.job_salary_work_mode(
      external_id,
      work_mode,
      remote,
      title,
      location,
      description
    ) as work_mode,
    linear_job.job_salary_seniority(title, seniority) as seniority
  from complete
),
dimensioned as (
  select
    %s as dimension_key,
    %s as dimension_label,
    company_id,
    midpoint
  from dimension_source
)
select
  dimension_key,
  dimension_label,
  count(*)::bigint,
  count(distinct company_id)::bigint,
  round(percentile_cont(0.25) within group (order by midpoint))::bigint,
  round(percentile_cont(0.50) within group (order by midpoint))::bigint,
  round(percentile_cont(0.75) within group (order by midpoint))::bigint
from dimensioned
group by dimension_key, dimension_label
having count(*) >= 5 and count(distinct company_id) >= 2
order by count(*) desc, dimension_label asc`

// withSalaryRoleParam numbers the role-category filter: every salary query
// takes it as its last parameter, n.
func withSalaryRoleParam(query string, n int) string {
	return strings.ReplaceAll(query, "$ROLE", fmt.Sprintf("$%d", n))
}
