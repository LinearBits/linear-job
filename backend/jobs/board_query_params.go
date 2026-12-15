package jobs

import (
	"context"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

type boardFilter struct {
	JobFilter
	pattern, country string
	countryExact     bool
}

func normalizedBoardFilter(f JobFilter) boardFilter {
	f.normalizeRemoteScope()
	pattern, country, exact := locationFilterContext(f.Location)
	return boardFilter{JobFilter: f, pattern: pattern, country: firstNonBlank(country, f.locationCountry), countryExact: exact}
}

func countJobtraceParams(f JobFilter) postgres.CountJobtraceJobsParams {
	return normalizedBoardFilter(f).params()
}

func (f boardFilter) params() postgres.CountJobtraceJobsParams {
	return postgres.CountJobtraceJobsParams{
		Column1:                f.Status,
		Column2:                f.Company,
		Column3:                f.Remote,
		Column4:                f.Q,
		Column5:                f.Source,
		Column6:                f.pattern,
		Column7:                f.Department,
		Column8:                f.ChangedWithinDays,
		Column9:                f.GhostRisk,
		Column10:               f.ResumeID,
		Column11:               f.MatchFloor,
		Column12:               nonNilSlice(f.Skills),
		Column13:               f.Lat,
		Column14:               f.Lng,
		Column15:               f.RadiusKm,
		Column16:               f.Country,
		Column17:               f.WorkMode,
		Column18:               f.EmploymentType,
		Column19:               f.Seniority,
		Column20:               f.SalaryMin,
		Column21:               f.SalaryMax,
		Column22:               f.SalaryCurrency,
		Column23:               f.Sponsorship,
		Column24:               nonNilSlice(f.Benefits),
		Column25:               f.Industry,
		Column26:               f.CompanySize,
		Column27:               f.ApplicationChannel,
		Column28:               f.effectivePostedWithinParam(),
		Column29:               nonNilSlice(f.ExcludedCompanies),
		Column30:               nonNilSlice(f.ExcludedSkills),
		Column31:               nonNilSlice(f.Roles),
		Column32:               mutedByParam(f.MutedBy),
		Column33:               mutedByParam(firstNonEmpty(f.ViewerProfileID, f.MutedBy)),
		Column34:               f.includeRemoteFor(f.country),
		Column35:               f.country,
		Column36:               f.countryExact,
		Column37:               qSkillParam(f.Q),
		ContractTypes:          nonNilSlice(f.ContractTypes),
		PayUnit:                f.PayUnit,
		QSynonyms:              titleSynonymQuery(f.Q),
		ExcludeClearance:       f.ExcludeClearance,
		ExcludeCitizenship:     f.ExcludeCitizenship,
		CitizenshipBarred:      nonNilSlice(f.CitizenshipBarred),
		CitizenOfCountries:     nonNilSlice(f.CitizenOfCountries),
		PayDisclosed:           f.PayDisclosed,
		ApplyableOnly:          f.ApplyableOnly,
		SponsorshipOkCountries: nonNilSlice(f.SponsorshipOKCountries),
	}
}

// List inserts sort, limit and offset after column nine. Every predicate
// comes from the count parameters also used by the facet queries.
func boardListParams(base postgres.CountJobtraceJobsParams, f JobFilter) postgres.ListJobtraceJobsParams {
	return postgres.ListJobtraceJobsParams{
		Column1:                base.Column1,
		Column2:                base.Column2,
		Column3:                base.Column3,
		Column4:                base.Column4,
		Column5:                base.Column5,
		Column6:                base.Column6,
		Column7:                base.Column7,
		Column8:                base.Column8,
		Column9:                base.Column9,
		Column10:               f.Sort,
		Limit:                  f.Limit,
		Offset:                 f.Offset,
		Column13:               base.Column10,
		Column14:               base.Column11,
		Column15:               base.Column12,
		Column16:               base.Column13,
		Column17:               base.Column14,
		Column18:               base.Column15,
		Column19:               base.Column16,
		Column20:               base.Column17,
		Column21:               base.Column18,
		Column22:               base.Column19,
		Column23:               base.Column20,
		Column24:               base.Column21,
		Column25:               base.Column22,
		Column26:               base.Column23,
		Column27:               base.Column24,
		Column28:               base.Column25,
		Column29:               base.Column26,
		Column30:               base.Column27,
		Column31:               base.Column28,
		Column32:               base.Column29,
		Column33:               base.Column30,
		Column34:               base.Column31,
		Column35:               base.Column32,
		Column36:               base.Column33,
		Column37:               base.Column34,
		Column38:               base.Column35,
		Column39:               base.Column36,
		Column40:               base.Column37,
		QSynonyms:              base.QSynonyms,
		ContractTypes:          base.ContractTypes,
		PayUnit:                base.PayUnit,
		ExcludeClearance:       base.ExcludeClearance,
		ExcludeCitizenship:     base.ExcludeCitizenship,
		CitizenshipBarred:      base.CitizenshipBarred,
		CitizenOfCountries:     base.CitizenOfCountries,
		PayDisclosed:           base.PayDisclosed,
		ApplyableOnly:          base.ApplyableOnly,
		SponsorshipOkCountries: base.SponsorshipOkCountries,
		AfterKey:               nonNilSlice(f.AfterKey),
		PriorityAlertSources:   nonNilSlice(f.priorityAlertSources),
	}
}

// loadPayTransparencyFacet counts disclosed and undisclosed pay under every
// filter but the pay-disclosed one.
func (r *Repository) loadPayTransparencyFacet(ctx context.Context, base postgres.CountJobtraceJobsParams) ([]string, map[string]int, error) {
	return loadFacetDimension(
		ctx, base,
		func(p *postgres.CountJobtraceJobsParams) { p.PayDisclosed = false },
		r.db.Q.FacetCountJobtracePayTransparency,
		func(row postgres.FacetCountJobtracePayTransparencyRow) (string, int64) {
			return row.Value, row.Count
		},
	)
}

// decorateBoardRows fills the per-row fields this phase added (scorer
// version, country, pay transparency) and returns the page's next cursor.
func decorateBoardRows(f JobFilter, jobs []JobSummary, rows []postgres.ListJobtraceJobsRow) string {
	for i := range jobs {
		if i >= len(rows) {
			break
		}
		if jobs[i].MatchScore != nil {
			jobs[i].MatchScorerVersion = rows[i].MatchScorerVersion
		}
		jobs[i].Country = rows[i].Country
		jobs[i].PayTransparency = payTransparencyFlag(jobs[i])
	}
	if len(rows) == 0 {
		return ""
	}
	return nextBoardCursor(f, len(rows), rows[len(rows)-1].SortKey)
}

// normalizeRemoteScope reads the remote scope a location or includeRemote
// asks for into Remote and WorkMode: "Remote", "Remote, US", "Remote - EMEA"
// ask for remote roles there; includeRemote=false keeps on-site ones. It is
// idempotent, so a board cursor's fingerprint (taken after it) matches
// whether the filter was normalized yet or not.
func (f *JobFilter) normalizeRemoteScope() {
	if locationAsksRemoteOnly(f.Location) {
		f.Remote = "true"
		f.WorkMode = "remote"
	} else if f.IncludeRemote != nil && !*f.IncludeRemote && f.Remote == "" && f.WorkMode == "" {
		f.Remote = "false"
	}
}
