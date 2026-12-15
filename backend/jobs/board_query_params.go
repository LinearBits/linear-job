package jobs

import (
	"context"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func countJobtraceParams(f JobFilter) postgres.CountJobtraceJobsParams {
	locPattern, locCountry, locCountryExact := locationFilterContext(f.Location)
	locCountry = firstNonBlank(locCountry, f.locationCountry)
	return postgres.CountJobtraceJobsParams{
		Column1:                f.Status,
		Column2:                f.Company,
		Column3:                f.Remote,
		Column4:                f.Q,
		Column5:                f.Source,
		Column6:                locPattern,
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
		Column34:               f.includeRemoteFor(locCountry),
		Column35:               locCountry,
		Column36:               locCountryExact,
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
