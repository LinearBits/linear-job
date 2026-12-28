package jobs

import (
	"context"
	"log/slog"
	"sort"
	"strings"
	"time"
)

// attachTopSources populates TopSources on browse rows from jobs.jobtrace_job_sources.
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
		from jobs.jobtrace_job_sources s
		join jobs.jobtrace_jobs j on j.id = s.source_job_id
		where s.canonical_job_id = any($1::uuid[]) and j.owner_profile_id is null and not j.hidden
		order by s.first_seen_at asc`, ids)
	if err != nil {
		slog.WarnContext(ctx, "jobs: attach top sources query failed", "error", err)
		return
	}
	defer rows.Close()

	for rows.Next() {
		var canonicalID, source string
		if err := rows.Scan(&canonicalID, &source); err != nil {
			slog.WarnContext(ctx, "jobs: scan top source row failed", "error", err)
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
		slog.WarnContext(ctx, "jobs: iterate top sources rows failed", "error", err)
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
			from jobs.jobtrace_job_sources s
			join jobs.jobtrace_jobs j on j.id = s.source_job_id
			where (s.canonical_job_id = $1::uuid or s.source_job_id = $1::uuid)
			  and j.owner_profile_id is null and not j.hidden
			order by s.first_seen_at asc`, detail.ID)
		if err != nil {
			slog.WarnContext(ctx, "jobs: attach detail sources query failed", "error", err)
		} else {
			defer rows.Close()
			for rows.Next() {
				var (
					source, companyName, extID, applyURL string
					firstSeen, lastSeen                  time.Time
				)
				if err := rows.Scan(&source, &companyName, &extID, &applyURL, &firstSeen, &lastSeen); err != nil {
					slog.WarnContext(ctx, "jobs: scan detail source row failed", "error", err)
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
				slog.WarnContext(ctx, "jobs: iterate detail sources rows failed", "error", err)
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
