package jobs

import (
	"context"
	"log/slog"
)

// attachPostedPay adds the pay range as the employer stated it (comp_min/max
// in comp_unit) and contract_type subtype to page rows in one indexed query.
func (r *Repository) attachPostedPay(ctx context.Context, jobs []*JobSummary) {
	if r == nil || r.db == nil || len(jobs) == 0 {
		return
	}
	ids := make([]string, 0, len(jobs))
	byID := make(map[string]*JobSummary, len(jobs))
	for _, job := range jobs {
		if job == nil || job.ID == "" {
			continue
		}
		ids = append(ids, job.ID)
		byID[job.ID] = job
	}
	if len(ids) == 0 {
		return
	}
	rows, err := r.db.Pool().Query(ctx, `
		select id::text, comp_min, comp_max, comp_unit, contract_type
		from jobs.jobtrace_jobs
		where id = any($1::uuid[])
		  and (
		    (coalesce(comp_unit, '') <> '' and (comp_min is not null or comp_max is not null))
		    or coalesce(contract_type, '') <> ''
		  )`, ids)
	if err != nil {
		slog.WarnContext(ctx, "jobs: posted pay lookup", "err", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var (
			id           string
			min, max     *int32
			unit         string
			contractType string
		)
		if err := rows.Scan(&id, &min, &max, &unit, &contractType); err != nil {
			slog.WarnContext(ctx, "jobs: posted pay scan", "err", err)
			return
		}
		job := byID[id]
		if job == nil {
			continue
		}
		if unit != "" && (min != nil || max != nil) {
			job.CompUnit = unit
			if min != nil {
				value := int(*min)
				job.CompMin = &value
			}
			if max != nil {
				value := int(*max)
				job.CompMax = &value
			}
		}
		if contractType != "" {
			job.ContractType = contractType
		}
	}
	if err := rows.Err(); err != nil {
		slog.WarnContext(ctx, "jobs: posted pay rows", "err", err)
	}
}
