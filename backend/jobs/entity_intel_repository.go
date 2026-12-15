package jobs

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// intelMinRoleSamples is how many postings must carry an ML role label before
// the mode() role is trusted as the answer for a title query.
const intelMinRoleSamples = 3

var entityIntelTxOptions = pgx.TxOptions{
	IsoLevel:   pgx.RepeatableRead,
	AccessMode: pgx.ReadOnly,
}

// skillIntelHitsCTE selects one row per (requested skill, active job) from the
// public catalog. The skills && overlap check lets the GIN index prune before
// the lateral unnest re-derives which requested token(s) each job carries.
// Params: $1 tokens text[], $2 country text (” = all).
const skillIntelHitsCTE = `
with hits as (
  select
    s.skill,
    j.id,
    j.company_id,
    j.title,
    j.location,
    j.remote,
    j.skills,
    j.salary_min,
    j.salary_max,
    upper(btrim(j.salary_currency)) as salary_currency,
    j.posted_at,
    j.first_seen_at
  from linear_job.jobtrace_jobs j
  cross join lateral unnest(j.skills) as s(skill)
  where j.status = 'active'
    and not j.hidden
    and j.is_canonical
    and j.skills && $1::text[]
    and s.skill = any($1::text[])
    and ($2::text = '' or linear_job.job_country(j.location, j.remote) = $2::text)
)`

// Params: $1 tokens, $2 country, $3 generatedAt, $4 currency.
const skillIntelDemandQuery = skillIntelHitsCTE + `,
demand as (
  select
    skill,
    count(*)::bigint as active_jobs,
    count(*) filter (
      where coalesce(posted_at, first_seen_at) >= $3::timestamptz - interval '30 days'
    )::bigint as new_jobs_30d,
    count(distinct company_id)::bigint as company_count
  from hits
  group by skill
),
comp as (
  select
    skill,
    company_id,
    ((salary_min::double precision + salary_max::double precision) / 2.0) as midpoint
  from hits
  where salary_currency = $4::text
    and salary_min > 0 and salary_max > 0 and salary_min <= salary_max
),
comp_grouped as (
  select
    skill,
    count(*)::bigint as sample_size,
    count(distinct company_id)::bigint as comp_companies,
    case when count(*) >= 5 and count(distinct company_id) >= 2
      then round(percentile_cont(0.25) within group (order by midpoint))::bigint end as p25,
    case when count(*) >= 5 and count(distinct company_id) >= 2
      then round(percentile_cont(0.50) within group (order by midpoint))::bigint end as median,
    case when count(*) >= 5 and count(distinct company_id) >= 2
      then round(percentile_cont(0.75) within group (order by midpoint))::bigint end as p75
  from comp
  group by skill
)
select
  d.skill,
  d.active_jobs,
  d.new_jobs_30d,
  d.company_count,
  coalesce(cg.sample_size, 0)::bigint,
  coalesce(cg.comp_companies, 0)::bigint,
  cg.p25,
  cg.median,
  cg.p75
from demand d
left join comp_grouped cg on cg.skill = d.skill`

// Params: $1 tokens, $2 country.
const skillIntelTopCompaniesQuery = skillIntelHitsCTE + `,
grouped as (
  select skill, company_id, count(*)::bigint as job_count
  from hits
  group by skill, company_id
),
ranked as (
  select
    skill,
    company_id,
    job_count,
    row_number() over (partition by skill order by job_count desc, company_id) as rn
  from grouped
)
select r.skill, c.id::text, c.name, c.slug, c.logo_url, r.job_count
from ranked r
join linear_job.jobtrace_companies c on c.id = r.company_id
where r.rn <= 3
order by r.skill, r.rn`

// Params: $1 tokens, $2 country.
const skillIntelCoSkillsQuery = skillIntelHitsCTE + `,
pairs as (
  select h.skill as anchor, o.skill as co_skill, count(*)::bigint as pair_count
  from hits h
  cross join lateral unnest(h.skills) as o(skill)
  where o.skill <> h.skill
  group by h.skill, o.skill
),
ranked as (
  select
    anchor,
    co_skill,
    pair_count,
    row_number() over (partition by anchor order by pair_count desc, co_skill) as rn
  from pairs
)
select anchor, co_skill, pair_count
from ranked
where rn <= 8
order by anchor, rn`

// Params: $1 tokens, $2 country.
const skillIntelSampleJobsQuery = skillIntelHitsCTE + `,
ranked as (
  select
    *,
    row_number() over (
      partition by skill
      order by coalesce(posted_at, first_seen_at) desc, id
    ) as rn
  from hits
)
select
  h.skill,
  h.id::text,
  h.title,
  c.name,
  c.slug,
  c.logo_url,
  h.location,
  h.remote,
  h.salary_min,
  h.salary_max,
  h.salary_currency,
  h.posted_at
from ranked h
join linear_job.jobtrace_companies c on c.id = h.company_id
where h.rn <= 5
order by h.skill, h.rn`

// titleIntelHitsCTE selects one row per (requested title query, active job)
// where the job title contains the query text (case-insensitive; % and _ in
// the query are escaped so they match literally). Params: $1 titles text[],
// $2 country text (” = all).
const titleIntelHitsCTE = `
with queries as (
  select
    q.title as query_title,
    '%' || replace(replace(replace(q.title, '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern
  from unnest($1::text[]) as q(title)
),
hits as (
  select
    q.query_title,
    j.id,
    j.company_id,
    j.title,
    j.location,
    j.remote,
    j.skills,
    j.role,
    j.salary_min,
    j.salary_max,
    upper(btrim(j.salary_currency)) as salary_currency,
    j.posted_at,
    j.first_seen_at
  from linear_job.jobtrace_jobs j
  join queries q on j.title ilike q.pattern
  where j.status = 'active'
    and not j.hidden
    and j.is_canonical
    and ($2::text = '' or linear_job.job_country(j.location, j.remote) = $2::text)
)`

// Params: $1 titles, $2 country, $3 generatedAt, $4 currency.
const titleIntelDemandQuery = titleIntelHitsCTE + `,
demand as (
  select
    query_title,
    count(*)::bigint as active_jobs,
    count(*) filter (
      where coalesce(posted_at, first_seen_at) >= $3::timestamptz - interval '30 days'
    )::bigint as new_jobs_30d,
    count(distinct company_id)::bigint as company_count,
    count(nullif(btrim(role), ''))::bigint as role_samples,
    mode() within group (order by nullif(btrim(role), '')) as top_role
  from hits
  group by query_title
),
comp as (
  select
    query_title,
    company_id,
    ((salary_min::double precision + salary_max::double precision) / 2.0) as midpoint
  from hits
  where salary_currency = $4::text
    and salary_min > 0 and salary_max > 0 and salary_min <= salary_max
),
comp_grouped as (
  select
    query_title,
    count(*)::bigint as sample_size,
    count(distinct company_id)::bigint as comp_companies,
    case when count(*) >= 5 and count(distinct company_id) >= 2
      then round(percentile_cont(0.25) within group (order by midpoint))::bigint end as p25,
    case when count(*) >= 5 and count(distinct company_id) >= 2
      then round(percentile_cont(0.50) within group (order by midpoint))::bigint end as median,
    case when count(*) >= 5 and count(distinct company_id) >= 2
      then round(percentile_cont(0.75) within group (order by midpoint))::bigint end as p75
  from comp
  group by query_title
)
select
  d.query_title,
  d.active_jobs,
  d.new_jobs_30d,
  d.company_count,
  d.role_samples,
  d.top_role,
  coalesce(cg.sample_size, 0)::bigint,
  coalesce(cg.comp_companies, 0)::bigint,
  cg.p25,
  cg.median,
  cg.p75
from demand d
left join comp_grouped cg on cg.query_title = d.query_title`

// Params: $1 titles, $2 country.
const titleIntelTopSkillsQuery = titleIntelHitsCTE + `,
counts as (
  select h.query_title, s.skill, count(*)::bigint as job_count
  from hits h
  cross join lateral unnest(h.skills) as s(skill)
  group by h.query_title, s.skill
),
ranked as (
  select
    query_title,
    skill,
    job_count,
    row_number() over (partition by query_title order by job_count desc, skill) as rn
  from counts
)
select query_title, skill, job_count
from ranked
where rn <= 10
order by query_title, rn`

// Params: $1 titles, $2 country.
const titleIntelSampleJobsQuery = titleIntelHitsCTE + `,
ranked as (
  select
    *,
    row_number() over (
      partition by query_title
      order by coalesce(posted_at, first_seen_at) desc, id
    ) as rn
  from hits
)
select
  h.query_title,
  h.id::text,
  h.title,
  c.name,
  c.slug,
  c.logo_url,
  h.location,
  h.remote,
  h.salary_min,
  h.salary_max,
  h.salary_currency,
  h.posted_at
from ranked h
join linear_job.jobtrace_companies c on c.id = h.company_id
where h.rn <= 5
order by h.query_title, h.rn`

// SkillIntel aggregates the public active catalog for the given canonical
// skill tokens. The returned map is total: every requested token has an entry,
// zero-valued when the catalog has no trace of it. Query count is constant
// regardless of how many tokens are asked for.
func (r *Repository) SkillIntel(
	ctx context.Context,
	tokens []string,
	f EntityIntelFilter,
) (time.Time, map[string]SkillIntel, error) {
	if len(tokens) == 0 {
		return time.Now().UTC(), map[string]SkillIntel{}, nil
	}
	f = normalizeEntityIntelFilter(f)
	out := make(map[string]SkillIntel, len(tokens))
	for _, token := range tokens {
		out[token] = newSkillIntel(token)
	}

	tx, err := r.db.Pool().BeginTx(ctx, entityIntelTxOptions)
	if err != nil {
		return time.Time{}, nil, fmt.Errorf("skill intel snapshot: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var generatedAt time.Time
	if err := tx.QueryRow(ctx, "select transaction_timestamp()").Scan(&generatedAt); err != nil {
		return time.Time{}, nil, fmt.Errorf("skill intel snapshot time: %w", err)
	}
	generatedAt = generatedAt.UTC()

	if err := r.scanSkillIntelDemand(ctx, tx, tokens, f, generatedAt, out); err != nil {
		return time.Time{}, nil, err
	}
	if err := r.scanSkillIntelTopCompanies(ctx, tx, tokens, f, out); err != nil {
		return time.Time{}, nil, err
	}
	if err := r.scanSkillIntelCoSkills(ctx, tx, tokens, f, out); err != nil {
		return time.Time{}, nil, err
	}
	if err := r.scanSkillIntelSampleJobs(ctx, tx, tokens, f, out); err != nil {
		return time.Time{}, nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return time.Time{}, nil, fmt.Errorf("skill intel snapshot commit: %w", err)
	}
	return generatedAt, out, nil
}

// TitleIntel aggregates the public active catalog for the given normalized
// title queries (substring, case-insensitive). Like SkillIntel, the returned
// map is total and the query count is constant.
func (r *Repository) TitleIntel(
	ctx context.Context,
	titles []string,
	f EntityIntelFilter,
) (time.Time, map[string]TitleIntel, error) {
	if len(titles) == 0 {
		return time.Now().UTC(), map[string]TitleIntel{}, nil
	}
	f = normalizeEntityIntelFilter(f)
	out := make(map[string]TitleIntel, len(titles))
	for _, title := range titles {
		out[title] = newTitleIntel(title)
	}

	tx, err := r.db.Pool().BeginTx(ctx, entityIntelTxOptions)
	if err != nil {
		return time.Time{}, nil, fmt.Errorf("title intel snapshot: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var generatedAt time.Time
	if err := tx.QueryRow(ctx, "select transaction_timestamp()").Scan(&generatedAt); err != nil {
		return time.Time{}, nil, fmt.Errorf("title intel snapshot time: %w", err)
	}
	generatedAt = generatedAt.UTC()

	if err := r.scanTitleIntelDemand(ctx, tx, titles, f, generatedAt, out); err != nil {
		return time.Time{}, nil, err
	}
	if err := r.scanTitleIntelTopSkills(ctx, tx, titles, f, out); err != nil {
		return time.Time{}, nil, err
	}
	if err := r.scanTitleIntelSampleJobs(ctx, tx, titles, f, out); err != nil {
		return time.Time{}, nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return time.Time{}, nil, fmt.Errorf("title intel snapshot commit: %w", err)
	}
	return generatedAt, out, nil
}

func normalizeEntityIntelFilter(f EntityIntelFilter) EntityIntelFilter {
	f.Country = strings.TrimSpace(f.Country)
	f.Currency = strings.ToUpper(strings.TrimSpace(f.Currency))
	if f.Currency == "" {
		f.Currency = "USD"
	}
	return f
}

func (r *Repository) scanSkillIntelDemand(
	ctx context.Context,
	q salaryInsightsQuerier,
	tokens []string,
	f EntityIntelFilter,
	generatedAt time.Time,
	out map[string]SkillIntel,
) error {
	rows, err := q.Query(ctx, skillIntelDemandQuery, tokens, f.Country, generatedAt, f.Currency)
	if err != nil {
		return fmt.Errorf("skill intel demand: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var skill string
		var activeJobs, newJobs, companyCount, sampleSize, compCompanies int64
		var p25, median, p75 pgtype.Int8
		if err := rows.Scan(
			&skill, &activeJobs, &newJobs, &companyCount,
			&sampleSize, &compCompanies, &p25, &median, &p75,
		); err != nil {
			return fmt.Errorf("skill intel demand row: %w", err)
		}
		intel, ok := out[skill]
		if !ok {
			continue
		}
		intel.ActiveJobs = int(activeJobs)
		intel.NewJobs30d = int(newJobs)
		intel.CompanyCount = int(companyCount)
		intel.Comp = intelCompRange(f.Currency, p25, median, p75, sampleSize, compCompanies)
		out[skill] = intel
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("skill intel demand: %w", err)
	}
	return nil
}

func (r *Repository) scanSkillIntelTopCompanies(
	ctx context.Context,
	q salaryInsightsQuerier,
	tokens []string,
	f EntityIntelFilter,
	out map[string]SkillIntel,
) error {
	rows, err := q.Query(ctx, skillIntelTopCompaniesQuery, tokens, f.Country)
	if err != nil {
		return fmt.Errorf("skill intel top companies: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var skill string
		var company IntelCompany
		var jobCount int64
		if err := rows.Scan(
			&skill, &company.ID, &company.Name, &company.Slug, &company.LogoURL, &jobCount,
		); err != nil {
			return fmt.Errorf("skill intel top companies row: %w", err)
		}
		intel, ok := out[skill]
		if !ok {
			continue
		}
		company.JobCount = int(jobCount)
		intel.TopCompanies = append(intel.TopCompanies, company)
		out[skill] = intel
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("skill intel top companies: %w", err)
	}
	return nil
}

func (r *Repository) scanSkillIntelCoSkills(
	ctx context.Context,
	q salaryInsightsQuerier,
	tokens []string,
	f EntityIntelFilter,
	out map[string]SkillIntel,
) error {
	rows, err := q.Query(ctx, skillIntelCoSkillsQuery, tokens, f.Country)
	if err != nil {
		return fmt.Errorf("skill intel co-skills: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var anchor, coSkill string
		var count int64
		if err := rows.Scan(&anchor, &coSkill, &count); err != nil {
			return fmt.Errorf("skill intel co-skills row: %w", err)
		}
		intel, ok := out[anchor]
		if !ok {
			continue
		}
		intel.CoSkills = append(intel.CoSkills, IntelCoSkill{Skill: coSkill, Count: int(count)})
		out[anchor] = intel
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("skill intel co-skills: %w", err)
	}
	return nil
}

func (r *Repository) scanSkillIntelSampleJobs(
	ctx context.Context,
	q salaryInsightsQuerier,
	tokens []string,
	f EntityIntelFilter,
	out map[string]SkillIntel,
) error {
	rows, err := q.Query(ctx, skillIntelSampleJobsQuery, tokens, f.Country)
	if err != nil {
		return fmt.Errorf("skill intel sample jobs: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var skill string
		job, err := scanIntelSampleJob(rows, &skill)
		if err != nil {
			return fmt.Errorf("skill intel sample jobs row: %w", err)
		}
		intel, ok := out[skill]
		if !ok {
			continue
		}
		intel.SampleJobs = append(intel.SampleJobs, job)
		out[skill] = intel
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("skill intel sample jobs: %w", err)
	}
	return nil
}

func (r *Repository) scanTitleIntelDemand(
	ctx context.Context,
	q salaryInsightsQuerier,
	titles []string,
	f EntityIntelFilter,
	generatedAt time.Time,
	out map[string]TitleIntel,
) error {
	rows, err := q.Query(ctx, titleIntelDemandQuery, titles, f.Country, generatedAt, f.Currency)
	if err != nil {
		return fmt.Errorf("title intel demand: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var queryTitle string
		var activeJobs, newJobs, companyCount, roleSamples, sampleSize, compCompanies int64
		var topRole pgtype.Text
		var p25, median, p75 pgtype.Int8
		if err := rows.Scan(
			&queryTitle, &activeJobs, &newJobs, &companyCount, &roleSamples, &topRole,
			&sampleSize, &compCompanies, &p25, &median, &p75,
		); err != nil {
			return fmt.Errorf("title intel demand row: %w", err)
		}
		intel, ok := out[queryTitle]
		if !ok {
			continue
		}
		intel.ActiveJobs = int(activeJobs)
		intel.NewJobs30d = int(newJobs)
		intel.CompanyCount = int(companyCount)
		// The stored role labels are per-posting model outputs; only trust the
		// majority label once enough postings agree.
		if roleSamples >= intelMinRoleSamples && topRole.Valid && topRole.String != "" {
			intel.Role = topRole.String
			intel.RoleSource = "jobs"
		}
		intel.Comp = intelCompRange(f.Currency, p25, median, p75, sampleSize, compCompanies)
		out[queryTitle] = intel
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("title intel demand: %w", err)
	}
	return nil
}

func (r *Repository) scanTitleIntelTopSkills(
	ctx context.Context,
	q salaryInsightsQuerier,
	titles []string,
	f EntityIntelFilter,
	out map[string]TitleIntel,
) error {
	rows, err := q.Query(ctx, titleIntelTopSkillsQuery, titles, f.Country)
	if err != nil {
		return fmt.Errorf("title intel top skills: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var queryTitle, skill string
		var count int64
		if err := rows.Scan(&queryTitle, &skill, &count); err != nil {
			return fmt.Errorf("title intel top skills row: %w", err)
		}
		intel, ok := out[queryTitle]
		if !ok {
			continue
		}
		intel.TopSkills = append(intel.TopSkills, IntelCoSkill{Skill: skill, Count: int(count)})
		out[queryTitle] = intel
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("title intel top skills: %w", err)
	}
	return nil
}

func (r *Repository) scanTitleIntelSampleJobs(
	ctx context.Context,
	q salaryInsightsQuerier,
	titles []string,
	f EntityIntelFilter,
	out map[string]TitleIntel,
) error {
	rows, err := q.Query(ctx, titleIntelSampleJobsQuery, titles, f.Country)
	if err != nil {
		return fmt.Errorf("title intel sample jobs: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var queryTitle string
		job, err := scanIntelSampleJob(rows, &queryTitle)
		if err != nil {
			return fmt.Errorf("title intel sample jobs row: %w", err)
		}
		intel, ok := out[queryTitle]
		if !ok {
			continue
		}
		intel.SampleJobs = append(intel.SampleJobs, job)
		out[queryTitle] = intel
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("title intel sample jobs: %w", err)
	}
	return nil
}

// scanIntelSampleJob reads one sample-job row (both the skill and title shapes
// share the column list after their partition key, scanned into key).
func scanIntelSampleJob(rows pgx.Rows, key *string) (IntelSampleJob, error) {
	var job IntelSampleJob
	var salaryMin, salaryMax pgtype.Int4
	var currency string
	var postedAt pgtype.Timestamptz
	if err := rows.Scan(
		key, &job.ID, &job.Title, &job.CompanyName, &job.CompanySlug, &job.CompanyLogoURL,
		&job.Location, &job.Remote, &salaryMin, &salaryMax, &currency, &postedAt,
	); err != nil {
		return IntelSampleJob{}, err
	}
	job.SalaryMin = intelInt4Pointer(salaryMin)
	job.SalaryMax = intelInt4Pointer(salaryMax)
	if job.SalaryMin != nil || job.SalaryMax != nil {
		job.SalaryCurrency = currency
	}
	if postedAt.Valid {
		posted := postedAt.Time.UTC()
		job.PostedAt = &posted
	}
	return job, nil
}

// intelCompRange builds the comp band when the SQL gate populated the
// percentiles; the gate itself (>= 5 samples across >= 2 companies) lives in
// the queries so a nil here always means "not enough disclosure to publish".
func intelCompRange(
	currency string,
	p25, median, p75 pgtype.Int8,
	sampleSize, companyCount int64,
) *IntelCompRange {
	med := salaryIntPointer(median)
	if med == nil {
		return nil
	}
	return &IntelCompRange{
		Currency:     currency,
		P25:          salaryIntPointer(p25),
		Median:       med,
		P75:          salaryIntPointer(p75),
		SampleSize:   int(sampleSize),
		CompanyCount: int(companyCount),
		Confidence:   salaryConfidence(int(sampleSize), int(companyCount)),
	}
}

func intelInt4Pointer(value pgtype.Int4) *int {
	if !value.Valid {
		return nil
	}
	n := int(value.Int32)
	return &n
}
