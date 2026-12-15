package jobs

import (
	"context"
	"errors"
	"log/slog"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs/ingest"
)

// jobReportDailyLimit caps how many postings one member may report a day.
const jobReportDailyLimit = 30

var (
	errJobReportNotFound = errors.New("job not found")
	errJobReportLimit    = errors.New("daily report limit reached")
)

// JobReport is a member's report against a catalog posting.
type JobReport struct {
	JobID      string `json:"jobId"`
	Reason     string `json:"reason"`
	GhostScore int    `json:"ghostScore"`
}

// ReportJob records profileID's report against a public catalog posting (a
// duplicate reports its cluster's primary) and refreshes the posting's ghost
// score. Reporting again replaces the member's earlier reason.
func (r *Repository) ReportJob(ctx context.Context, profileID, jobID, reason, details string) (JobReport, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return JobReport{}, errJobReportNotFound
	}
	jid, ok := database.ResourceUUID(jobID)
	if !ok {
		return JobReport{}, errJobReportNotFound
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return JobReport{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var target string
	err = tx.QueryRow(ctx, `
select coalesce(canonical_job_id, id)::text
from linear_job.jobtrace_jobs
where id = $1::uuid and owner_profile_id is null and not hidden`, jid).Scan(&target)
	if database.IsNoRows(err) {
		return JobReport{}, errJobReportNotFound
	}
	if err != nil {
		return JobReport{}, err
	}
	// Serialize one member's reports so the daily cap cannot be raced.
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('jobtrace_job_reports:' || $1::text, 0))`, profileID); err != nil {
		return JobReport{}, err
	}
	var today int
	var already bool
	if err := tx.QueryRow(ctx, `
select count(*) filter (where created_at > now() - interval '1 day')::int,
       coalesce(bool_or(job_id = $2::uuid), false)
from linear_job.jobtrace_job_reports
where profile_id = $1::uuid`, pid, target).Scan(&today, &already); err != nil {
		return JobReport{}, err
	}
	if !already && today >= jobReportDailyLimit {
		return JobReport{}, errJobReportLimit
	}
	if _, err := tx.Exec(ctx, `
insert into linear_job.jobtrace_job_reports (job_id, profile_id, reason, details)
values ($1::uuid, $2::uuid, $3, $4)
on conflict (job_id, profile_id) do update
set reason = excluded.reason, details = excluded.details`, target, pid, reason, details); err != nil {
		return JobReport{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return JobReport{}, err
	}
	if _, err := ingest.RecomputeCredibility(ctx, r.db, []string{target}); err != nil {
		slog.Warn("jobs: credibility refresh after report failed", "job", target, "error", err)
	}
	report := JobReport{JobID: target, Reason: reason}
	if err := r.db.Pool().QueryRow(ctx, `select ghost_score from linear_job.jobtrace_jobs where id = $1::uuid`, target).Scan(&report.GhostScore); err != nil {
		slog.Warn("jobs: ghost score read after report failed", "job", target, "error", err)
	}
	return report, nil
}

// attachContentPolicy adds the link-out marker, risk flags and stored work
// restrictions to a detail. A
// link-out description is cut to an excerpt again as it is served, in case
// longer text reached the row by another path.
func (r *Repository) attachContentPolicy(ctx context.Context, detail *JobDetail) {
	if r == nil || r.db == nil || detail == nil || detail.ID == "" {
		return
	}
	if err := r.db.Pool().QueryRow(ctx, `
select link_out, link_out_url, risk_flags, work_restrictions
from linear_job.jobtrace_jobs
where id = $1::uuid`, detail.ID).Scan(&detail.LinkOut, &detail.LinkOutURL, &detail.RiskFlags, &detail.WorkRestrictions); err != nil {
		if !database.IsNoRows(err) {
			slog.Warn("jobs: content policy read failed", "job", detail.ID, "error", err)
		}
		return
	}
	if detail.LinkOut {
		detail.Description = ingest.Excerpt(detail.Description)
		if detail.LinkOutURL == "" {
			detail.LinkOutURL = detail.ApplyURL
		}
	}
	if len(detail.RiskFlags) == 0 {
		detail.RiskFlags = nil
	}
}

// JobWorkRestrictions reads the link-out marker and the requirements ingest
// stored from each posting's full text.
func (r *Repository) JobWorkRestrictions(ctx context.Context, ids []string) (map[string]storedRestrictions, error) {
	var uuids []string
	for _, id := range ids {
		if _, err := database.ParseUUID(id); err == nil {
			uuids = append(uuids, id)
		}
	}
	out := make(map[string]storedRestrictions, len(uuids))
	if len(uuids) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, link_out, work_restrictions
from linear_job.jobtrace_jobs
where id = any($1::uuid[])`, uuids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var stored storedRestrictions
		if err := rows.Scan(&id, &stored.linkOut, &stored.codes); err != nil {
			return nil, err
		}
		out[id] = stored
	}
	return out, rows.Err()
}
