package jobhub

import (
	"context"
	"net/url"
	"strings"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// CareerSearchHit is aliased in hub.go from jobcontract.CareerSearchHit.

var careerSearchLikeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// companyMatchSQL is written on lower(name) and lower(domain), the expressions
// that hold trigram indexes.
const companyMatchSQL = `(lower(c.name) LIKE lower(q.pat) ESCAPE '\' OR lower(c.domain) LIKE lower(q.pat) ESCAPE '\')`

// NOT MATERIALIZED lets the planner see the searched text itself.
const careerSearchSQL = `
WITH q AS NOT MATERIALIZED (
  SELECT websearch_to_tsquery('english', $2) AS tsq,
         $2::text AS raw,
         $3::text AS pat
),
hits AS (
  SELECT 'resume'::text AS kind,
         r.id::text AS id,
         r.title,
         COALESCE(NULLIF(r.original_filename, ''), 'Resume') AS subtitle,
         GREATEST(ts_rank(r.search_vector, q.tsq), similarity(r.title, q.raw) * 0.5)::float8 AS score
    FROM linear_job.resumes r, q
   WHERE r.owner_profile_id = $1
     AND r.deleted_at IS NULL
     AND (r.search_vector @@ q.tsq OR r.title % q.raw OR r.title ILIKE q.pat ESCAPE '\')

  UNION ALL

  SELECT 'job_application'::text,
         a.id::text,
         COALESCE(NULLIF(a.job_title, ''), 'Job application'),
         concat_ws(' · ', NULLIF(a.job_company, ''), NULLIF(a.status, '')),
         GREATEST(
           similarity(COALESCE(a.job_title, ''), q.raw),
           similarity(COALESCE(a.job_company, ''), q.raw),
           CASE WHEN a.job_title ILIKE q.pat ESCAPE '\' OR a.job_company ILIKE q.pat ESCAPE '\' THEN 0.65 ELSE 0.0 END
         )::float8
    FROM linear_job.jobtrace_applications a, q
   WHERE a.profile_id = $1
     AND (
       a.job_title ILIKE q.pat ESCAPE '\'
       OR a.job_company ILIKE q.pat ESCAPE '\'
       OR a.notes ILIKE q.pat ESCAPE '\'
     )

  UNION ALL

  SELECT 'company'::text,
         c.id::text,
         c.name,
         concat_ws(' · ', NULLIF(c.domain, ''), NULLIF(c.ats_provider, '')),
         GREATEST(
           similarity(c.name, q.raw),
           CASE WHEN lower(c.name) = lower(q.raw) THEN 0.92 WHEN lower(c.name) LIKE lower(q.pat) ESCAPE '\' THEN 0.58 ELSE 0.0 END
         )::float8
    FROM linear_job.jobtrace_companies c, q
   WHERE ` + companyMatchSQL + `
     AND c.ats_provider <> 'extension'
     AND EXISTS (
       SELECT 1
         FROM linear_job.jobtrace_jobs j
        WHERE j.company_id = c.id
          AND NOT j.hidden
          AND j.status = 'active'
          AND (j.owner_profile_id IS NULL OR j.owner_profile_id = $1)
     )
)
SELECT kind, id, title, subtitle, score
  FROM hits
 ORDER BY score DESC, title ASC
 LIMIT $4`

// SearchCareerEntities searches a signed-in member's resumes, tracked job
// applications, and curated companies for unified global search.
func (h *Hub) SearchCareerEntities(ctx context.Context, profileID, query string, limit int) ([]CareerSearchHit, error) {
	if h == nil || h.db == nil || h.db.Pool() == nil {
		return []CareerSearchHit{}, nil
	}
	uid, err := database.ParseUUID(profileID)
	if err != nil {
		return []CareerSearchHit{}, nil
	}
	q := strings.TrimSpace(query)
	if len(q) < 2 {
		return []CareerSearchHit{}, nil
	}
	if limit <= 0 || limit > 25 {
		limit = 12
	}
	pat := "%" + careerSearchLikeEscaper.Replace(q) + "%"
	// Planned for this text: two letters hold no trigram, and a plan shared by all
	// searches would walk both indexes for them.
	rows, err := h.db.Pool().Query(ctx, careerSearchSQL, pgx.QueryExecModeCacheDescribe, uid, q, pat, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]CareerSearchHit, 0, limit)
	for rows.Next() {
		var hit CareerSearchHit
		if err := rows.Scan(&hit.Kind, &hit.ID, &hit.Title, &hit.Subtitle, &hit.Score); err != nil {
			return nil, err
		}
		hit.URL = careerSearchHitURL(hit.Kind, hit.ID, hit.Title)
		out = append(out, hit)
	}
	return out, rows.Err()
}

// careerSearchHitURL is the Jobs address that opens one hit. The router has
// no per-entity pages: an application opens on the tracker (trackerCardPath),
// a résumé in the studio (useResumeStudioRouting), and a company beside
// the directory (FindJobsPage).
func careerSearchHitURL(kind, id, title string) string {
	switch kind {
	case "resume":
		return "/jobs/resumes?" + url.Values{"resume": {id}}.Encode()
	case "job_application":
		return "/jobs/pipeline?" + url.Values{"app": {id}}.Encode()
	case "company":
		return "/jobs/search?" + url.Values{"company": {title}}.Encode()
	}
	return "/jobs"
}
