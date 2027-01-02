package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/LinearBits/linear-job/internal/careersite"
)

const (
	// A search shows titles from boards checked this recently.
	openingsSearchMaxAge = 14 * 24 * time.Hour
	// A title only members have come across is dropped when nobody has seen it
	// for this long.
	sharedOpeningMaxAge = 30 * 24 * time.Hour
)

func (r *Repository) ListCompanyOpeningStats(ctx context.Context, slugs []string) ([]CompanyOpeningStats, error) {
	var (
		rows pgx.Rows
		err  error
	)
	if slugs == nil {
		rows, err = r.db.Pool().Query(ctx, `
select company_slug, source, open_roles, new_roles_7d, remote_roles,
       null::jsonb,
       checked_at, failures > 0
  from jobs.company_opening_stats
 where checked_at is not null
 order by company_slug`)
	} else {
		rows, err = r.db.Pool().Query(ctx, `
select company_slug, source, open_roles, new_roles_7d, remote_roles,
       role_mix,
       checked_at, failures > 0
  from jobs.company_opening_stats
 where company_slug = any($1)
 order by company_slug`, slugs)
	}
	if err != nil {
		return nil, err
	}
	return collectOpeningRows(rows, func(row pgx.CollectableRow) (CompanyOpeningStats, error) {
		var s CompanyOpeningStats
		var mix []byte
		err := row.Scan(&s.Slug, &s.Source, &s.OpenRoles, &s.NewRoles, &s.RemoteRoles, &mix, &s.CheckedAt, &s.Failed)
		if err != nil {
			return s, err
		}
		if mix == nil {
			return s, nil
		}
		return s, json.Unmarshal(mix, &s.RoleMix)
	})
}

// collectOpeningRows answers an empty list, not null, when nothing matches.
func collectOpeningRows[T any](rows pgx.Rows, scan pgx.RowToFunc[T]) ([]T, error) {
	return pgx.AppendRows([]T{}, rows, scan)
}

// ClaimCompanyBoards waits ten minutes after a read that is still running or
// was cut short, and twice as long after each failure, up to a day.
func (r *Repository) ClaimCompanyBoards(ctx context.Context, slugs []string, maxAge time.Duration) ([]string, error) {
	rows, err := r.db.Pool().Query(ctx, `
insert into jobs.company_opening_stats as s (company_slug, attempted_at)
select slug, now() from unnest($1::text[]) as slug order by slug
on conflict (company_slug) do update set attempted_at = now()
 where (s.checked_at is null or s.checked_at < now() - make_interval(secs => $2)
        or (s.open_roles > 0 and not exists (
            select 1 from jobs.company_openings o where o.company_slug = s.company_slug
              and o.last_seen_at > now() - make_interval(secs => $3))))
   and (s.attempted_at is null
        or s.attempted_at < now() - make_interval(mins => least(1440, 10 * (1 << least(s.failures, 8))))
        or (s.failures = 0 and s.checked_at >= s.attempted_at))
returning company_slug`, slugs, maxAge.Seconds(), openingsSearchMaxAge.Seconds())
	if err != nil {
		return nil, err
	}
	return collectOpeningRows(rows, pgx.RowTo[string])
}

// ClaimStaleCompanyStats selects up to limit oldest or unchecked employers from
// slugs whose stats are older than maxAge, respecting failure backoff.
func (r *Repository) ClaimStaleCompanyStats(ctx context.Context, slugs []string, maxAge time.Duration, limit int) ([]string, error) {
	if len(slugs) == 0 || limit <= 0 {
		return []string{}, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
with candidates as (
    select u.slug
      from unnest($1::text[]) as u(slug)
      left join jobs.company_opening_stats s on s.company_slug = u.slug
     where (s.checked_at is null or s.checked_at < now() - make_interval(secs => $2))
       and (s.attempted_at is null
            or s.attempted_at < now() - make_interval(mins => least(1440, 10 * (1 << least(coalesce(s.failures, 0), 8))))
            or (coalesce(s.failures, 0) = 0 and s.checked_at >= s.attempted_at))
     order by coalesce(s.failures, 0) asc, s.checked_at asc nulls first, s.attempted_at asc nulls first, u.slug
     limit $3
)
insert into jobs.company_opening_stats as s (company_slug, attempted_at)
select slug, now() from candidates
on conflict (company_slug) do update set attempted_at = now()
 where (s.checked_at is null or s.checked_at < now() - make_interval(secs => $2))
   and (s.attempted_at is null
        or s.attempted_at < now() - make_interval(mins => least(1440, 10 * (1 << least(s.failures, 8))))
        or (s.failures = 0 and s.checked_at >= s.attempted_at))
returning company_slug`, slugs, maxAge.Seconds(), limit)
	if err != nil {
		return nil, err
	}
	return collectOpeningRows(rows, pgx.RowTo[string])
}

// SaveCompanyOpeningStatsOnly stores only the compact summary row for slug in
// jobs.company_opening_stats so background stats collection never bloats
// jobs.company_openings with thousands of full role rows.
func (r *Repository) SaveCompanyOpeningStatsOnly(ctx context.Context, slug string, board careersite.Board) error {
	mix, err := json.Marshal(board.Mix)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into jobs.company_opening_stats
  (company_slug, source, open_roles, new_roles_7d, remote_roles, role_mix, checked_at, attempted_at)
values ($1, 'board', $2, $3, $4, $5::jsonb, now(), now())
on conflict (company_slug) do update set
  source = 'board', open_roles = excluded.open_roles, new_roles_7d = excluded.new_roles_7d,
  remote_roles = excluded.remote_roles, role_mix = excluded.role_mix, checked_at = now(), failures = 0`,
		slug, board.Total, board.New, board.Remote, mix)
	return err
}

func (r *Repository) SaveCompanyBoard(ctx context.Context, slug string, board careersite.Board) error {
	mix, err := json.Marshal(board.Mix)
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, r.db.Pool(), func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `
insert into jobs.company_opening_stats
  (company_slug, source, open_roles, new_roles_7d, remote_roles, role_mix, checked_at, attempted_at)
values ($1, 'board', $2, $3, $4, $5::jsonb, now(), now())
on conflict (company_slug) do update set
  source = 'board', open_roles = excluded.open_roles, new_roles_7d = excluded.new_roles_7d,
  remote_roles = excluded.remote_roles, role_mix = excluded.role_mix, checked_at = now(), failures = 0`,
			slug, board.Total, board.New, board.Remote, mix); err != nil {
			return err
		}
		if err := putOpenings(ctx, tx, slug, board.Openings); err != nil {
			return err
		}
		// A role missing from a partial read may still be open, so it stays until
		// it has gone unseen as long as a shared one may.
		if board.Partial {
			return pruneCompanyOpenings(ctx, tx, slug)
		}
		_, err := tx.Exec(ctx, `
delete from jobs.company_openings
 where company_slug = $1 and last_seen_at < now()`, slug)
		return err
	})
}

func (r *Repository) FailCompanyBoard(ctx context.Context, slug string) error {
	_, err := r.db.Pool().Exec(ctx, `
update jobs.company_opening_stats set failures = failures + 1 where company_slug = $1`, slug)
	return err
}

func (r *Repository) ReleaseCompanyBoard(ctx context.Context, slug string) error {
	_, err := r.db.Pool().Exec(ctx, `
update jobs.company_opening_stats set attempted_at = null where company_slug = $1`, slug)
	return err
}

// putOpenings writes the titles with now() as the time they were seen, which
// is one value for the whole transaction.
func putOpenings(ctx context.Context, tx pgx.Tx, slug string, openings []careersite.Opening) error {
	n := len(openings)
	urls, titles, locations := make([]string, n), make([]string, n), make([]string, n)
	remote, posted := make([]bool, n), make([]*time.Time, n)
	for i, o := range openings {
		urls[i], titles[i], locations[i], remote[i] = o.URL, o.Title, o.Location, o.Remote
		if !o.PostedAt.IsZero() {
			posted[i] = &openings[i].PostedAt
		}
	}
	_, err := tx.Exec(ctx, `
insert into jobs.company_openings (company_slug, url, title, location, remote, posted_at)
select distinct on (url) $1, url, title, location, remote, posted_at
  from unnest($2::text[], $3::text[], $4::text[], $5::boolean[], $6::timestamptz[])
       as o(url, title, location, remote, posted_at)
on conflict (company_slug, url) do update set
  title = excluded.title, remote = excluded.remote, last_seen_at = now(),
  location = case when excluded.location = '' then company_openings.location else excluded.location end,
  posted_at = coalesce(excluded.posted_at, company_openings.posted_at)`,
		slug, urls, titles, locations, remote, posted)
	return err
}

func pruneCompanyOpenings(ctx context.Context, tx pgx.Tx, slug string) error {
	_, err := tx.Exec(ctx, `
delete from jobs.company_openings o
 where o.company_slug = $1
   and (o.last_seen_at < now() - make_interval(secs => $2)
        or o.url in (select url from jobs.company_openings where company_slug = $1
                      order by last_seen_at desc, first_seen_at desc, url offset $3))`,
		slug, sharedOpeningMaxAge.Seconds(), careersite.MaxOpenings)
	return err
}

func (r *Repository) ShareCompanyOpenings(ctx context.Context, slug string, openings []careersite.Opening) error {
	return pgx.BeginFunc(ctx, r.db.Pool(), func(tx pgx.Tx) error {
		// The upsert holds the employer's row, so two members sharing one page
		// take turns.
		if _, err := tx.Exec(ctx, `
insert into jobs.company_opening_stats (company_slug, source, checked_at) values ($1, 'companion', now())
on conflict (company_slug) do update set source = 'companion', checked_at = now()`, slug); err != nil {
			return err
		}
		if err := putOpenings(ctx, tx, slug, openings); err != nil {
			return err
		}
		if err := pruneCompanyOpenings(ctx, tx, slug); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `
select title, remote from jobs.company_openings where company_slug = $1`, slug)
		if err != nil {
			return err
		}
		var titles []string
		var title string
		var isRemote bool
		remote := 0
		if _, err := pgx.ForEachRow(rows, []any{&title, &isRemote}, func() error {
			titles = append(titles, title)
			if isRemote {
				remote++
			}
			return nil
		}); err != nil {
			return err
		}
		mix, err := json.Marshal(careersite.TitleMix(titles))
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `
update jobs.company_opening_stats
   set open_roles = $2, new_roles_7d = null, remote_roles = $3, role_mix = $4::jsonb
 where company_slug = $1`, slug, len(titles), remote, mix)
		return err
	})
}

const openingColumns = `o.company_slug, o.title, o.location, o.remote, o.url, o.posted_at`

func scanOpening(row pgx.CollectableRow) (CompanyOpening, error) {
	var o CompanyOpening
	err := row.Scan(&o.CompanySlug, &o.Title, &o.Location, &o.Remote, &o.URL, &o.PostedAt)
	return o, err
}

func (r *Repository) ListCompanyOpenings(ctx context.Context, slug string) ([]CompanyOpening, error) {
	rows, err := r.db.Pool().Query(ctx, `
select `+openingColumns+` from jobs.company_openings o
 where o.company_slug = $1
   and o.last_seen_at > now() - make_interval(secs => $2)
 order by o.posted_at desc nulls last, o.last_seen_at desc, o.title, o.url
 limit $3`, slug, sharedOpeningMaxAge.Seconds(), careersite.MaxOpenings)
	if err != nil {
		return nil, err
	}
	return collectOpeningRows(rows, scanOpening)
}

func (r *Repository) SearchCompanyOpenings(ctx context.Context, q openingsQuery) ([]CompanyOpening, error) {
	args := []any{openingsSearchMaxAge.Seconds(), q.Limit, q.Offset}
	arg := func(value any) string {
		args = append(args, value)
		return fmt.Sprintf("$%d", len(args))
	}
	var where strings.Builder
	for _, word := range q.Words {
		match := `lower(o.title) like ` + arg("%"+likeEscaper.Replace(word.Text)+"%")
		if len(word.Companies) > 0 {
			match = `(` + match + ` or o.company_slug = any(` + arg(word.Companies) + `::text[]))`
		}
		where.WriteString("\n   and " + match)
	}
	if q.Companies != nil {
		where.WriteString("\n   and o.company_slug = any(" + arg(q.Companies) + "::text[])")
	}
	if len(q.Excluded) > 0 {
		where.WriteString("\n   and o.company_slug <> all(" + arg(q.Excluded) + "::text[])")
	}
	if q.Place != "" {
		where.WriteString("\n   and lower(o.location) like " + arg("%"+likeEscaper.Replace(q.Place)+"%"))
	}
	if q.Remote {
		where.WriteString("\n   and o.remote")
	}
	rows, err := r.db.Pool().Query(ctx, `
select `+openingColumns+`
  from jobs.company_openings o
  join jobs.company_opening_stats s on s.company_slug = o.company_slug
 where s.checked_at > now() - make_interval(secs => $1)
   and o.last_seen_at > now() - make_interval(secs => $1)`+where.String()+`
 order by o.posted_at desc nulls last, o.last_seen_at desc, o.title, o.url, o.company_slug
 limit $2 offset $3`, args...)
	if err != nil {
		return nil, err
	}
	return collectOpeningRows(rows, scanOpening)
}
