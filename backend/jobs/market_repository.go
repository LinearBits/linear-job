package jobs

import (
	"context"
	"fmt"
	"github.com/LinearBits/linear-job/internal/roles"
	"golang.org/x/sync/errgroup"
	"math"
	"strings"
	"time"
)

func withCountryParam(query string, n int) string {
	return strings.ReplaceAll(query, "$COUNTRY", fmt.Sprintf("$%d", n))
}

// employerBoards maps every company board to its employer through
// linear_job.jobtrace_board_employers (migration 444): boards the canonical
// resolver linked with a trusted link (a curated ATS board plus the feed rows
// Simplify or HN created for the same employer) share one key, and a mislinked
// feed row stays its own employer. Company-watch alerts and "Hide from Find
// jobs" use the same grouping, so one card's alert and hide cover all of its
// boards.
const employerBoards = `
boards as (
  select b.id, b.slug, b.name, b.logo_url, b.auto_created, e.employer_id as employer
  from linear_job.jobtrace_companies b
  join linear_job.jobtrace_board_employers e on e.board_id = b.id
)`

// CompanyDirectory lists every employer with visible open tech roles, one card
// per employer however many boards feed it. The card carries the busiest
// board's id and slug; search's company filter widens a slug to its employer.
//
// The page is cut before the per-card extras (logo fallback, profile flag,
// top roles) are looked up, so those run for the cards on the page only
// instead of once per card against every visible role.
func (r *Repository) CompanyDirectory(ctx context.Context, f CompanyDirectoryFilter) (CompanyDirectory, error) {
	// $1 roles · $2 q · $KEYS keys · $COUNTRY country (numbered per query).
	const filtered = `
with visible as materialized (
  select j.company_id, j.role_category, (j.remote or j.work_mode = 'remote') as is_remote,
    coalesce(j.posted_at, j.first_seen_at) as listed_at` +
		visibleTechJobs + inMarket + `
    and (cardinality($1::text[]) = 0 or j.role_category = any($1::text[]))
),
boards as materialized (
  select b.id, b.slug, b.name, b.logo_url, b.auto_created, e.employer_id as employer
  from linear_job.jobtrace_companies b
  join linear_job.jobtrace_board_employers e on e.board_id = b.id
),
per_board as (
  select v.company_id, count(*)::int as open_roles
  from visible v
  group by v.company_id
),
per_employer as (
  select
    b.employer,
    count(*)::int as open_roles,
    count(*) filter (where v.listed_at >= now() - interval '7 days')::int as new_roles_7d,
    count(*) filter (where v.is_remote)::int as remote_roles
  from visible v
  join boards b on b.id = v.company_id
  group by b.employer
),
representative as (
  -- A curated board names the card even when today's roles came from a feed
  -- row (search widens any of the employer's slugs); else the busiest board.
  select distinct on (b.employer) b.employer, b.id, b.slug, b.name
  from boards b
  join per_employer pe on pe.employer = b.employer
  left join per_board pb on pb.company_id = b.id
  order by b.employer, b.auto_created, coalesce(pb.open_roles, 0) desc, length(b.slug), b.slug, b.id
),
listed as materialized (
  select rep.employer, rep.id, rep.slug, rep.name,
    pe.open_roles, pe.new_roles_7d, pe.remote_roles
  from per_employer pe
  join representative rep on rep.employer = pe.employer
  where ($2::text = ''
    or strpos(lower(rep.name), lower($2::text)) > 0
    or strpos(lower(rep.slug), lower($2::text)) > 0
    or exists (
      select 1 from boards alias
      where alias.employer = rep.employer
        and (strpos(lower(alias.name), lower($2::text)) > 0
          or strpos(lower(alias.slug), lower($2::text)) > 0)
    ))
    and (cardinality($KEYS::text[]) = 0 or exists (
      select 1 from boards keyed
      where keyed.employer = rep.employer
        and (keyed.slug = any($KEYS::text[]) or keyed.id::text = any($KEYS::text[]))
    ))
)`
	const order = `
  case when $3::text = 'name' then lower(%[1]s.name) end asc,
  case when $3::text = 'new' then %[1]s.new_roles_7d end desc,
  %[1]s.open_roles desc,
  lower(%[1]s.name) asc,
  %[1]s.employer asc`
	roleFilter := nonNilSlice(f.Roles)
	keys := nonNilSlice(f.Keys)
	out := CompanyDirectory{Companies: []DirectoryCompany{}}
	query := withDirectoryParams(filtered+`,
total_count as (
  select count(*)::int as total from listed
),
page as materialized (
  select l.* from listed l
  order by`+fmt.Sprintf(order, "l")+`
  limit $4 offset $6
),
page_boards as (
  select b.id, b.slug, b.logo_url, b.employer
  from boards b
  join page p on p.employer = b.employer
),
page_logos as (
  select distinct on (pb.employer) pb.employer, pb.logo_url
  from page_boards pb
  join page p on p.employer = pb.employer
  where pb.logo_url <> ''
  order by pb.employer, (pb.id = p.id) desc, pb.slug, pb.id
),
page_board_ids as (
  select pb.employer, array_agg(pb.id::text order by (pb.id = p.id) desc, pb.id) as board_ids
  from page_boards pb
  join page p on p.employer = pb.employer
  group by pb.employer
),
role_counts as (
  select pb.employer, v.role_category, count(*)::int as roles
  from visible v
  join page_boards pb on pb.id = v.company_id
  where v.role_category not in ('', 'other')
  group by pb.employer, v.role_category
),
page_top_roles as (
  select employer, array_agg(role_category order by roles desc, role_category) filter (where rn <= $5) as top_roles
  from (
    select employer, role_category, roles,
      row_number() over (partition by employer order by roles desc, role_category) as rn
    from role_counts
  ) ranked
  group by employer
)
select
  tc.total,
  p.id::text, p.slug, p.name,
  coalesce(pl.logo_url, ''),
  p.open_roles, p.new_roles_7d, p.remote_roles,
  exists (
    select 1
    from linear_job.jobtrace_companies board
    join linear_job.companies profile on profile.id = board.canonical_company_id
    where board.id = p.id
      and (profile.description <> '' or profile.short_description <> '' or profile.industry <> ''
        or profile.hq_city <> '' or profile.employee_range <> '' or profile.founded_year is not null)
  ),
  coalesce(ptr.top_roles, '{}')::text[],
  coalesce(pbi.board_ids, '{}')::text[]
from page p
cross join total_count tc
left join page_logos pl on pl.employer = p.employer
left join page_top_roles ptr on ptr.employer = p.employer
left join page_board_ids pbi on pbi.employer = p.employer
order by`+fmt.Sprintf(order, "p"), 7, 8)
	rows, err := r.db.Pool().Query(ctx, query, roleFilter, f.Q, f.Sort, f.Limit, directoryTopRoles, f.Offset, f.Country, keys)
	if err != nil {
		return CompanyDirectory{}, fmt.Errorf("companies directory: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var total int
		var c DirectoryCompany
		var remote int
		if err := rows.Scan(&total, &c.ID, &c.Slug, &c.Name, &c.LogoURL, &c.OpenRoles, &c.NewRoles7d, &remote, &c.HasProfile, &c.TopRoles, &c.BoardIDs); err != nil {
			return CompanyDirectory{}, fmt.Errorf("companies directory: %w", err)
		}
		out.Total = total
		c.RemoteShare = share(remote, c.OpenRoles)
		out.Companies = append(out.Companies, c)
	}
	if err := rows.Err(); err != nil {
		return CompanyDirectory{}, fmt.Errorf("companies directory: %w", err)
	}
	if len(out.Companies) == 0 && f.Offset > 0 {
		countQuery := withDirectoryParams(filtered+`
select count(*)::int from listed`, 3, 4)
		if err := r.db.Pool().QueryRow(ctx, countQuery, roleFilter, f.Q, f.Country, keys).Scan(&out.Total); err != nil {
			return CompanyDirectory{}, fmt.Errorf("companies directory: %w", err)
		}
	}
	return out, nil
}

// withDirectoryParams numbers the directory query's country and keys
// placeholders.
func withDirectoryParams(query string, country, keys int) string {
	return strings.ReplaceAll(withCountryParam(query, country), "$KEYS", fmt.Sprintf("$%d", keys))
}

// MarketPulse aggregates the catalog for the given window (days).
func (r *Repository) MarketPulse(ctx context.Context, windowDays int, country string) (MarketPulse, error) {
	pulse := MarketPulse{
		GeneratedAt:    time.Now().UTC(),
		NewRoles:       RoleTally{ByRole: map[string]int{}},
		OpenRoles:      RoleTally{ByRole: map[string]int{}},
		TopHiring:      []PulseCompany{},
		TrendingSkills: []PulseSkill{},
		CompByRole:     map[string]PulseComp{},
	}
	pool := r.db.Pool()
	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() error {
		rows, err := pool.Query(gctx, withCountryParam(`
select j.role_category,
  count(*)::int,
  count(*) filter (where coalesce(j.posted_at, j.first_seen_at) >= now() - make_interval(days => $1::int))::int,
  count(*) filter (where j.remote or j.work_mode = 'remote')::int`+visibleTechJobs+inMarket+`
group by j.role_category`, 2), windowDays, country)
		if err != nil {
			return fmt.Errorf("role tallies: %w", err)
		}
		defer rows.Close()
		remote := 0
		for rows.Next() {
			var category string
			var open, fresh, remoteOpen int
			if err := rows.Scan(&category, &open, &fresh, &remoteOpen); err != nil {
				return err
			}
			pulse.OpenRoles.Total += open
			pulse.NewRoles.Total += fresh
			remote += remoteOpen
			if _, ok := roles.Parse(category); ok {
				pulse.OpenRoles.ByRole[category] = open
				if fresh > 0 {
					pulse.NewRoles.ByRole[category] = fresh
				}
			}
		}
		pulse.RemoteShare = share(remote, pulse.OpenRoles.Total)
		return rows.Err()
	})
	g.Go(func() error {
		rows, err := pool.Query(gctx, withCountryParam(`
with counts as (
  select j.company_id,
    count(*)::int as open_roles,
    count(*) filter (where coalesce(j.posted_at, j.first_seen_at) >= now() - make_interval(days => $1::int))::int as new_roles`+
			visibleTechJobs+inMarket+`
  group by j.company_id
),`+employerBoards+`,
per_employer as (
  select b.employer, sum(k.new_roles)::int as new_roles, sum(k.open_roles)::int as open_roles
  from counts k
  join boards b on b.id = k.company_id
  group by b.employer
),
representative as (
  select distinct on (b.employer) b.employer, b.id, b.slug, b.name, b.logo_url
  from boards b
  left join counts k on k.company_id = b.id
  where b.employer in (select employer from per_employer)
  order by b.employer, b.auto_created, coalesce(k.open_roles, 0) desc, length(b.slug), b.slug, b.id
)
select rep.id::text, rep.slug, rep.name,
  coalesce(nullif(rep.logo_url, ''), (
    select b.logo_url from boards b
    where b.employer = rep.employer and b.logo_url <> ''
    order by b.slug, b.id
    limit 1
  ), ''),
  pe.new_roles, pe.open_roles
from per_employer pe
join representative rep on rep.employer = pe.employer
where pe.new_roles > 0
order by pe.new_roles desc, pe.open_roles desc, lower(rep.name), rep.employer
limit $2`, 3), windowDays, pulseTopHiring, country)
		if err != nil {
			return fmt.Errorf("top hiring: %w", err)
		}
		defer rows.Close()
		for rows.Next() {
			var c PulseCompany
			if err := rows.Scan(&c.CompanyID, &c.Slug, &c.Name, &c.LogoURL, &c.NewRoles, &c.OpenRoles); err != nil {
				return err
			}
			pulse.TopHiring = append(pulse.TopHiring, c)
		}
		return rows.Err()
	})
	g.Go(func() error {
		rows, err := pool.Query(gctx, withCountryParam(`
with windowed as (
  select s.skill,
    coalesce(j.posted_at, j.first_seen_at) >= now() - make_interval(days => $1::int) as is_current
  from linear_job.jobtrace_jobs j
  -- Like Trends' rising skills: "Python" and "python" are one skill, and a
  -- skill listed twice on one posting (in any case) counts that role once.
  cross join lateral (
    select distinct on (lower(btrim(sk))) btrim(sk) as skill
    from unnest(j.skills) as sk
    order by lower(btrim(sk)), btrim(sk)
  ) s
  where j.status = 'active' and not j.hidden and j.is_canonical and j.owner_profile_id is null`+inMarket+`
    and s.skill <> ''
    and coalesce(j.posted_at, j.first_seen_at) >= now() - make_interval(days => $1::int * 2)
),
tallied as (
  -- The label is the spelling postings use most ("CI/CD", not "ci/cd").
  select mode() within group (order by skill) as skill,
    count(*) filter (where is_current)::int as current_count,
    count(*) filter (where not is_current)::int as previous_count
  from windowed
  group by lower(skill)
)
select skill, current_count, current_count - previous_count
from tallied
where current_count >= $2
order by current_count - previous_count desc, current_count desc, skill
limit $3`, 4), windowDays, pulseMinSkillCount, pulseTrendingLimit, country)
		if err != nil {
			return fmt.Errorf("trending skills: %w", err)
		}
		defer rows.Close()
		for rows.Next() {
			var s PulseSkill
			if err := rows.Scan(&s.Skill, &s.Count, &s.Delta); err != nil {
				return err
			}
			pulse.TrendingSkills = append(pulse.TrendingSkills, s)
		}
		return rows.Err()
	})
	g.Go(func() error {
		// The same cohort as the Salaries page's default view: complete ranges
		// (hourly already annualized in salary_*), one currency, one market,
		// posted in the last defaultSalaryInsightsWindow days.
		rows, err := pool.Query(gctx, withCountryParam(`
select j.role_category, count(*)::int,
  round(percentile_cont(0.25) within group (order by (j.salary_min + j.salary_max) / 2.0))::int,
  round(percentile_cont(0.50) within group (order by (j.salary_min + j.salary_max) / 2.0))::int,
  round(percentile_cont(0.75) within group (order by (j.salary_min + j.salary_max) / 2.0))::int`+
			visibleTechJobs+inMarket+`
  and j.salary_currency = $1
  and j.salary_min > 0 and j.salary_max > 0 and j.salary_min <= j.salary_max
  and coalesce(j.posted_at, j.first_seen_at) >= now() - make_interval(days => $3::int)
group by j.role_category`, 2), pulseCompCurrency, country, defaultSalaryInsightsWindow)
		if err != nil {
			return fmt.Errorf("comp by role: %w", err)
		}
		defer rows.Close()
		for rows.Next() {
			var category string
			c := PulseComp{Currency: pulseCompCurrency}
			if err := rows.Scan(&category, &c.Sample, &c.P25, &c.P50, &c.P75); err != nil {
				return err
			}
			pulse.CompSample += c.Sample
			if _, known := roles.Parse(category); known && c.Sample >= pulseMinCompSample {
				pulse.CompByRole[category] = c
			}
		}
		return rows.Err()
	})
	g.Go(func() error {
		return pool.QueryRow(gctx, `select count(*)::int`+visibleTechJobs).Scan(&pulse.AllMarketsOpen)
	})
	if err := g.Wait(); err != nil {
		return MarketPulse{}, fmt.Errorf("market pulse: %w", err)
	}
	return pulse, nil
}

// share is part/whole rounded to two decimals; 0 when whole is 0.
func share(part, whole int) float64 {
	if whole <= 0 {
		return 0
	}
	return math.Round(float64(part)*100/float64(whole)) / 100
}
