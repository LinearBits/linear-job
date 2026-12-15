package ingest

import (
	"context"
	"slices"
	"time"

	"github.com/LinearBits/linear-job/jobs/policyrules"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// postingContent is what ingest stores of a posting's text: the description
// (an excerpt for a link-out source), and the risk flags and clearance and
// citizenship requirements read from the full text before any excerpting.
type postingContent struct {
	description  string
	flags        []string
	restrictions []string
	linkOut      bool
	linkOutURL   string
}

func contentForPosting(provider, companyName string, srcPriority int32, rj RawJob, desc string) postingContent {
	_, payDisclosed := compRangeForRawJob(rj)
	content := postingContent{
		description: desc,
		flags: policyrules.RiskFlags(policyrules.HealthInput{
			Company:     companyName,
			Description: desc,
			// Boards, career pages and employer postings carry the whole
			// posting; feeds often carry a summary.
			FullText:     srcPriority >= SourcePriority("manual"),
			PayDisclosed: payDisclosed,
		}),
		restrictions: policyrules.RequirementCodes(rj.Title + "\n" + desc),
	}
	if IsLinkOutProvider(provider) {
		content.description = Excerpt(desc)
		content.linkOut = true
		content.linkOutURL = linkOutURL(rj)
	}
	return content
}

// credibilityScore is a posting's ghost score: how stale it is, plus the
// weights of its risk flags and of members' reports, capped at 100.
func credibilityScore(firstSeen, lastChanged, postedAt time.Time, flags []string, reports map[string]int) int {
	return min(100, calcGhostScore(firstSeen, lastChanged, postedAt)+policyrules.FlagScore(flags)+policyrules.ReportScore(reports))
}

// reportedFlags adds or removes user_reported by how many members reported
// the posting.
func reportedFlags(flags []string, reports map[string]int) []string {
	reporters := 0
	for _, n := range reports {
		reporters += n
	}
	out := slices.DeleteFunc(slices.Clone(flags), func(f string) bool { return f == policyrules.FlagUserReported })
	if reporters >= policyrules.ReportedFlagThreshold {
		out = append(out, policyrules.FlagUserReported)
	}
	return out
}

// setPostingContent writes the risk flags and requirements read from this
// poll's text and the link-out marker. user_reported comes from member
// reports and is kept. A row that took a link-out excerpt from a merged
// duplicate stays link-out, and keeps that duplicate's requirements, until its
// own source's text replaces that description.
func setPostingContent(ctx context.Context, tx pgx.Tx, jobUID pgtype.UUID, content postingContent) error {
	flags, restrictions := content.flags, content.restrictions
	if flags == nil {
		flags = []string{}
	}
	if restrictions == nil {
		restrictions = []string{}
	}
	_, err := tx.Exec(ctx, `
update linear_job.jobtrace_jobs j
set risk_flags = v.flags, link_out = v.link_out, link_out_url = v.url, work_restrictions = v.restrictions
from (
  select id,
         $2::text[] || case when 'user_reported' = any(risk_flags) then array['user_reported'] else '{}'::text[] end as flags,
         case when $3::bool then true when description = $5::text then false else link_out end as link_out,
         case when $3::bool then $4::text when description = $5::text then '' else link_out_url end as url,
         case when $3::bool or description = $5::text or not link_out then $6::text[]
              else array(select distinct r from unnest(work_restrictions || $6::text[]) as r order by r)
         end as restrictions
  from linear_job.jobtrace_jobs
  where id = $1::uuid
) v
where j.id = v.id
  and (j.risk_flags, j.link_out, j.link_out_url, j.work_restrictions) is distinct from (v.flags, v.link_out, v.url, v.restrictions)`,
		jobUID, flags, content.linkOut, content.linkOutURL, content.description, restrictions)
	return err
}

// addReportScores adds what members' reports weigh to the ghost scores a
// poll is about to write.
func addReportScores(ctx context.Context, tx pgx.Tx, ids []pgtype.UUID, scores []int32) error {
	rows, err := tx.Query(ctx, `
select job_id, reason, count(*)::int
from linear_job.jobtrace_job_reports
where job_id = any($1::uuid[])
group by job_id, reason`, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	reports := map[pgtype.UUID]map[string]int{}
	for rows.Next() {
		var id pgtype.UUID
		var reason string
		var n int
		if err := rows.Scan(&id, &reason, &n); err != nil {
			return err
		}
		if reports[id] == nil {
			reports[id] = map[string]int{}
		}
		reports[id][reason] = n
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i, id := range ids {
		if r := reports[id]; r != nil {
			scores[i] = int32(min(100, int(scores[i])+policyrules.ReportScore(r)))
		}
	}
	return nil
}

// resightingEvent is the event a poll records for a listed role, if any, and
// whether company watchers hear of it as new: a first sighting, or a role
// back after it was gone. A role back from unverified only reappeared (its
// board could not be checked for a while), so it is not announced again.
func resightingEvent(hadBefore bool, prevStatus string) (kind string, announce bool) {
	switch {
	case !hadBefore:
		return "first_seen", true
	case prevStatus == "active":
		return "", false
	default:
		return "resurrected", prevStatus == "gone"
	}
}
