package jobs

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) QuerySearchFunnel(ctx context.Context, profileID string, days int) (SearchFunnelDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return SearchFunnelDTO{}, err
	}
	out := SearchFunnelDTO{WindowDays: days}
	err = r.db.Pool().QueryRow(ctx, `
		select
		  count(*)::int,
		  count(*) filter (where status = 'saved')::int,
		  count(*) filter (where status = 'applied')::int,
		  count(*) filter (where status = 'interviewing')::int,
		  count(*) filter (where status in ('offer', 'accepted'))::int,
		  count(*) filter (where status = 'rejected')::int,
		  count(*) filter (where status = 'withdrawn')::int
		from jobs.jobtrace_applications
		where profile_id = $1
		  and created_at >= now() - ($2 * interval '1 day')
	`, pid, days).Scan(
		&out.TotalTracked, &out.SavedCount, &out.AppliedCount,
		&out.InterviewCount, &out.OfferCount, &out.RejectedCount, &out.WithdrawnCount,
	)
	if err != nil {
		return SearchFunnelDTO{}, err
	}
	if err := r.db.Pool().QueryRow(ctx, `
		select count(*)::int from jobs.jobtrace_offers
		where profile_id = $1 and status in ('pending', 'negotiating')
	`, pid).Scan(&out.ActiveOffers); err != nil {
		return SearchFunnelDTO{}, err
	}

	rows, err := r.db.Pool().Query(ctx, `
		select
		  to_char(date_trunc('week', created_at), 'YYYY-MM-DD') as week_start,
		  count(*) filter (where status in ('applied','interviewing','offer','accepted','rejected','no_response'))::int,
		  count(*) filter (where status in ('interviewing','offer','accepted'))::int,
		  count(*) filter (where status in ('offer','accepted'))::int,
		  count(*) filter (where status = 'rejected')::int
		from jobs.jobtrace_applications
		where profile_id = $1
		  and created_at >= now() - interval '8 weeks'
		group by 1
		order by 1 asc
	`, pid)
	if err != nil {
		return SearchFunnelDTO{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var pt WeeklyFunnelPoint
		if err := rows.Scan(&pt.WeekStart, &pt.Applied, &pt.Interviews, &pt.Offers, &pt.Rejected); err != nil {
			return SearchFunnelDTO{}, err
		}
		out.WeeklyActivity = append(out.WeeklyActivity, pt)
	}
	return out, rows.Err()
}
