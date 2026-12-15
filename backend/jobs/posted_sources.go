package jobs

import (
	"context"
	"log/slog"
	"sort"
	"strings"
	"time"
)

var directATSProviders = map[string]bool{
	"greenhouse":      true,
	"lever":           true,
	"ashby":           true,
	"workable":        true,
	"recruitee":       true,
	"smartrecruiters": true,
	"workday":         true,
	"rippling":        true,
	"gem":             true,
	"breezy":          true,
	"personio":        true,
	"bamboohr":        true,
	"eightfold":       true,
	"oraclehcm":       true,
	"amazon":          true,
	"atlassian":       true,
	"successfactors":  true,
	"pinpoint":        true,
	"teamtailor":      true,
	"dover":           true,
	"jazzhr":          true,
	"jobvite":         true,
	"comeet":          true,
	"icims":           true,
	"phenom":          true,
	"taleo":           true,
	"career_jsonld":   true,
	"manual":          true,
}

var sourceDisplayNames = map[string]string{
	"greenhouse":           "Greenhouse Direct",
	"lever":                "Lever Direct",
	"ashby":                "Ashby Direct",
	"workable":             "Workable Direct",
	"recruitee":            "Recruitee Direct",
	"smartrecruiters":      "SmartRecruiters Direct",
	"workday":              "Workday Direct",
	"rippling":             "Rippling Direct",
	"gem":                  "Gem Direct",
	"breezy":               "BreezyHR Direct",
	"personio":             "Personio Direct",
	"bamboohr":             "BambooHR Direct",
	"eightfold":            "Eightfold Direct",
	"oraclehcm":            "Oracle Cloud Direct",
	"amazon":               "Amazon Direct",
	"atlassian":            "Atlassian Direct",
	"successfactors":       "SAP SuccessFactors",
	"pinpoint":             "Pinpoint Direct",
	"teamtailor":           "Teamtailor Direct",
	"dover":                "Dover Direct",
	"jazzhr":               "JazzHR Direct",
	"jobvite":              "Jobvite Direct",
	"comeet":               "Comeet Direct",
	"icims":                "iCIMS Direct",
	"phenom":               "Phenom Direct",
	"taleo":                "Taleo Direct",
	"career_jsonld":        "Company Website",
	"manual":               "Direct Employer",
	"extension":            "Clipped via Extension",
	"serpapi":              "Google Jobs",
	"jsearch":              "Multi-Board Index",
	"linkedin":             "LinkedIn",
	"indeed":               "Indeed",
	"glassdoor":            "Glassdoor",
	"ziprecruiter":         "ZipRecruiter",
	"remoteok":             "RemoteOK",
	"himalayas":            "Himalayas",
	"weworkremotely":       "WeWorkRemotely",
	"remotive":             "Remotive",
	"workingnomads":        "Working Nomads",
	"usajobs":              "USAJobs",
	"simplify_newgrad":     "Simplify NewGrad",
	"simplify_internships": "Simplify Internships",
	"landingjobs":          "Landing.jobs",
	"jobicy":               "Jobicy",
	"arbeitnow":            "Arbeitnow",
	"adzuna":               "Adzuna",
	"jooble":               "Jooble",
	"reed":                 "Reed.co.uk",
	"findwork":             "Findwork",
	"builtin":              "Built In",
	"yc_jobs":              "YC Work at a Startup",
	"devitjobs":            "DevITjobs",
	"fourdayweek":          "4 Day Week",
	"levels_fyi":           "Levels.fyi",
	"otta":                 "Otta",
	"wellfound":            "Wellfound",
	"handshake":            "Handshake",
}

func sourceDisplayName(source string) string {
	s := strings.ToLower(strings.TrimSpace(source))
	if name, ok := sourceDisplayNames[s]; ok {
		return name
	}
	if s == "" {
		return "Company Board"
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func isDirectATS(source string) bool {
	return directATSProviders[strings.ToLower(strings.TrimSpace(source))]
}

// attachTopSources populates TopSources on browse rows from linear_job.jobtrace_job_sources.
func (r *Repository) attachTopSources(ctx context.Context, jobs []*JobSummary) {
	for _, j := range jobs {
		if j != nil && j.Source != "" && len(j.TopSources) == 0 {
			j.TopSources = []string{j.Source}
		}
	}
	if r == nil || r.db == nil || len(jobs) == 0 {
		return
	}
	byID := make(map[string]*JobSummary, len(jobs))
	ids := make([]string, 0, len(jobs))
	for _, j := range jobs {
		if j == nil || j.ID == "" {
			continue
		}
		ids = append(ids, j.ID)
		byID[j.ID] = j
	}
	if len(ids) == 0 {
		return
	}

	rows, err := r.db.Pool().Query(ctx, `
		select s.canonical_job_id::text, s.source
		from linear_job.jobtrace_job_sources s
		join linear_job.jobtrace_jobs j on j.id = s.source_job_id
		where s.canonical_job_id = any($1::uuid[]) and j.owner_profile_id is null and not j.hidden
		order by s.first_seen_at asc`, ids)
	if err != nil {
		slog.Warn("jobs: attach top sources query failed", "error", err)
		return
	}
	defer rows.Close()

	for rows.Next() {
		var canonicalID, source string
		if err := rows.Scan(&canonicalID, &source); err != nil {
			slog.Warn("jobs: scan top source row failed", "error", err)
			continue
		}
		job := byID[canonicalID]
		if job == nil || source == "" {
			continue
		}
		// deduplicate in TopSources slice
		found := false
		for _, s := range job.TopSources {
			if strings.EqualFold(s, source) {
				found = true
				break
			}
		}
		if !found {
			job.TopSources = append(job.TopSources, source)
		}
	}
	if err := rows.Err(); err != nil {
		slog.Warn("jobs: iterate top sources rows failed", "error", err)
	}
}

// attachDetailSources populates the full multi-board source list for JobDetail.
func (r *Repository) attachDetailSources(ctx context.Context, detail *JobDetail) {
	if detail == nil || detail.ID == "" {
		return
	}

	var sources []JobSourceListing
	seen := map[string]bool{}

	if r != nil && r.db != nil {
		rows, err := r.db.Pool().Query(ctx, `
			select s.source, s.company_name, s.external_id, s.apply_url, s.first_seen_at, s.last_seen_at
			from linear_job.jobtrace_job_sources s
			join linear_job.jobtrace_jobs j on j.id = s.source_job_id
			where (s.canonical_job_id = $1::uuid or s.source_job_id = $1::uuid)
			  and j.owner_profile_id is null and not j.hidden
			order by s.first_seen_at asc`, detail.ID)
		if err != nil {
			slog.Warn("jobs: attach detail sources query failed", "error", err)
		} else {
			defer rows.Close()
			for rows.Next() {
				var (
					source, companyName, extID, applyURL string
					firstSeen, lastSeen                  time.Time
				)
				if err := rows.Scan(&source, &companyName, &extID, &applyURL, &firstSeen, &lastSeen); err != nil {
					slog.Warn("jobs: scan detail source row failed", "error", err)
					continue
				}
				key := strings.ToLower(source) + "|" + applyURL
				if seen[key] {
					continue
				}
				seen[key] = true
				sources = append(sources, JobSourceListing{
					Source:      source,
					SourceName:  sourceDisplayName(source),
					ApplyURL:    applyURL,
					IsDirectATS: isDirectATS(source),
					FirstSeenAt: firstSeen,
					LastSeenAt:  lastSeen,
				})
			}
			if err := rows.Err(); err != nil {
				slog.Warn("jobs: iterate detail sources rows failed", "error", err)
			}
		}
	}

	if detail.Source != "" && !seen[strings.ToLower(detail.Source)+"|"+detail.ApplyURL] {
		sources = append(sources, JobSourceListing{
			Source:      detail.Source,
			SourceName:  sourceDisplayName(detail.Source),
			ApplyURL:    detail.ApplyURL,
			IsDirectATS: isDirectATS(detail.Source),
			FirstSeenAt: detail.FirstSeenAt,
			LastSeenAt:  detail.LastSeenAt,
		})
	}

	sort.SliceStable(sources, func(i, j int) bool { return sources[i].IsDirectATS && !sources[j].IsDirectATS })
	detail.Sources = sources
}

// computeSalaryVerdict evaluates where a salary falls against market benchmark percentiles.
func computeSalaryVerdict(salary int, p25, median, p75 *int) string {
	if salary <= 0 || median == nil {
		return ""
	}
	if p75 != nil && salary >= *p75 {
		return "top_percentile"
	}
	if salary >= *median {
		return "above_median"
	}
	if p25 != nil && salary >= *p25 {
		return "at_market"
	}
	return "below_median"
}
