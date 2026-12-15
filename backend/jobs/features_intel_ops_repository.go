package jobs

import (
	"context"
	"errors"
	"log/slog"
	"math"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

// --- Repository implementations ---

func (r *Repository) ListCompanyWatches(ctx context.Context, profileID string) ([]CompanyWatchDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListCompanyWatches(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make([]CompanyWatchDTO, len(rows))
	for i, row := range rows {
		cats := row.RoleCategories
		if cats == nil {
			cats = []string{}
		}
		out[i] = CompanyWatchDTO{
			ID:             row.WID,
			CompanyID:      row.WCompanyID,
			CompanyName:    row.CompanyName,
			CompanySlug:    row.CompanySlug,
			CompanyLogoURL: row.CompanyLogoUrl,
			RoleCategories: cats,
			RemoteOnly:     row.RemoteOnly,
			Keyword:        row.Keyword,
			Active:         row.Active,
			ActiveJobs:     int(row.ActiveJobs),
			LastNotifiedAt: pgTimestamptzPtr(row.LastNotifiedAt),
			CreatedAt:      database.PgTimestamptzTime(row.CreatedAt),
			EmployerID:     row.EmployerID,
		}
	}
	return out, nil
}

func (r *Repository) UpsertCompanyWatch(ctx context.Context, profileID, companyID string, roleCategories []string, remoteOnly bool, keyword string) (CompanyWatchDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return CompanyWatchDTO{}, err
	}
	cid, err := database.ParseUUID(companyID)
	if err != nil {
		return CompanyWatchDTO{}, err
	}
	// The watch references a board company; a canonical employer id resolves to
	// its board, and an unknown id is errUnknownCompany rather than an FK 500.
	cid, err = r.resolveBoardCompanyID(ctx, cid)
	if err != nil {
		return CompanyWatchDTO{}, err
	}
	if roleCategories == nil {
		roleCategories = []string{}
	}
	row, err := r.db.Q.UpsertCompanyWatch(ctx, postgres.UpsertCompanyWatchParams{
		ProfileID:      pid,
		CompanyID:      cid,
		RoleCategories: roleCategories,
		RemoteOnly:     remoteOnly,
		Keyword:        keyword,
	})
	if err != nil {
		return CompanyWatchDTO{}, err
	}
	cats := row.RoleCategories
	if cats == nil {
		cats = []string{}
	}
	return CompanyWatchDTO{
		ID:             row.ID,
		CompanyID:      row.CompanyID,
		RoleCategories: cats,
		RemoteOnly:     row.RemoteOnly,
		Keyword:        row.Keyword,
		Active:         row.Active,
		LastNotifiedAt: pgTimestamptzPtr(row.LastNotifiedAt),
		CreatedAt:      database.PgTimestamptzTime(row.CreatedAt),
	}, nil
}

func (r *Repository) DeleteCompanyWatch(ctx context.Context, profileID, companyID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	cid, err := database.ParseUUID(companyID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteCompanyWatch(ctx, postgres.DeleteCompanyWatchParams{
		ProfileID: pid,
		CompanyID: cid,
	})
	if err != nil || n > 0 {
		return n > 0, err
	}
	// A watch created from a canonical employer id is stored on its board.
	board, err := r.resolveBoardCompanyID(ctx, cid)
	if errors.Is(err, errUnknownCompany) || (err == nil && board == cid) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	n, err = r.db.Q.DeleteCompanyWatch(ctx, postgres.DeleteCompanyWatchParams{
		ProfileID: pid,
		CompanyID: board,
	})
	return n > 0, err
}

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
		  count(*) filter (where status = 'offer')::int,
		  count(*) filter (where status = 'rejected')::int,
		  count(*) filter (where status = 'withdrawn')::int
		from linear_job.jobtrace_applications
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
		select count(*)::int from linear_job.jobtrace_offers
		where profile_id = $1 and status in ('pending', 'negotiating')
	`, pid).Scan(&out.ActiveOffers); err != nil {
		return SearchFunnelDTO{}, err
	}

	rows, err := r.db.Pool().Query(ctx, `
		select
		  to_char(date_trunc('week', created_at), 'YYYY-MM-DD') as week_start,
		  count(*) filter (where status in ('applied','interviewing','offer','rejected'))::int,
		  count(*) filter (where status in ('interviewing','offer'))::int,
		  count(*) filter (where status = 'offer')::int,
		  count(*) filter (where status = 'rejected')::int
		from linear_job.jobtrace_applications
		where profile_id = $1
		  and created_at >= now() - interval '8 weeks'
		group by 1
		order by 1 asc
	`, pid)
	if err != nil {
		return finalizeFunnelRates(out), nil
	}
	defer rows.Close()
	for rows.Next() {
		var pt WeeklyFunnelPoint
		if serr := rows.Scan(&pt.WeekStart, &pt.Applied, &pt.Interviewing, &pt.Offers, &pt.Rejected); serr != nil {
			slog.Warn("jobs: scan weekly search funnel row failed", "error", serr)
			continue
		}
		out.WeeklyActivity = append(out.WeeklyActivity, pt)
	}
	if rerr := rows.Err(); rerr != nil {
		slog.Warn("jobs: iterate weekly search funnel rows failed", "error", rerr)
	}
	return finalizeFunnelRates(out), nil
}

func (r *Repository) ListSourceHealthSummary(ctx context.Context) ([]SourceHealthDTO, error) {
	rows, err := r.db.Q.ListSourceHealthSummary(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]SourceHealthDTO, len(rows))
	for i, row := range rows {
		var yieldPct float64
		if row.Fetched24h > 0 {
			yieldPct = math.Round((float64(row.Kept24h)/float64(row.Fetched24h))*1000) / 10
		}
		var lastPolled *time.Time
		switch v := row.LastPolledAt.(type) {
		case time.Time:
			lastPolled = &v
		case pgtype.Timestamptz:
			if v.Valid {
				t := v.Time
				lastPolled = &t
			}
		}
		out[i] = SourceHealthDTO{
			Source:        row.Source,
			Runs24h:       int(row.Runs24h),
			ErrorRuns24h:  int(row.ErrorRuns24h),
			Fetched24h:    int(row.Fetched24h),
			Kept24h:       int(row.Kept24h),
			Merged24h:     int(row.Merged24h),
			YieldPct:      yieldPct,
			AvgDurationMs: int(row.AvgDurationMs),
			LastPolledAt:  lastPolled,
		}
	}
	return out, nil
}

func (r *Repository) CreateCompanySuggestion(ctx context.Context, profileID string, suggestion CompanySuggestionDTO) (CompanySuggestionDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return CompanySuggestionDTO{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return CompanySuggestionDTO{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `select id from public.profiles where id = $1 for update`, pid); err != nil {
		return CompanySuggestionDTO{}, err
	}
	q := r.db.Q.WithTx(tx)
	var count int32
	if suggestion.LiveJobCount != nil {
		count = int32(*suggestion.LiveJobCount)
	}
	var id pgtype.UUID
	err = tx.QueryRow(ctx, `
select id from linear_job.jobtrace_company_suggestions
where profile_id = $1 and lower(company_name) = lower($2) and careers_url = $3 and status in ('pending','approved')
order by (status = 'approved') desc, created_at, id limit 1`, pid, suggestion.CompanyName, suggestion.CareersURL).Scan(&id)
	if err == nil {
		if suggestion.DiscoverySummary != "" {
			if _, err := tx.Exec(ctx, `
update linear_job.jobtrace_company_suggestions
set discovery_summary = $2, live_job_count = $3,
    detected_provider = coalesce(nullif($4, ''), detected_provider),
    detected_token = coalesce(nullif($5, ''), detected_token)
where id = $1 and status = 'pending'`, id, suggestion.DiscoverySummary, count, suggestion.DetectedProvider, suggestion.DetectedToken); err != nil {
				return CompanySuggestionDTO{}, err
			}
		}
		existing, err := q.GetCompanySuggestionByID(ctx, id)
		if err != nil {
			return CompanySuggestionDTO{}, err
		}
		return suggestionFromRow(existing), tx.Commit(ctx)
	}
	if !database.IsNoRows(err) {
		return CompanySuggestionDTO{}, err
	}
	row, err := q.CreateCompanySuggestion(ctx, postgres.CreateCompanySuggestionParams{
		ProfileID: pid, CompanyName: suggestion.CompanyName, CareersUrl: suggestion.CareersURL,
		DetectedProvider: suggestion.DetectedProvider, DetectedToken: suggestion.DetectedToken,
		Status: suggestion.Status, Notes: suggestion.Notes, LiveJobCount: count, DiscoverySummary: suggestion.DiscoverySummary,
	})
	if err != nil {
		return CompanySuggestionDTO{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return CompanySuggestionDTO{}, err
	}
	return suggestionFromRow(postgres.GetCompanySuggestionByIDRow(row)), nil
}

func suggestionLiveCount(count int32, summary string) *int {
	if count == 0 && summary == "" {
		return nil
	}
	value := int(count)
	return &value
}

func suggestionFromRow(row postgres.GetCompanySuggestionByIDRow) CompanySuggestionDTO {
	return CompanySuggestionDTO{
		ID: row.ID, CompanyName: row.CompanyName, CareersURL: row.CareersUrl,
		DetectedProvider: row.DetectedProvider, DetectedToken: row.DetectedToken, Status: row.Status,
		Notes: row.Notes, PromotedCompanyID: row.PromotedCompanyID, DiscoverySummary: row.DiscoverySummary,
		LiveJobCount: suggestionLiveCount(row.LiveJobCount, row.DiscoverySummary),
		CreatedAt:    database.PgTimestamptzTime(row.CreatedAt), ReviewedAt: pgTimestamptzPtr(row.ReviewedAt),
	}
}

func (r *Repository) ListCompanySuggestions(ctx context.Context, profileID string) ([]CompanySuggestionDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListCompanySuggestionsForProfile(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make([]CompanySuggestionDTO, len(rows))
	for i, row := range rows {
		out[i] = suggestionFromRow(postgres.GetCompanySuggestionByIDRow(row))
	}
	return out, nil
}

func (r *Repository) QueryGlobalTrends(ctx context.Context, days int, country string) (GlobalTrendsDTO, error) {
	out := GlobalTrendsDTO{
		WindowDays:   days,
		Country:      country,
		RisingSkills: []RisingSkillDTO{},
		TopHubs:      []HiringHubDTO{},
	}
	var remoteCount, salaryCount int
	// The same cohort and clock as Market Pulse: visible canonical roles, dated
	// by when they were posted (first seen when the board gives no date), and
	// "remote" by flag or work mode, so the two cards on one page agree.
	err := r.db.Pool().QueryRow(ctx, `
		with dated as (
		  select coalesce(j.posted_at, j.first_seen_at) as listed_at,
		    (j.remote or j.work_mode = 'remote') as is_remote,
		    coalesce(j.salary_max, j.salary_min, 0) > 0 as has_pay
		  from linear_job.jobtrace_jobs j
		  where not j.hidden
		    and j.is_canonical
		    and j.status = 'active'
		    and j.owner_profile_id is null
		    and ($2 = '' or lower(j.country) = lower($2))
		)
		select
		  count(*) filter (where listed_at >= now() - ($1 * interval '1 day'))::int,
		  count(*) filter (where listed_at < now() - ($1 * interval '1 day') and listed_at >= now() - ($1 * 2 * interval '1 day'))::int,
		  count(*) filter (where listed_at >= now() - ($1 * interval '1 day') and is_remote)::int,
		  count(*) filter (where listed_at >= now() - ($1 * interval '1 day') and has_pay)::int
		from dated
	`, days, country).Scan(&out.TotalRecentJobs, &out.TotalPriorJobs, &remoteCount, &salaryCount)
	if err != nil {
		return out, err
	}
	if out.TotalPriorJobs > 0 {
		out.VelocityDeltaPct = math.Round((float64(out.TotalRecentJobs-out.TotalPriorJobs)/float64(out.TotalPriorJobs))*1000) / 10
	}
	if out.TotalRecentJobs > 0 {
		out.RemoteSharePct = math.Round((float64(remoteCount)/float64(out.TotalRecentJobs))*1000) / 10
		out.SalaryDisclosurePct = math.Round((float64(salaryCount)/float64(out.TotalRecentJobs))*1000) / 10
	}

	// Each role counts a skill once, however often its posting lists it, and
	// the label is the spelling postings use most ("CI/CD", not "ci/cd").
	sRows, err := r.db.Pool().Query(ctx, `
		with named as (
		  select s.skill,
		    coalesce(j.posted_at, j.first_seen_at) >= now() - ($1 * interval '1 day') as is_recent
		  from linear_job.jobtrace_jobs j
		  cross join lateral (
		    select distinct on (lower(btrim(sk))) btrim(sk) as skill
		    from unnest(j.skills) as sk
		    order by lower(btrim(sk)), btrim(sk)
		  ) s
		  where not j.hidden and j.is_canonical and j.status = 'active' and j.owner_profile_id is null
		    and s.skill <> ''
		    and coalesce(j.posted_at, j.first_seen_at) >= now() - ($1 * 2 * interval '1 day')
		    and ($2 = '' or lower(j.country) = lower($2))
		),
		tallied as (
		  select mode() within group (order by skill) as label,
		    count(*) filter (where is_recent)::int as recent,
		    count(*) filter (where not is_recent)::int as prior
		  from named
		  group by lower(skill)
		)
		select label, recent, prior
		from tallied
		where recent >= 2
		order by (recent - prior) desc, recent desc, label
		limit 15
	`, days, country)
	if err != nil {
		return out, err
	}
	defer sRows.Close()
	for sRows.Next() {
		var rs RisingSkillDTO
		if err := sRows.Scan(&rs.Skill, &rs.RecentCount, &rs.PriorCount); err != nil {
			return out, err
		}
		rs.GrowthPct = risingSkillGrowth(rs.RecentCount, rs.PriorCount)
		out.RisingSkills = append(out.RisingSkills, rs)
	}
	if err := sRows.Err(); err != nil {
		return out, err
	}

	hRows, err := r.db.Pool().Query(ctx, `
		select
		  trim(j.country) as country,
		  count(*)::int as active_jobs,
		  count(*) filter (where j.remote or j.work_mode = 'remote')::int as remote_jobs
		from linear_job.jobtrace_jobs j
		where not j.hidden and j.is_canonical and j.status = 'active' and j.owner_profile_id is null
		  and trim(j.country) <> ''
		group by trim(j.country)
		order by active_jobs desc
		limit 15
	`)
	if err != nil {
		return out, err
	}
	defer hRows.Close()
	for hRows.Next() {
		var hb HiringHubDTO
		if err := hRows.Scan(&hb.Country, &hb.ActiveJobs, &hb.RemoteJobs); err != nil {
			return out, err
		}
		if hb.ActiveJobs > 0 {
			hb.RemoteShare = math.Round((float64(hb.RemoteJobs)/float64(hb.ActiveJobs))*1000) / 10
		}
		out.TopHubs = append(out.TopHubs, hb)
	}
	if err := hRows.Err(); err != nil {
		return out, err
	}
	return out, nil
}

// risingSkillGrowth is the change against the window before, in percent. A
// skill with no roles in that window has no meaningful percentage (it is new,
// which PriorCount == 0 already says), so it reports 0 rather than an
// invented +100%.
func risingSkillGrowth(recent, prior int) float64 {
	if prior <= 0 {
		return 0
	}
	return math.Round((float64(recent-prior)/float64(prior))*1000) / 10
}
