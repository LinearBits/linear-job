package jobs

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/sync/errgroup"
)

func (r *Repository) ListJobs(ctx context.Context, f JobFilter) (JobsPage, error) {
	page, err := r.listJobs(ctx, f)
	if ctx.Err() != nil || !catalogSharedMemoryError(err) {
		return page, err
	}
	// Parallel PostgreSQL plans can exhaust a container's /dev/shm even when
	// disk and ordinary memory are available. Retry once without parallel workers.
	release, err := r.db.AcquirePinSlot(ctx)
	if err != nil {
		return JobsPage{}, err
	}
	defer release()
	tx, err := r.db.Pool().BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return JobsPage{}, err
	}
	defer func() {
		rollbackCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = tx.Rollback(rollbackCtx)
	}()
	if _, err = tx.Exec(ctx, "set local max_parallel_workers_per_gather = 0"); err != nil {
		return JobsPage{}, err
	}
	scopedDB := database.NewDB(r.db.Pool())
	scopedDB.Q = r.db.Q.WithTx(tx)
	scoped := &Repository{db: scopedDB, serialCatalog: true, catalogTx: tx}
	page, err = scoped.listJobs(ctx, f)
	if err != nil {
		return JobsPage{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return JobsPage{}, err
	}
	return page, nil
}

func catalogSharedMemoryError(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "53100" && strings.Contains(pgErr.Message, "shared memory")
}

func (r *Repository) listJobs(ctx context.Context, f JobFilter) (JobsPage, error) {
	var seenAfter pgtype.Timestamptz
	var seenAfterID pgtype.UUID
	var priorityAlertSearchID pgtype.UUID
	var prioritySeenBefore pgtype.Timestamptz
	if f.priorityAlertSearchID != "" {
		var err error
		priorityAlertSearchID, err = database.ParseUUID(f.priorityAlertSearchID)
		if err != nil {
			return JobsPage{}, err
		}
		prioritySeenBefore = pgtype.Timestamptz{Time: f.prioritySeenBefore, Valid: true}
	}
	if f.SeenAfter != nil {
		seenAfter = pgtype.Timestamptz{Time: *f.SeenAfter, Valid: true}
		f.SkipAggregates = true
		if f.SeenAfterID != "" {
			var err error
			seenAfterID, err = database.ParseUUID(f.SeenAfterID)
			if err != nil {
				return JobsPage{}, err
			}
		}
	}
	// "Remote", "Remote, US", "Remote - EMEA" ask for remote roles there; the
	// list, count and facets below all read this one adjusted filter.
	if locationAsksRemoteOnly(f.Location) {
		f.Remote = "true"
		f.WorkMode = "remote"
	} else if f.IncludeRemote != nil && !*f.IncludeRemote && f.Remote == "" && f.WorkMode == "" {
		f.Remote = "false"
	}
	// List, count, and (on first page) facets share the same filters and are
	// independent — run them concurrently so wall time is ~one query, not ~12.
	var (
		rows   []postgres.ListJobtraceJobsRow
		total  int64
		facets *JobFacets
	)
	locPattern, locCountry, locCountryExact := locationFilterContext(f.Location)
	if locCountry == "" && locPattern != "" && f.IncludeRemote != nil && *f.IncludeRemote && f.effectiveIncludeRemote() && !locationNamesWorldRegion(f.Location) {
		locCountry = f.Country
		if locCountry == "" {
			var err error
			locCountry, err = r.unambiguousCatalogLocationCountry(ctx, locPattern)
			if err != nil {
				return JobsPage{}, err
			}
		}
		f.locationCountry = locCountry
	}
	viewerID := mutedByParam(firstNonEmpty(f.ViewerProfileID, f.MutedBy))
	includeRemote := f.includeRemoteFor(locCountry)

	g, gctx := errgroup.WithContext(ctx)
	if r.serialCatalog {
		g.SetLimit(1)
	} else {
		g.SetLimit(4)
	}
	g.Go(func() error {
		var err error
		rows, err = r.db.Q.ListJobtraceJobs(gctx, postgres.ListJobtraceJobsParams{
			SeenAfter:   seenAfter,
			SeenAfterID: seenAfterID,
			Column1:     f.Status,
			Column2:     f.Company,
			Column3:     f.Remote,
			Column4:     f.Q,
			Column5:     f.Source,
			Column6:     locPattern,
			Column7:     f.Department,
			Column8:     f.ChangedWithinDays,
			Column9:     f.GhostRisk,
			Column10:    f.Sort,
			Limit:       f.Limit,
			Offset:      f.Offset,
			Column13:    f.ResumeID,
			Column14:    f.MatchFloor,
			Column15:    nonNilSlice(f.Skills),
			Column16:    f.Lat,
			Column17:    f.Lng,
			Column18:    f.RadiusKm,
			Column19:    f.Country,
			Column20:    f.WorkMode,
			Column21:    f.EmploymentType,
			Column22:    f.Seniority,
			Column23:    f.SalaryMin,
			Column24:    f.SalaryMax,
			Column25:    f.SalaryCurrency,
			Column26:    f.Sponsorship,
			Column27:    nonNilSlice(f.Benefits),
			Column28:    f.Industry,
			Column29:    f.CompanySize,
			Column30:    f.ApplicationChannel,
			Column31:    f.effectivePostedWithinParam(),
			Column32:    nonNilSlice(f.ExcludedCompanies),
			Column33:    nonNilSlice(f.ExcludedSkills),
			Column34:    nonNilSlice(f.Roles),
			Column35:    mutedByParam(f.MutedBy),
			Column36:    viewerID,
			Column37:    includeRemote,
			Column38:    locCountry,
			Column39:    locCountryExact,
			Column40:    qSkillParam(f.Q),

			PriorityAlertSearchID: priorityAlertSearchID,
			PriorityAlertSources:  nonNilSlice(f.priorityAlertSources),
			PrioritySeenBefore:    prioritySeenBefore,
			ContractTypes:         nonNilSlice(f.ContractTypes),
			PayUnit:               f.PayUnit,
		})
		return err
	})
	// The count's filters must stay identical to the list's or the page total
	// disagrees with the rows; its params are numbered differently only because
	// it has no sort/limit/offset.
	var roleCounts map[string]int
	if !f.SkipAggregates {
		g.Go(func() error {
			var err error
			total, err = r.db.Q.CountJobtraceJobs(gctx, countJobtraceParams(f))
			return err
		})
	}
	if !f.SkipAggregates && !f.CountOnly {
		// Role counts and facets only decorate the filters: a slow or failed
		// tally leaves them out (the board shows plain filters) instead of
		// failing the page of results the seeker asked for.
		g.Go(func() error {
			counts, err := r.countJobRoles(gctx, f)
			if err != nil {
				if catalogSharedMemoryError(err) {
					return err
				}
				logDroppedAggregate(gctx, "role counts", err)
				return nil
			}
			roleCounts = counts
			return nil
		})
	}
	if f.Offset == 0 && !f.SkipAggregates && !f.CountOnly {
		g.Go(func() error {
			loaded, err := r.listJobFacets(gctx, f)
			if err != nil {
				if catalogSharedMemoryError(err) {
					return err
				}
				logDroppedAggregate(gctx, "facets", err)
				return nil
			}
			facets = &loaded
			return nil
		})
	}
	if err := g.Wait(); err != nil {
		return JobsPage{}, err
	}
	if f.SkipAggregates {
		// Internal scans only need to know whether another page might exist.
		total = int64(f.Offset) + int64(len(rows))
		if len(rows) == int(f.Limit) {
			total++
		}
	}
	jobs := make([]JobSummary, len(rows))
	for i, row := range rows {
		jobs[i] = jobSummaryFromListRow(row)
	}
	if !priorityAlertSearchID.Valid {
		refs := make([]*JobSummary, len(jobs))
		for i := range jobs {
			refs[i] = &jobs[i]
		}
		r.attachPostedPay(ctx, refs)
		r.attachTopSources(ctx, refs)
	}
	return JobsPage{
		Jobs:       jobs,
		Total:      total,
		Limit:      int(f.Limit),
		Offset:     int(f.Offset),
		Facets:     facets,
		RoleCounts: roleCounts,
	}, nil
}

// logDroppedAggregate notes a board aggregate left off a page. When the page
// itself was canceled (the list or count failed) there is nothing to add.
func logDroppedAggregate(ctx context.Context, what string, err error) {
	if ctx.Err() != nil {
		return
	}
	slog.Warn("jobs board: aggregate dropped", "aggregate", what, "error", err)
}

// countJobRoles tallies visible jobs per IT role category under every filter
// but the role filter itself, so each role chip stays switchable.
func (r *Repository) countJobRoles(ctx context.Context, f JobFilter) (map[string]int, error) {
	_, counts, err := loadFacetDimension(
		ctx, countJobtraceParams(f),
		func(p *postgres.CountJobtraceJobsParams) { p.Column31 = nil },
		r.db.Q.FacetCountJobtraceRoleCategories,
		func(row postgres.FacetCountJobtraceRoleCategoriesRow) (string, int64) {
			return row.Value, row.Count
		},
	)
	if err != nil {
		return nil, fmt.Errorf("count job roles: %w", err)
	}
	return counts, nil
}

// mutedByParam passes the viewer to the mute exclusion only when it is a uuid:
// the SQL casts it, so anything else would fail the whole board query.
func mutedByParam(profileID string) string {
	if _, ok := database.ResourceUUID(profileID); !ok {
		return ""
	}
	return profileID
}

func countJobtraceParams(f JobFilter) postgres.CountJobtraceJobsParams {
	locPattern, locCountry, locCountryExact := locationFilterContext(f.Location)
	locCountry = firstNonBlank(locCountry, f.locationCountry)
	return postgres.CountJobtraceJobsParams{
		Column1:       f.Status,
		Column2:       f.Company,
		Column3:       f.Remote,
		Column4:       f.Q,
		Column5:       f.Source,
		Column6:       locPattern,
		Column7:       f.Department,
		Column8:       f.ChangedWithinDays,
		Column9:       f.GhostRisk,
		Column10:      f.ResumeID,
		Column11:      f.MatchFloor,
		Column12:      nonNilSlice(f.Skills),
		Column13:      f.Lat,
		Column14:      f.Lng,
		Column15:      f.RadiusKm,
		Column16:      f.Country,
		Column17:      f.WorkMode,
		Column18:      f.EmploymentType,
		Column19:      f.Seniority,
		Column20:      f.SalaryMin,
		Column21:      f.SalaryMax,
		Column22:      f.SalaryCurrency,
		Column23:      f.Sponsorship,
		Column24:      nonNilSlice(f.Benefits),
		Column25:      f.Industry,
		Column26:      f.CompanySize,
		Column27:      f.ApplicationChannel,
		Column28:      f.effectivePostedWithinParam(),
		Column29:      nonNilSlice(f.ExcludedCompanies),
		Column30:      nonNilSlice(f.ExcludedSkills),
		Column31:      nonNilSlice(f.Roles),
		Column32:      mutedByParam(f.MutedBy),
		Column33:      mutedByParam(firstNonEmpty(f.ViewerProfileID, f.MutedBy)),
		Column34:      f.includeRemoteFor(locCountry),
		Column35:      locCountry,
		Column36:      locCountryExact,
		Column37:      qSkillParam(f.Q),
		ContractTypes: nonNilSlice(f.ContractTypes),
		PayUnit:       f.PayUnit,
	}
}

func (r *Repository) unambiguousCatalogLocationCountry(ctx context.Context, pattern string) (string, error) {
	var country string
	var conn interface {
		QueryRow(context.Context, string, ...any) pgx.Row
	} = r.db.Pool()
	if r.catalogTx != nil {
		conn = r.catalogTx
	}
	err := conn.QueryRow(ctx, `
select case when count(*) = 1 then min(country) else '' end
from (
  select distinct country from linear_job.jobtrace_jobs
  where country <> '' and status = 'active' and is_canonical and not hidden and owner_profile_id is null
    and work_mode <> 'remote' and not remote and location ~* $1
  limit 2
) places`, pattern).Scan(&country)
	return country, err
}

// qSkillParam is the board query's canonical skill token when the search
// text names a known skill ("golang" → "go", "C#" → "c#"), else "". The SQL
// matches it against the skills column and keeps symbol skills out of the
// word search, which would shrink "C#" to "c".
func qSkillParam(q string) string {
	if strings.TrimSpace(q) == "" {
		return ""
	}
	if token := normalizeSkillToken(q); skillLexicon[token] {
		return token
	}
	return ""
}

func facetValuesAndCounts(rows []struct {
	Value string
	Count int64
}) (values []string, counts map[string]int) {
	values = make([]string, 0, len(rows))
	counts = make(map[string]int, len(rows))
	for _, row := range rows {
		if row.Value == "" {
			continue
		}
		values = append(values, row.Value)
		counts[row.Value] = int(row.Count)
	}
	sort.Strings(values)
	return values, counts
}

// maxDepartmentFacets bounds the department facet list sent with a page.
const maxDepartmentFacets = 150

// topFacetValues keeps the limit values with the most postings (ties by name),
// always keeping keep when it is present, and returns them sorted by name.
func topFacetValues(values []string, counts map[string]int, limit int, keep string) ([]string, map[string]int) {
	if len(values) <= limit {
		return values, counts
	}
	ranked := append([]string(nil), values...)
	sort.SliceStable(ranked, func(i, j int) bool {
		if counts[ranked[i]] != counts[ranked[j]] {
			return counts[ranked[i]] > counts[ranked[j]]
		}
		return ranked[i] < ranked[j]
	})
	kept := ranked[:limit]
	keep = strings.TrimSpace(keep)
	if keep != "" {
		found := false
		for _, v := range kept {
			if strings.EqualFold(strings.TrimSpace(v), keep) {
				found = true
				break
			}
		}
		if !found {
			for _, v := range ranked[limit:] {
				if strings.EqualFold(strings.TrimSpace(v), keep) {
					kept = append(kept, v)
					break
				}
			}
		}
	}
	outCounts := make(map[string]int, len(kept))
	for _, v := range kept {
		outCounts[v] = counts[v]
	}
	out := append([]string(nil), kept...)
	sort.Strings(out)
	return out, outCounts
}

func loadFacetDimension[P any, R any](
	ctx context.Context,
	base postgres.CountJobtraceJobsParams,
	clear func(*postgres.CountJobtraceJobsParams),
	query func(context.Context, P) ([]R, error),
	project func(R) (string, int64),
) (values []string, counts map[string]int, err error) {
	p := base
	clear(&p)
	arg, err := facetCountParams[P](p)
	if err != nil {
		return nil, nil, err
	}
	rows, err := query(ctx, arg)
	if err != nil {
		return nil, nil, err
	}
	projected := make([]struct {
		Value string
		Count int64
	}, len(rows))
	for i, row := range rows {
		projected[i].Value, projected[i].Count = project(row)
	}
	values, counts = facetValuesAndCounts(projected)
	return values, counts, nil
}

func (r *Repository) listJobFacets(ctx context.Context, f JobFilter) (JobFacets, error) {
	base := countJobtraceParams(f)
	project := func(value string, count int64) (string, int64) { return value, count }

	type dimResult struct {
		values []string
		counts map[string]int
	}
	var (
		sources, departments, workModes, employmentTypes, contractTypes dimResult
		seniorities, salaryCurrencies, benefits, industries             dimResult
		companySizes, applicationChannels                               dimResult
	)

	g, gctx := errgroup.WithContext(ctx)
	if r.serialCatalog {
		g.SetLimit(1)
	} else {
		g.SetLimit(4)
	}
	g.Go(func() error {
		var err error
		sources.values, sources.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column5 = "" },
			r.db.Q.FacetCountJobtraceSources,
			func(row postgres.FacetCountJobtraceSourcesRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: sources: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		departments.values, departments.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column7 = "" },
			r.db.Q.FacetCountJobtraceDepartments,
			func(row postgres.FacetCountJobtraceDepartmentsRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: departments: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		workModes.values, workModes.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column17 = "" },
			r.db.Q.FacetCountJobtraceWorkModes,
			func(row postgres.FacetCountJobtraceWorkModesRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: work modes: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		employmentTypes.values, employmentTypes.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column18 = "" },
			r.db.Q.FacetCountJobtraceEmploymentTypes,
			func(row postgres.FacetCountJobtraceEmploymentTypesRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: employment types: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		contractTypes.values, contractTypes.counts, err = r.loadContractTypeFacet(gctx, base)
		if err != nil {
			return fmt.Errorf("list job facets: contract types: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		seniorities.values, seniorities.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column19 = "" },
			r.db.Q.FacetCountJobtraceSeniorities,
			func(row postgres.FacetCountJobtraceSenioritiesRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: seniorities: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		salaryCurrencies.values, salaryCurrencies.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column22 = "" },
			r.db.Q.FacetCountJobtraceSalaryCurrencies,
			func(row postgres.FacetCountJobtraceSalaryCurrenciesRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: salary currencies: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		benefits.values, benefits.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column24 = nil },
			r.db.Q.FacetCountJobtraceBenefits,
			func(row postgres.FacetCountJobtraceBenefitsRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: benefits: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		industries.values, industries.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column25 = "" },
			r.db.Q.FacetCountJobtraceIndustries,
			func(row postgres.FacetCountJobtraceIndustriesRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: industries: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		companySizes.values, companySizes.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column26 = "" },
			r.db.Q.FacetCountJobtraceCompanySizes,
			func(row postgres.FacetCountJobtraceCompanySizesRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: company sizes: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		var err error
		applicationChannels.values, applicationChannels.counts, err = loadFacetDimension(
			gctx, base,
			func(p *postgres.CountJobtraceJobsParams) { p.Column27 = "" },
			r.db.Q.FacetCountJobtraceApplicationChannels,
			func(row postgres.FacetCountJobtraceApplicationChannelsRow) (string, int64) {
				return project(row.Value, row.Count)
			},
		)
		if err != nil {
			return fmt.Errorf("list job facets: application channels: %w", err)
		}
		return nil
	})
	if err := g.Wait(); err != nil {
		return JobFacets{}, err
	}
	// Employers name departments freely ("3110 Support Engineers"), so the
	// catalog holds ~1,500 of them: listing every one sent ~80 KB with each
	// first page for a list nobody scrolls. Keep the most common, plus the one
	// the filter already picked.
	departments.values, departments.counts = topFacetValues(
		departments.values, departments.counts, maxDepartmentFacets, f.Department)

	return JobFacets{
		Sources:             sources.values,
		Departments:         departments.values,
		WorkModes:           workModes.values,
		EmploymentTypes:     employmentTypes.values,
		ContractTypes:       contractTypes.values,
		Seniorities:         seniorities.values,
		SalaryCurrencies:    salaryCurrencies.values,
		Benefits:            benefits.values,
		Industries:          industries.values,
		CompanySizes:        companySizes.values,
		ApplicationChannels: applicationChannels.values,
		Counts: &JobFacetCounts{
			Sources:             sources.counts,
			Departments:         departments.counts,
			WorkModes:           workModes.counts,
			EmploymentTypes:     employmentTypes.counts,
			ContractTypes:       contractTypes.counts,
			Seniorities:         seniorities.counts,
			SalaryCurrencies:    salaryCurrencies.counts,
			Benefits:            benefits.counts,
			Industries:          industries.counts,
			CompanySizes:        companySizes.counts,
			ApplicationChannels: applicationChannels.counts,
		},
	}, nil
}
