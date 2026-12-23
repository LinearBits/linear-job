package jobs

import (
	"context"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type applicationLeadDefaultsStore interface {
	fillApplicationLeadDefaults(ctx context.Context, id, profileID string, d applicationLeadDefaults) error
}

// fillApplicationLeadDefaults sets each inferred value only where the
// application has none yet; unknown values are skipped.
func (r *Repository) fillApplicationLeadDefaults(ctx context.Context, id, profileID string, d applicationLeadDefaults) error {
	aid, err := database.ParseUUID(id)
	if err != nil {
		return err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	allowed := func(v string, set map[string]bool) string {
		if set[v] {
			return v
		}
		return ""
	}
	currency := strings.ToUpper(strings.TrimSpace(d.CompCurrency))
	if !payCurrencies[currency] {
		currency = ""
	}
	validComp := func(v *int) *int {
		if v == nil || *v < 0 || *v > maxSalaryValue {
			return nil
		}
		return v
	}
	_, err = r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_applications
   set employment_type = case when employment_type = '' then $3 else employment_type end,
       contract_type   = case when contract_type = '' then $4 else contract_type end,
       work_mode       = case when work_mode = '' then $5 else work_mode end,
       comp_min        = coalesce(comp_min, $6::int),
       comp_max        = coalesce(comp_max, $7::int),
       comp_currency   = case when comp_currency = '' then $8 else comp_currency end,
       comp_unit       = case when comp_unit = '' then $9 else comp_unit end,
       lead_source     = case when lead_source = '' then $10 else lead_source end
 where id = $1::uuid and profile_id = $2::uuid`,
		aid, pid,
		allowed(d.EmploymentType, applicationEmploymentTypes),
		allowed(d.ContractType, applicationContractTypes),
		allowed(d.WorkMode, applicationWorkModes),
		validComp(d.CompMin), validComp(d.CompMax), currency,
		allowed(d.CompUnit, applicationCompUnits),
		allowed(d.LeadSource, applicationLeadSources),
	)
	return err
}
