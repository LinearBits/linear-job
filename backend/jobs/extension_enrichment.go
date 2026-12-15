package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-job/jobs/policyrules"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// Expressions are internal SQL fragments, never request data. Preserve compound
// salary observations as a unit so currencies and pay periods cannot be mixed.
func extensionDetectionMergeSQL(old, incoming string) string {
	merge := func(a, b string) string {
		return `coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(` + b + `) f where f.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)), '{}'::jsonb) || coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(` + a + `) f where f.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)), '{}'::jsonb)`
	}
	oldInsights := `case when jsonb_typeof(` + old + `->'insights')='object' then ` + old + `->'insights' else '{}'::jsonb end`
	newInsights := `case when jsonb_typeof(` + incoming + `->'insights')='object' then ` + incoming + `->'insights' else '{}'::jsonb end`
	skills := func(value string) string {
		return `case when jsonb_typeof(` + value + `->'insights'->'skills')='array' then ` + value + `->'insights'->'skills' else '[]'::jsonb end`
	}
	mergedSkills := `coalesce((select jsonb_agg(value order by value) from (select distinct value from jsonb_array_elements((` + skills(old) + `) || (` + skills(incoming) + `)) where jsonb_typeof(value)='string' and length(value #>> '{}') between 1 and 80 order by value limit 64) skill), '[]'::jsonb)`
	return `(` + merge(old, incoming) + `) || jsonb_build_object('insights', (` + merge(oldInsights, newInsights) + `) || jsonb_build_object('skills',` + mergedSkills + `))`

}

func extensionEnrichmentBoardAllowed(id string) bool {
	for _, approved := range strings.Split(os.Getenv("JOBTRACE_EXTENSION_ENRICHMENT_COMPANY_IDS"), ",") {
		if id != "" && strings.TrimSpace(approved) == id {
			return true
		}
	}
	return false
}

func (r *Repository) enrichExtensionJobFields(ctx context.Context, pid pgtype.UUID, applicationID string, input ExtensionCaptureInput) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var jobID, owner pgtype.UUID
	var companyID, title, location, description string
	var detection []byte
	var hasComp bool
	err = tx.QueryRow(ctx, `select j.id,j.owner_profile_id,j.company_id::text,j.title,j.location,j.description,
 (j.comp_min is not null or j.comp_max is not null or j.salary_min is not null or j.salary_max is not null), a.detection_payload
 from linear_job.jobtrace_applications a join linear_job.jobtrace_jobs j on j.id=a.job_id
 where a.id=$1::uuid and a.profile_id=$2 for update of j`, applicationID, pid).Scan(&jobID, &owner, &companyID, &title, &location, &description, &hasComp, &detection)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	observation, _ := json.Marshal(map[string]any{
		"sourceUrl": input.SourceURL, "title": input.Title, "company": input.Company,
		"location": input.Location, "description": input.Description, "detection": input.DetectionPayload,
	})
	_, err = tx.Exec(ctx, `update linear_job.jobtrace_applications set capture_payload =
      jsonb_set(capture_payload, '{enrichmentObservations}',
        coalesce((select jsonb_agg(item order by ord) from (
          select item, ord from jsonb_array_elements(
            (case when jsonb_typeof(capture_payload->'enrichmentObservations')='array' then capture_payload->'enrichmentObservations' else '[]'::jsonb end)
            || jsonb_build_array(jsonb_build_object('observedAt',now(),'values',$3::jsonb))) with ordinality as entry(item,ord)
          order by ord desc limit 5
        ) recent),'[]'::jsonb))
      where id=$1::uuid and profile_id=$2 and coalesce($3::jsonb->>'sourceUrl','')<>'' and
      (capture_payload->'enrichmentObservations'->-1->'values') is distinct from $3::jsonb`, applicationID, pid, observation)
	if err != nil {
		return err
	}
	if !owner.Valid {
		// Only independently fetched data can enrich shared postings. An operator
		// must approve this exact board after reviewing source permissions.
		if extensionEnrichmentBoardAllowed(companyID) {
			_, err = tx.Exec(ctx, `update linear_job.jobtrace_companies set http_etag='',http_last_modified='',last_polled_at=null
    where id=$1::uuid and poll_enabled and ats_provider not in ('extension','manual')
    and last_polled_at is not null and (last_attempted_at is null or last_attempted_at < now()-interval '20 minutes')`, companyID)
			if err != nil {
				return err
			}
		}
		return tx.Commit(ctx)
	}
	if owner != pid {
		return nil
	}
	var meta struct {
		EmploymentType string `json:"employmentType"`
		DatePosted     string `json:"datePosted"`
		Insights       struct {
			Workplace       string   `json:"workplaceType"`
			EmploymentTypes []string `json:"employmentTypes"`
			Seniority       string   `json:"seniority"`
			Skills          []string `json:"skills"`
			Salary          struct {
				Min, Max, Value float64
				Currency        string
				Unit            string
				Period          string
			} `json:"salary"`
		} `json:"insights"`
	}
	_ = json.Unmarshal(detection, &meta)
	workMode := ingest.DeriveWorkMode(meta.Insights.Workplace, false, location, title, description)
	employmentType := ingest.DeriveEmploymentType(firstNonEmpty(meta.EmploymentType, strings.Join(meta.Insights.EmploymentTypes, " ")), title, description)
	seniority := ingest.DeriveSeniority(title, meta.Insights.Seniority)
	skills := SkillsForJob(title, "", description, meta.Insights.Skills)
	if skills == nil {
		skills = []string{}
	}
	sponsorship, sponsorshipDetails := ingest.ExtractSponsorshipDetails(title, description, nil)
	restrictions := policyrules.RequirementCodes(title + "\n" + description)
	if restrictions == nil {
		restrictions = []string{}
	}
	var postedAt *time.Time
	for _, layout := range []string{time.RFC3339, "2006-01-02"} {
		if parsed, e := time.Parse(layout, meta.DatePosted); e == nil && !parsed.After(time.Now()) {
			postedAt = &parsed
			break
		}
	}
	_, err = tx.Exec(ctx, `update linear_job.jobtrace_jobs set
 work_mode=case when work_mode='' then $2 else work_mode end,
 employment_type=case when employment_type='' then $3 else employment_type end,
 seniority=case when seniority='' then $4 else seniority end,
 sponsorship=coalesce(sponsorship,$5),
 sponsorship_details=case when sponsorship_details='' then $6 else sponsorship_details end,
 posted_at=coalesce(posted_at,$7),
 skills=(select coalesce(array_agg(distinct skill order by skill),'{}'::text[]) from unnest(skills || $9::text[]) as skill where trim(skill)<>''),
 remote=remote or (work_mode='' and $2='remote'),
 work_restrictions=case when cardinality(work_restrictions)=0 then $10::text[] else work_restrictions end
 where id=$1 and owner_profile_id=$8`, jobID, workMode, employmentType, seniority, sponsorship, sponsorshipDetails, postedAt, pid, skills, restrictions)
	if err != nil {
		return err
	}
	if !hasComp {
		comp, ok := ingest.ParseCompRange(title+"\n"+description, "extension")
		salary := meta.Insights.Salary
		if salary.Min == 0 && salary.Max == 0 {
			salary.Min = salary.Value
			salary.Max = salary.Value
		}
		currency := strings.ToUpper(strings.TrimSpace(salary.Currency))
		validCurrency := len(currency) == 3
		for _, c := range currency {
			validCurrency = validCurrency && c >= 'A' && c <= 'Z'
		}
		unit := strings.ToLower(firstNonEmpty(salary.Unit, salary.Period))
		annualFactor := map[string]float64{"hour": 2080, "day": 260, "week": 52, "fortnight": 26, "month": 12, "year": 1}[unit]
		validUnit := annualFactor > 0
		if validCurrency && validUnit && salary.Min >= 0 && salary.Max >= 0 && salary.Min*annualFactor < 2147483647 && salary.Max*annualFactor < 2147483647 && (salary.Min > 0 || salary.Max > 0) && (salary.Max == 0 || salary.Min <= salary.Max) {
			comp = ingest.CompRange{Min: int(salary.Min), Max: int(salary.Max), Currency: currency, Unit: unit, Source: "extension"}
			ok = true
		}
		if ok {
			err = r.db.Q.WithTx(tx).SetJobtraceJobComp(ctx, postgres.SetJobtraceJobCompParams{
				ID: jobID, CompMin: pgtype.Int4{Int32: int32(comp.Min), Valid: comp.Min > 0}, CompMax: pgtype.Int4{Int32: int32(comp.Max), Valid: comp.Max > 0}, CompCurrency: comp.Currency, CompUnit: comp.Unit, CompSource: "extension",
			})
			if err != nil {
				return err
			}
		}
	}
	return tx.Commit(ctx)
}
