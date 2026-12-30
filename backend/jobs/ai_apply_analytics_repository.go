package jobs

import (
	"context"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// estimatedMinutesPerSubmission is a conservative time-saved estimate per
// completed employer application form.
const estimatedMinutesPerSubmission = 8

// QueryAIApplyAnalytics computes per-member funnel conversion, daily velocity,
// ATS pass rates, and top blockers over the requested window (0 = all time).
func (r *Repository) QueryAIApplyAnalytics(ctx context.Context, profileID string, windowDays int) (*AIApplyAnalytics, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	windowName := "all"
	if windowDays == 7 {
		windowName = "7d"
	} else if windowDays == 30 {
		windowName = "30d"
	}
	out := emptyAIApplyAnalytics(windowName)

	var avgSec pgtype.Float8
	err = r.db.Pool().QueryRow(ctx, `
select
  count(*)::int,
  count(*) filter (where r.status = 'queued')::int,
  count(*) filter (where r.status = 'running')::int,
  count(*) filter (where r.status = 'needs_user')::int,
  count(*) filter (where r.status = 'submitted')::int,
  count(*) filter (where r.status = 'failed')::int,
  count(*) filter (where r.status = 'canceled')::int,
  count(distinct r.application_id) filter (
    where r.status = 'submitted' and a.status in ('interviewing', 'offer', 'accepted', 'rejected')
  )::int,
  count(distinct r.application_id) filter (
    where r.status = 'submitted' and a.status in ('interviewing', 'offer', 'accepted')
  )::int,
  count(distinct r.application_id) filter (
    where r.status = 'submitted' and a.status in ('offer', 'accepted')
  )::int,
  avg(extract(epoch from (r.finished_at - r.started_at))) filter (
    where r.status = 'submitted' and r.channel = 'browser'
      and r.started_at is not null and r.finished_at is not null
      and r.finished_at >= r.started_at
  )
from jobs.jobtrace_ai_apply_runs r
left join jobs.jobtrace_applications a
  on a.id = r.application_id and a.profile_id = r.profile_id
where r.profile_id = $1
  and ($2 = 0 or r.queued_at >= now() - make_interval(days => $2))`,
		pid, windowDays,
	).Scan(
		&out.Funnel.TotalRuns,
		&out.Funnel.Queued,
		&out.Funnel.Running,
		&out.Funnel.NeedsUser,
		&out.Funnel.Submitted,
		&out.Funnel.Failed,
		&out.Funnel.Canceled,
		&out.Funnel.Replies,
		&out.Funnel.Interviews,
		&out.Funnel.Offers,
		&avgSec,
	)
	if err != nil {
		return nil, err
	}

	terminal := out.Funnel.Submitted + out.Funnel.Failed
	out.Rates = AIApplyRates{
		SubmitRate:    safeRate(out.Funnel.Submitted, terminal),
		ReplyRate:     safeRate(out.Funnel.Replies, out.Funnel.Submitted),
		InterviewRate: safeRate(out.Funnel.Interviews, out.Funnel.Submitted),
		OfferRate:     safeRate(out.Funnel.Offers, out.Funnel.Submitted),
	}
	if avgSec.Valid && avgSec.Float64 > 0 {
		v := math.Round(avgSec.Float64*10) / 10
		out.AvgSubmitSeconds = &v
	}
	out.EstimatedMinutesSaved = out.Funnel.Submitted * estimatedMinutesPerSubmission

	velDays := analyticsVelocityDays(windowDays)
	dayRows, err := r.db.Pool().Query(ctx, `
select
  to_char(date_trunc('day', queued_at at time zone 'UTC'), 'YYYY-MM-DD') as day,
  count(*) filter (where status = 'submitted')::int,
  count(*) filter (where status = 'failed')::int,
  count(*) filter (where status = 'needs_user')::int,
  count(*) filter (where status in ('queued', 'running'))::int
from jobs.jobtrace_ai_apply_runs
where profile_id = $1
  and queued_at >= date_trunc('day', now() at time zone 'UTC') - make_interval(days => $2 - 1)
group by 1
order by 1`, pid, velDays)
	if err != nil {
		return nil, err
	}
	byDay := make(map[string]AIApplyDailyPoint, velDays)
	for dayRows.Next() {
		var pt AIApplyDailyPoint
		if err := dayRows.Scan(&pt.Date, &pt.Submitted, &pt.Failed, &pt.NeedsUser, &pt.Queued); err != nil {
			dayRows.Close()
			return nil, err
		}
		byDay[pt.Date] = pt
	}
	dayRows.Close()
	if err := dayRows.Err(); err != nil {
		return nil, err
	}
	today := time.Now().UTC().Truncate(24 * time.Hour)
	out.DailyVelocity = make([]AIApplyDailyPoint, 0, velDays)
	for i := velDays - 1; i >= 0; i-- {
		key := today.AddDate(0, 0, -i).Format("2006-01-02")
		if pt, ok := byDay[key]; ok {
			out.DailyVelocity = append(out.DailyVelocity, pt)
		} else {
			out.DailyVelocity = append(out.DailyVelocity, AIApplyDailyPoint{Date: key})
		}
	}

	atsRows, err := r.db.Pool().Query(ctx, `
select
  coalesce(nullif(trim(ats_provider), ''), 'other') as provider,
  count(*)::int,
  count(*) filter (where status = 'submitted')::int,
  count(*) filter (where status = 'failed')::int,
  count(*) filter (where status = 'needs_user')::int,
  avg(extract(epoch from (finished_at - started_at))) filter (
    where status = 'submitted' and started_at is not null and finished_at is not null and finished_at >= started_at
  )
from jobs.jobtrace_ai_apply_runs
where profile_id = $1
  and channel = 'browser'
  and ($2 = 0 or queued_at >= now() - make_interval(days => $2))
  and status in ('submitted', 'failed', 'needs_user')
group by 1
order by 2 desc, case when coalesce(nullif(trim(ats_provider), ''), 'other') in ('generic', 'other') then 1 else 0 end asc, 1 asc
limit 8`, pid, windowDays)
	if err != nil {
		return nil, err
	}
	for atsRows.Next() {
		var row AIApplyATSBreakdown
		var aSec pgtype.Float8
		if err := atsRows.Scan(&row.ATSProvider, &row.Total, &row.Submitted, &row.Failed, &row.NeedsUser, &aSec); err != nil {
			atsRows.Close()
			return nil, err
		}
		row.Label = firstNonBlank(atsLabels[row.ATSProvider], atsTitleCaser.String(row.ATSProvider))
		row.SuccessRate = safeRate(row.Submitted, row.Total)
		if aSec.Valid && aSec.Float64 > 0 {
			v := math.Round(aSec.Float64*10) / 10
			row.AvgSeconds = &v
		}
		out.ByATS = append(out.ByATS, row)
	}
	atsRows.Close()
	if err := atsRows.Err(); err != nil {
		return nil, err
	}

	blockerRows, err := r.db.Pool().Query(ctx, `
select
  case
    when trim(reason) like 'unknown-field:%' then 'unknown-field'
    else trim(reason)
  end as reason_code,
  count(*)::int
from jobs.jobtrace_ai_apply_runs
where profile_id = $1
  and ($2 = 0 or queued_at >= now() - make_interval(days => $2))
  and status in ('failed', 'needs_user')
  and trim(reason) <> ''
group by 1
order by 2 desc, 1 asc
limit 20`, pid, windowDays)
	if err != nil {
		return nil, err
	}
	rawBlockers := make([]AIApplyBlockerCount, 0, 8)
	for blockerRows.Next() {
		var b AIApplyBlockerCount
		if err := blockerRows.Scan(&b.Reason, &b.Count); err != nil {
			blockerRows.Close()
			return nil, err
		}
		b.Label = aiApplyBlockerLabel(b.Reason)
		rawBlockers = append(rawBlockers, b)
	}
	blockerRows.Close()
	if err := blockerRows.Err(); err != nil {
		return nil, err
	}
	out.TopBlockers = mergeAIApplyBlockers(rawBlockers, 5)
	return out, nil
}

func mergeAIApplyBlockers(rows []AIApplyBlockerCount, limit int) []AIApplyBlockerCount {
	if len(rows) == 0 || limit <= 0 {
		return []AIApplyBlockerCount{}
	}
	type merged struct {
		count    int
		reason   string
		topCount int
	}
	byLabel := make(map[string]*merged, len(rows))
	for _, row := range rows {
		label := firstNonBlank(row.Label, aiApplyBlockerLabel(row.Reason))
		if label == "" || row.Count <= 0 {
			continue
		}
		entry, ok := byLabel[label]
		if !ok {
			byLabel[label] = &merged{count: row.Count, reason: row.Reason, topCount: row.Count}
			continue
		}
		entry.count += row.Count
		if row.Count > entry.topCount || (row.Count == entry.topCount && row.Reason < entry.reason) {
			entry.reason = row.Reason
			entry.topCount = row.Count
		}
	}
	out := make([]AIApplyBlockerCount, 0, len(byLabel))
	for label, entry := range byLabel {
		out = append(out, AIApplyBlockerCount{Reason: entry.reason, Label: label, Count: entry.count})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		if out[i].Label != out[j].Label {
			return out[i].Label < out[j].Label
		}
		return out[i].Reason < out[j].Reason
	})
	if len(out) > limit {
		return out[:limit]
	}
	return out
}

func analyticsVelocityDays(windowDays int) int {
	if windowDays == 7 {
		return 7
	}
	return 30
}

func aiApplyBlockerLabel(reason string) string {
	code := strings.TrimSpace(reason)
	switch {
	case code == aiApplyNeedsUserExpiredReason:
		return "Expired after " + strconv.Itoa(aiApplyNeedsUserExpiryDays) + "d"
	case strings.HasPrefix(code, "expired after waiting ") && strings.HasSuffix(code, " days for you"):
		days := strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(code, "expired after waiting "), " days for you"))
		if n, err := strconv.Atoi(days); err == nil && n > 0 {
			return "Expired after " + strconv.Itoa(n) + "d"
		}
		return "Expired waiting"
	case code == "captcha":
		return "CAPTCHA"
	case code == "unknown-field" || strings.HasPrefix(code, "unknown-field:"):
		return "Screening question"
	case code == "account" || code == "account-site":
		return "Site login"
	case code == "verification":
		return "Email 2FA code"
	case code == "consent" || code == "signature" || code == "attestation":
		return "Consent / signature"
	case code == aiApplyReviewReason:
		return "Answer review"
	case code == "uncertain-submit" || code == aiApplySkipPossibleSubmit:
		return "Verify submission"
	case code == "rate-limited":
		return "Rate limited"
	case code == "blocked":
		return "Site blocked"
	case code == "timeout":
		return "Page timeout"
	case code == "error":
		return "Page error"
	case code == "failed":
		return "Did not finish"
	case code == "email-pending":
		return "Email delivering"
	case code == "email-review":
		return "Email review"
	case code == "max-pages":
		return "Too many pages"
	case code == "posting-closed":
		return "Job closed"
	case code == "no-form":
		return "No form found"
	case code == "interrupted":
		return "Extension restarted"
	case code == "invalid-url":
		return "Invalid link"
	case code == "invalid-packet":
		return "Incomplete details"
	case code == "no-submit-button" || code == "changed-page" || code == "stuck":
		return "Form navigation"
	case code == "stopped" || code == "closed":
		return "Stopped / closed"
	case code == aiApplySkipJobBoard:
		return "Job board link"
	default:
		return firstNonBlank(needsUserCopy(code), code)
	}
}

// ListReadinessAnswerRequests counts open unanswered screening questions for
// the readiness summary without exposing the wider learning store interface.
func (r *Repository) ListReadinessAnswerRequests(ctx context.Context, profileID string, answeredLabels []string) (int, error) {
	reqs, err := r.ListAnswerRequests(ctx, profileID, maxAnswerRequests, answeredLabels...)
	if err != nil {
		return 0, err
	}
	return len(reqs), nil
}
