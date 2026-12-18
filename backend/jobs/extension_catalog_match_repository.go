package jobs

import (
	"context"
	"errors"
	"sort"
	"strings"
	"unicode/utf8"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobparse"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const catalogMatchJobColumns = `
	w.id::text, w.title, wc.name, w.company_id::text, w.location, w.remote,
	w.work_mode, w.employment_type, w.seniority,
	w.comp_min, w.comp_max, w.comp_currency, w.comp_unit,
	w.salary_min, w.salary_max, w.salary_currency,
	w.posted_at, w.last_seen_at, w.apply_url, wc.ats_provider,
	(w.owner_profile_id is null) as is_public,
	w.skills, w.status, w.description,
	c.board_token, wc.board_token, j.apply_url`

type catalogMatchRow struct {
	job             catalogMatchJob
	isPublic        bool
	matchedBoardTok string
	winnerBoardTok  string
	matchedApplyURL string
}

func scanCatalogMatchRow(scanner interface{ Scan(dest ...any) error }) (catalogMatchRow, error) {
	var (
		out                          catalogMatchRow
		compMin, compMax             *int32
		compCurrency, compUnit       string
		salMin, salMax               *int32
		salCurrency                  string
		postedAt                     pgtype.Timestamptz
		lastSeenAt                   pgtype.Timestamptz
		skills                       []string
		rawStatus, description       string
	)
	err := scanner.Scan(
		&out.job.ID, &out.job.Title, &out.job.Company, &out.job.CompanyID,
		&out.job.Location, &out.job.Remote, &out.job.WorkMode, &out.job.EmploymentType,
		&out.job.Seniority, &compMin, &compMax, &compCurrency, &compUnit,
		&salMin, &salMax, &salCurrency, &postedAt, &lastSeenAt,
		&out.job.ApplyURL, &out.job.Source, &out.isPublic, &skills, &rawStatus,
		&description, &out.matchedBoardTok, &out.winnerBoardTok, &out.matchedApplyURL,
	)
	if err != nil {
		return catalogMatchRow{}, err
	}
	out.job.SalaryMin, out.job.SalaryMax, out.job.SalaryCurrency, out.job.SalaryPeriod = catalogMatchSalary(
		compMin, compMax, compCurrency, compUnit, salMin, salMax, salCurrency,
	)
	if postedAt.Valid {
		t := postedAt.Time.UTC()
		out.job.PostedAt = &t
	}
	out.job.LastSeenAt = database.PgTimestamptzTime(lastSeenAt).UTC()
	out.job.Origin = "account_clip"
	if out.isPublic {
		out.job.Origin = "public_catalog"
	}
	if skills == nil {
		skills = []string{}
	}
	out.job.Skills = skills
	if rawStatus == "active" {
		out.job.Status = "active"
	} else {
		out.job.Status = "gone"
	}
	out.job.DescriptionPreview = catalogDescriptionPreview(description)
	return out, nil
}

func escapeLikePrefix(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

func (r *Repository) matchCatalogByURL(ctx context.Context, pid pgtype.UUID, rawURL, canonURL string) (*catalogMatchJob, error) {
	if rawURL == "" && canonURL == "" {
		return nil, nil
	}
	row, err := scanCatalogMatchRow(r.db.Pool().QueryRow(ctx, `
		select `+catalogMatchJobColumns+`
		from linear_job.jobtrace_jobs j
		join linear_job.jobtrace_companies c on c.id = j.company_id
		join linear_job.jobtrace_jobs w on w.id = coalesce(j.canonical_job_id, j.id)
		join linear_job.jobtrace_companies wc on wc.id = w.company_id
		where not j.hidden and not w.hidden
		  and (j.owner_profile_id is null or j.owner_profile_id = $1::uuid)
		  and (w.owner_profile_id is null or w.owner_profile_id = $1::uuid)
		  and (
		    ($2::text <> '' and j.canonical_apply_url = $2::text)
		    or ($3::text <> '' and j.apply_url = $3::text)
		  )
		order by (w.owner_profile_id is null) desc,
		         (w.status = 'active') desc,
		         w.is_canonical desc,
		         w.last_seen_at desc
		limit 1`, pid, canonURL, rawURL))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &row.job, nil
}

func selectATSIDCandidate(rows []catalogMatchRow, ats, tenant, company string) *catalogMatchJob {
	if len(rows) == 0 {
		return nil
	}
	seenWinner := make(map[string]bool, len(rows))
	deduped := make([]catalogMatchRow, 0, len(rows))
	companies := make(map[string]bool, len(rows))
	for _, row := range rows {
		if seenWinner[row.job.ID] {
			continue
		}
		seenWinner[row.job.ID] = true
		deduped = append(deduped, row)
		companies[row.job.CompanyID] = true
	}
	if len(companies) == 1 {
		return &deduped[0].job
	}
	tenantLower := strings.ToLower(strings.TrimSpace(tenant))
	empKey := normalizeEmployerKey(company)
	var filtered []catalogMatchRow
	filteredCompanies := make(map[string]bool)
	for _, row := range deduped {
		matchesTenant := false
		if tenantLower != "" {
			if tok := strings.ToLower(strings.TrimSpace(row.matchedBoardTok)); tok != "" && (tenantLower == tok || strings.HasSuffix(tenantLower, "/"+tok) || strings.HasPrefix(tenantLower, tok+".")) {
				matchesTenant = true
			} else if tok := strings.ToLower(strings.TrimSpace(row.winnerBoardTok)); tok != "" && (tenantLower == tok || strings.HasSuffix(tenantLower, "/"+tok) || strings.HasPrefix(tenantLower, tok+".")) {
				matchesTenant = true
			} else if rowTenant := strings.ToLower(extensionATSTenant(row.matchedApplyURL, ats)); rowTenant != "" && rowTenant == tenantLower {
				matchesTenant = true
			}
		}
		matchesCompany := empKey != "" && normalizeEmployerKey(row.job.Company) == empKey
		if matchesTenant || matchesCompany {
			filtered = append(filtered, row)
			filteredCompanies[row.job.CompanyID] = true
		}
	}
	if len(filteredCompanies) == 1 && len(filtered) > 0 {
		return &filtered[0].job
	}
	return nil
}

func (r *Repository) matchCatalogByATSID(ctx context.Context, pid pgtype.UUID, q catalogMatchQuery) (*catalogMatchJob, error) {
	if q.ATS == "" || q.ExternalJobID == "" || !jobparse.IsATSProvider(q.ATS) {
		return nil, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
		select `+catalogMatchJobColumns+`
		from linear_job.jobtrace_jobs j
		join linear_job.jobtrace_companies c on c.id = j.company_id
		join linear_job.jobtrace_jobs w on w.id = coalesce(j.canonical_job_id, j.id)
		join linear_job.jobtrace_companies wc on wc.id = w.company_id
		where not j.hidden and not w.hidden
		  and (j.owner_profile_id is null or j.owner_profile_id = $1::uuid)
		  and (w.owner_profile_id is null or w.owner_profile_id = $1::uuid)
		  and c.ats_provider = $2::text
		  and lower(j.external_id) = lower($3::text)
		order by (w.owner_profile_id is null) desc,
		         (w.status = 'active') desc,
		         w.is_canonical desc,
		         w.last_seen_at desc
		limit 20`, pid, q.ATS, q.ExternalJobID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var candidates []catalogMatchRow
	for rows.Next() {
		row, serr := scanCatalogMatchRow(rows)
		if serr != nil {
			return nil, serr
		}
		candidates = append(candidates, row)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return selectATSIDCandidate(candidates, q.ATS, q.Tenant, q.Company), nil
}

func (r *Repository) matchCatalogByFingerprint(ctx context.Context, pid pgtype.UUID, q catalogMatchQuery) (*catalogMatchJob, error) {
	if q.Company == "" || q.Title == "" {
		return nil, nil
	}
	isRemote := jobparse.InferRemote(q.Location) || jobparse.InferRemote(q.Title)
	fp := jobparse.BuildDedupeFingerprint(jobparse.CompanyNormalizedKey(q.Company), q.Title, q.Location, isRemote)
	if fp == "" {
		return nil, nil
	}
	row, err := scanCatalogMatchRow(r.db.Pool().QueryRow(ctx, `
		select `+catalogMatchJobColumns+`
		from linear_job.jobtrace_jobs j
		join linear_job.jobtrace_companies c on c.id = j.company_id
		join linear_job.jobtrace_jobs w on w.id = coalesce(j.canonical_job_id, j.id)
		join linear_job.jobtrace_companies wc on wc.id = w.company_id
		where not j.hidden and not w.hidden
		  and (j.owner_profile_id is null or j.owner_profile_id = $1::uuid)
		  and (w.owner_profile_id is null or w.owner_profile_id = $1::uuid)
		  and j.dedupe_fingerprint = $2::text
		order by (w.owner_profile_id is null) desc,
		         (w.status = 'active') desc,
		         w.is_canonical desc,
		         w.last_seen_at desc
		limit 1`, pid, fp))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &row.job, nil
}

func (r *Repository) findCatalogCompanyIDs(ctx context.Context, companyName string) ([]pgtype.UUID, error) {
	empKey := normalizeEmployerKey(companyName)
	if empKey == "" {
		return nil, nil
	}
	firstWord := empKey
	if fields := strings.Fields(empKey); len(fields) > 0 {
		firstWord = fields[0]
	}
	prefix := escapeLikePrefix(firstWord) + "%"
	rows, err := r.db.Pool().Query(ctx, `
		select id, name
		from linear_job.jobtrace_companies
		where lower(name) = lower($1::text) or lower(name) like $2::text escape '\'
		limit 40`, strings.TrimSpace(companyName), prefix)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []pgtype.UUID
	for rows.Next() {
		var id pgtype.UUID
		var name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		if normalizeEmployerKey(name) == empKey {
			ids = append(ids, id)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return ids, nil
}

func (r *Repository) matchCatalogByTitle(ctx context.Context, pid pgtype.UUID, q catalogMatchQuery) ([]catalogMatchJob, error) {
	if q.Company == "" || q.Title == "" {
		return nil, nil
	}
	companyIDs, err := r.findCatalogCompanyIDs(ctx, q.Company)
	if err != nil || len(companyIDs) == 0 {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select `+catalogMatchJobColumns+`
		from linear_job.jobtrace_jobs j
		join linear_job.jobtrace_companies c on c.id = j.company_id
		join linear_job.jobtrace_jobs w on w.id = coalesce(j.canonical_job_id, j.id)
		join linear_job.jobtrace_companies wc on wc.id = w.company_id
		where not j.hidden and not w.hidden
		  and j.status = 'active' and w.status = 'active'
		  and (j.owner_profile_id is null or j.owner_profile_id = $1::uuid)
		  and (w.owner_profile_id is null or w.owner_profile_id = $1::uuid)
		  and j.company_id = any($2::uuid[])
		order by (w.owner_profile_id is null) desc, w.is_canonical desc, w.last_seen_at desc
		limit 200`, pid, companyIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type rankedJob struct {
		job  catalogMatchJob
		rank int
		pub  bool
		diff int
	}
	normQueryLen := utf8.RuneCountInString(normalizeCatalogTitle(q.Title))
	seen := make(map[string]bool)
	var ranked []rankedJob
	for rows.Next() {
		row, serr := scanCatalogMatchRow(rows)
		if serr != nil {
			return nil, serr
		}
		if seen[row.job.ID] {
			continue
		}
		rank := catalogTitleMatchRank(q.Title, row.job.Title)
		if rank == 0 {
			continue
		}
		seen[row.job.ID] = true
		diff := utf8.RuneCountInString(normalizeCatalogTitle(row.job.Title)) - normQueryLen
		if diff < 0 {
			diff = -diff
		}
		ranked = append(ranked, rankedJob{job: row.job, rank: rank, pub: row.isPublic, diff: diff})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	sort.SliceStable(ranked, func(i, j int) bool {
		if ranked[i].rank != ranked[j].rank {
			return ranked[i].rank < ranked[j].rank
		}
		if ranked[i].pub != ranked[j].pub {
			return ranked[i].pub
		}
		if ranked[i].diff != ranked[j].diff {
			return ranked[i].diff < ranked[j].diff
		}
		return ranked[i].job.LastSeenAt.After(ranked[j].job.LastSeenAt)
	})
	if len(ranked) > catalogMatchMaxCandidates {
		ranked = ranked[:catalogMatchMaxCandidates]
	}
	out := make([]catalogMatchJob, len(ranked))
	for i := range ranked {
		out[i] = ranked[i].job
	}
	return out, nil
}

func (r *Repository) loadCatalogCompanySummary(ctx context.Context, pid pgtype.UUID, companyIDStr, excludeJobID string, requireOpenRoles bool) (*catalogMatchCompany, []catalogMatchCompanyRole, error) {
	cid, err := database.ParseUUID(companyIDStr)
	if err != nil {
		return nil, []catalogMatchCompanyRole{}, nil
	}
	var comp catalogMatchCompany
	err = r.db.Pool().QueryRow(ctx, `
		select c.id::text, c.name, c.slug, c.logo_url,
		       count(j.id) filter (
		         where not j.hidden
		           and j.status = 'active'
		           and j.is_canonical
		           and (j.owner_profile_id is null or j.owner_profile_id = $2::uuid)
		       )::int as open_roles
		from linear_job.jobtrace_companies c
		left join linear_job.jobtrace_jobs j on j.company_id = c.id
		where c.id = $1::uuid
		group by c.id, c.name, c.slug, c.logo_url`, cid, pid).Scan(
		&comp.ID, &comp.Name, &comp.Slug, &comp.LogoURL, &comp.OpenRoles,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, []catalogMatchCompanyRole{}, nil
	}
	if err != nil {
		return nil, nil, err
	}
	if requireOpenRoles && comp.OpenRoles == 0 {
		return nil, []catalogMatchCompanyRole{}, nil
	}
	var excl pgtype.UUID
	if excludeJobID != "" {
		excl, _ = database.ParseUUID(excludeJobID)
	}
	rows, err := r.db.Pool().Query(ctx, `
		select j.id::text, j.title, j.location, j.posted_at
		from linear_job.jobtrace_jobs j
		where j.company_id = $1::uuid
		  and not j.hidden
		  and j.status = 'active'
		  and j.is_canonical
		  and (j.owner_profile_id is null or j.owner_profile_id = $2::uuid)
		  and ($3::uuid is null or j.id <> $3::uuid)
		order by coalesce(j.posted_at, j.last_seen_at) desc, j.last_seen_at desc
		limit $4`, cid, pid, excl, catalogMatchMaxCompanyRole)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	roles := make([]catalogMatchCompanyRole, 0, catalogMatchMaxCompanyRole)
	for rows.Next() {
		var role catalogMatchCompanyRole
		var postedAt pgtype.Timestamptz
		if err := rows.Scan(&role.ID, &role.Title, &role.Location, &postedAt); err != nil {
			return nil, nil, err
		}
		if postedAt.Valid {
			t := postedAt.Time.UTC()
			role.PostedAt = &t
		}
		roles = append(roles, role)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	return &comp, roles, nil
}

func (r *Repository) loadBestNamedCatalogCompany(ctx context.Context, pid pgtype.UUID, companyName string) (*catalogMatchCompany, []catalogMatchCompanyRole, error) {
	ids, err := r.findCatalogCompanyIDs(ctx, companyName)
	if err != nil || len(ids) == 0 {
		return nil, []catalogMatchCompanyRole{}, err
	}
	var bestID string
	err = r.db.Pool().QueryRow(ctx, `
		select j.company_id::text
		from linear_job.jobtrace_jobs j
		where j.company_id = any($1::uuid[])
		  and not j.hidden
		  and j.status = 'active'
		  and j.is_canonical
		  and (j.owner_profile_id is null or j.owner_profile_id = $2::uuid)
		group by j.company_id
		order by count(*) desc
		limit 1`, ids, pid).Scan(&bestID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, []catalogMatchCompanyRole{}, nil
	}
	if err != nil {
		return nil, nil, err
	}
	return r.loadCatalogCompanySummary(ctx, pid, bestID, "", true)
}

func (r *Repository) MatchCatalogPosting(ctx context.Context, profileID string, q catalogMatchQuery) (catalogMatchResponse, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return catalogMatchMiss(false), err
	}
	resp := catalogMatchMiss(false)

	if q.ApplyURL != "" || q.CanonApplyURL != "" {
		if job, err := r.matchCatalogByURL(ctx, pid, q.ApplyURL, q.CanonApplyURL); err != nil {
			return catalogMatchMiss(true), err
		} else if job != nil {
			resp.Matched, resp.Confidence, resp.MatchedBy, resp.Job = true, "exact", "applyUrl", job
		}
	}
	if !resp.Matched && (q.URL != "" || q.CanonicalURL != "") {
		if job, err := r.matchCatalogByURL(ctx, pid, q.URL, q.CanonicalURL); err != nil {
			return catalogMatchMiss(true), err
		} else if job != nil {
			resp.Matched, resp.Confidence, resp.MatchedBy, resp.Job = true, "exact", "url", job
		}
	}
	if !resp.Matched {
		if job, err := r.matchCatalogByATSID(ctx, pid, q); err != nil {
			return catalogMatchMiss(true), err
		} else if job != nil {
			resp.Matched, resp.Confidence, resp.MatchedBy, resp.Job = true, "exact", "atsId", job
		}
	}
	if !resp.Matched {
		if job, err := r.matchCatalogByFingerprint(ctx, pid, q); err != nil {
			return catalogMatchMiss(true), err
		} else if job != nil {
			resp.Matched, resp.Confidence, resp.MatchedBy, resp.Job = true, "strong", "fingerprint", job
		}
	}
	if !resp.Matched {
		if candidates, err := r.matchCatalogByTitle(ctx, pid, q); err != nil {
			return catalogMatchMiss(true), err
		} else if len(candidates) > 0 {
			first := candidates[0]
			resp.Matched, resp.Confidence, resp.MatchedBy = true, "possible", "title"
			resp.Job = &first
			resp.Candidates = candidates
		}
	}

	if resp.Job != nil {
		comp, roles, err := r.loadCatalogCompanySummary(ctx, pid, resp.Job.CompanyID, resp.Job.ID, false)
		if err != nil {
			return catalogMatchMiss(true), err
		}
		resp.Company = comp
		resp.CompanyRoles = roles
		return resp, nil
	}
	if q.Company != "" {
		comp, roles, err := r.loadBestNamedCatalogCompany(ctx, pid, q.Company)
		if err != nil {
			return catalogMatchMiss(true), err
		}
		resp.Company = comp
		resp.CompanyRoles = roles
	}
	return resp, nil
}
