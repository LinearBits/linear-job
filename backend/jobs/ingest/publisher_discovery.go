package ingest

import (
	"context"
	"encoding/json"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/roles"
)

func publishersToDiscover(jobs []CompanyJob) []CompanyJob {
	seen := map[string]bool{}
	var out []CompanyJob
	settings := CurrentSettings()
	for _, job := range jobs {
		name := strings.Join(strings.Fields(job.CompanyName), " ")
		key := strings.ToLower(name)
		if key == "" || key == "unknown" || key == "employer" || len(name) > 300 || seen[key] {
			continue
		}
		if _, known := ParseATSBoardURL(job.Job.ApplyURL); known {
			continue
		}
		if ITOnly() && !settings.KeepsCategory(roles.Classify(job.Job.Title, job.Job.Department)) {
			continue
		}
		if len(filterMarket([]RawJob{job.Job})) == 0 {
			continue
		}
		seen[key] = true
		job.CompanyName = name
		out = append(out, job)
	}
	return out
}

func enqueuePublisherDiscovery(ctx context.Context, db *database.DB, source string, jobs []CompanyJob) error {
	type sighting struct {
		Name string `json:"name"`
		URL  string `json:"url"`
	}
	var sightings []sighting
	for _, job := range publishersToDiscover(jobs) {
		sightings = append(sightings, sighting{Name: job.CompanyName, URL: job.Job.ApplyURL})
	}
	if len(sightings) == 0 {
		return nil
	}
	payload, err := json.Marshal(sightings)
	if err != nil {
		return err
	}
	// Rotate the bounded write batch: repeatedly seeing the first publishers must
	// not starve companies later in the feed. Never reset operator decisions.
	_, err = db.Pool().Exec(ctx, `with candidates as (
 select i.name,i.url from jsonb_to_recordset($1::jsonb) as i(name text,url text)
 left join linear_job.jobtrace_company_discovery d on d.company_key=lower(i.name)
 left join linear_job.jobtrace_discovery_observations o on o.discovery_id=d.id and o.source=$2
 order by o.last_seen_at nulls first,lower(i.name) limit $3
), publishers as (
 insert into linear_job.jobtrace_company_discovery(company_key,company_name)
 select lower(name),name from candidates
 on conflict(company_key) do update set updated_at=now()
 returning id,company_key
)
insert into linear_job.jobtrace_discovery_observations(discovery_id,source,sample_url)
select p.id,$2,c.url from publishers p join candidates c on lower(c.name)=p.company_key
on conflict(discovery_id,source) do update set last_seen_at=now(),sample_url=excluded.sample_url`, payload, source, discoverPerPass)
	return err
}
