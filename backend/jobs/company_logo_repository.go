package jobs

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/LinearBits/linear-job/internal/careersite"
)

func (r *Repository) companyLogo(ctx context.Context, slug string) (name, domain, logo string, fresh bool, err error) {
	err = r.db.Pool().QueryRow(ctx, `
select name, domain, logo_url, coalesce(logo_next_attempt_at > now(), false)
  from jobs.jobtrace_companies where slug=$1`, slug).Scan(&name, &domain, &logo, &fresh)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", "", false, nil
	}
	return name, domain, logo, fresh, err
}

// A single request refreshes a company's icon. Keep the previous URL when
// an upstream site or storage is unavailable and retry the next day.
func (r *Repository) claimCompanyLogo(ctx context.Context, slug string, company careersite.Company) (bool, error) {
	tag, err := r.db.Pool().Exec(ctx, `
insert into jobs.jobtrace_companies as c
  (slug, name, domain, ats_provider, board_token, poll_enabled, auto_created, logo_next_attempt_at)
values ($1, $2, $3, 'manual', '', false, true, now() + interval '1 day')
on conflict (slug) do update set logo_next_attempt_at = excluded.logo_next_attempt_at
where c.logo_next_attempt_at is null or c.logo_next_attempt_at <= now()`, slug, company.Name, company.Domain)
	return tag.RowsAffected() == 1, err
}

func (r *Repository) saveCompanyLogo(ctx context.Context, slug, logo string) error {
	_, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_companies
set logo_url = $2, logo_source = 'jobs-logo', logo_fetched_at = now(), logo_next_attempt_at = now() + interval '30 days'
where slug = $1`, slug, logo)
	return err
}
