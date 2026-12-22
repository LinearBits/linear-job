package jobs

import (
	"bytes"
	"context"
	"encoding/csv"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// WeeklyCareerReport aggregates end-to-end job search + learning velocity over a window (#11).
type WeeklyCareerReport struct {
	PeriodDays  int                      `json:"periodDays"`
	WindowStart time.Time                `json:"windowStart"`
	WindowEnd   time.Time                `json:"windowEnd"`
	GeneratedAt time.Time                `json:"generatedAt"`
	Pipeline    WeeklyPipelineSnapshot   `json:"pipeline"`
	AIApply     WeeklyAIApplySnapshot    `json:"aiApply"`
	Inbox       WeeklyInboxSnapshot      `json:"inbox"`
	Interviews  WeeklyInterviewSnapshot  `json:"interviews"`
	Learning    WeeklyLearningSnapshot   `json:"learning"`
	Channels    []WeeklyChannelBreakdown `json:"channels"`
	ActionItems []string                 `json:"actionItems"`
}

type WeeklyPipelineSnapshot struct {
	Saved        int `json:"saved"`
	Applied      int `json:"applied"`
	Interviewing int `json:"interviewing"`
	Offers       int `json:"offers"`
	Rejected     int `json:"rejected"`
	AppliedInWin int `json:"appliedInWindow"`
	MovedInWin   int `json:"movedInWindow"`
}

type WeeklyAIApplySnapshot struct {
	Submitted      int `json:"submitted"`
	NeedsUser      int `json:"needsUser"`
	Failed         int `json:"failed"`
	QueuedOrActive int `json:"queuedOrActive"`
}

type WeeklyInboxSnapshot struct {
	InboundReplies   int `json:"inboundReplies"`
	OutboundSent     int `json:"outboundSent"`
	InterviewSignals int `json:"interviewSignals"`
}

type WeeklyInterviewSnapshot struct {
	UpcomingCount  int `json:"upcomingCount"`
	CompletedCount int `json:"completedCount"`
	ResumesCount   int `json:"resumesCount"`
}

type WeeklyLearningSnapshot struct {
	StudyEventsCount  int `json:"studyEventsCount"`
	ActiveStudyDays   int `json:"activeStudyDays"`
	ProblemsSolvedWin int `json:"problemsSolvedWindow"`
	TotalSolved       int `json:"totalSolved"`
	OpenMistakes      int `json:"openMistakes"`
}

type WeeklyChannelBreakdown struct {
	Channel string `json:"channel"`
	Count   int    `json:"count"`
}

type weeklyReportStore interface {
	QueryWeeklyCareerReport(ctx context.Context, profileID string, since, now time.Time, days int) (WeeklyCareerReport, error)
}

func (r *Repository) QueryWeeklyCareerReport(ctx context.Context, profileID string, since, now time.Time, days int) (WeeklyCareerReport, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return WeeklyCareerReport{}, err
	}
	report := WeeklyCareerReport{
		PeriodDays:  days,
		WindowStart: since,
		WindowEnd:   now,
		GeneratedAt: now,
		Channels:    []WeeklyChannelBreakdown{},
	}

	err = r.db.Pool().QueryRow(ctx, `
with applications as (
  select status, coalesce(nullif(trim(apply_method), ''), 'manual') as channel,
         count(*) as total,
         count(*) filter (where applied_at > $2 and applied_at <= $3) as applied
  from linear_job.jobtrace_applications where profile_id = $1 group by 1, 2
), pipeline as (
  select coalesce(sum(total) filter (where status = 'saved'),0)::bigint,
         coalesce(sum(total) filter (where status = 'applied'),0)::bigint,
         coalesce(sum(total) filter (where status = 'interviewing'),0)::bigint,
         coalesce(sum(total) filter (where status in ('offer','accepted')),0)::bigint,
         coalesce(sum(total) filter (where status in ('rejected','no_response')),0)::bigint,
         coalesce(sum(applied),0)::bigint
  from applications
), channels as (
  select channel, sum(applied)::bigint as count
  from applications where applied > 0 group by channel
), moves as (
  select (
    select count(*) from linear_job.jobtrace_application_events e
    where e.profile_id = $1 and e.kind in ('stage_change', 'status_change')
      and e.from_status <> '' and e.to_status <> e.from_status
      and e.created_at > $2 and e.created_at <= $3
  ) + (
    select count(*) from linear_job.jobtrace_applications a
    where a.profile_id = $1 and a.stage_entered_at > a.created_at
      and a.stage_entered_at > $2 and a.stage_entered_at <= $3
      and not exists (
        select 1 from linear_job.jobtrace_application_events e
        where e.application_id = a.id and e.profile_id = a.profile_id and e.kind in ('stage_change', 'status_change')
      )
  ) as total
), runs as (
  select count(*) filter (where status = 'submitted' and coalesce(finished_at, updated_at) > $2 and coalesce(finished_at, updated_at) <= $3),
         count(*) filter (where status = 'needs_user'),
         count(*) filter (where status = 'failed' and coalesce(finished_at, updated_at) > $2 and coalesce(finished_at, updated_at) <= $3),
         count(*) filter (where status in ('queued','running'))
  from linear_job.jobtrace_ai_apply_runs where profile_id = $1
), inbox as (
  select count(*) filter (where direction = 'inbound' and coalesce(label,'') not in ('auto_reply','application_confirmation','newsletter')),
         count(*) filter (where direction = 'outbound')
  from linear_job.jobtrace_email_messages where profile_id = $1 and received_at > $2 and received_at <= $3
), interviews as (
  select count(*) filter (where created_at > $2 and created_at <= $3),
         count(*) filter (where status in ('action_required','scheduled') and (starts_at is null or starts_at >= $3)),
         count(*) filter (where status = 'completed' and updated_at > $2 and updated_at <= $3)
  from linear_job.jobtrace_interview_events where profile_id = $1
), study as (
  select count(*), count(distinct date(created_at at time zone 'UTC'))
  from public.study_events where profile_id = $1 and created_at > $2 and created_at <= $3
), progress as (
  select count(*) filter (where correct > 0),
         count(*) filter (where correct > 0 and coalesce(run_passed_at,last_attempt_at) > $2 and coalesce(run_passed_at,last_attempt_at) <= $3)
  from public.problem_progress where profile_id = $1
)
select pipeline.*, moves.total,
       coalesce((select jsonb_agg(to_jsonb(channels) order by count desc,channel) from channels),'[]'::jsonb),
       runs.*, inbox.*, interviews.*,
       (select count(*) from linear_job.resumes where owner_profile_id = $1 and deleted_at is null),
       study.*, progress.*,
       (select count(*) from public.learning_mistake_journal where profile_id = $1 and resolved_at is null)
from pipeline cross join moves cross join runs cross join inbox cross join interviews cross join study cross join progress
`, pid, since, now).Scan(
		&report.Pipeline.Saved, &report.Pipeline.Applied, &report.Pipeline.Interviewing, &report.Pipeline.Offers,
		&report.Pipeline.Rejected, &report.Pipeline.AppliedInWin, &report.Pipeline.MovedInWin, &report.Channels,
		&report.AIApply.Submitted, &report.AIApply.NeedsUser, &report.AIApply.Failed, &report.AIApply.QueuedOrActive,
		&report.Inbox.InboundReplies, &report.Inbox.OutboundSent, &report.Inbox.InterviewSignals,
		&report.Interviews.UpcomingCount, &report.Interviews.CompletedCount, &report.Interviews.ResumesCount,
		&report.Learning.StudyEventsCount, &report.Learning.ActiveStudyDays, &report.Learning.TotalSolved,
		&report.Learning.ProblemsSolvedWin, &report.Learning.OpenMistakes,
	)
	if err != nil {
		return WeeklyCareerReport{}, err
	}

	return finalizeWeeklyReport(report), nil
}

func finalizeWeeklyReport(r WeeklyCareerReport) WeeklyCareerReport {
	items := make([]string, 0, 5)
	if r.AIApply.NeedsUser > 0 {
		items = append(items, fmt.Sprintf("Unblock %d AI Apply run(s) waiting for manual review or CAPTCHA completion.", r.AIApply.NeedsUser))
	}
	if r.Pipeline.Saved > 0 && r.Pipeline.AppliedInWin == 0 {
		items = append(items, fmt.Sprintf("You have %d saved roles queued — convert top matches to applications this week.", r.Pipeline.Saved))
	}
	if r.Pipeline.Interviewing > 0 && r.Learning.StudyEventsCount == 0 {
		items = append(items, fmt.Sprintf("You have %d active interview loop(s) — schedule a Learn mock session or problem set.", r.Pipeline.Interviewing))
	}
	if r.Learning.OpenMistakes > 0 {
		items = append(items, fmt.Sprintf("Review %d open item(s) in your Mistake Journal before your next coding round.", r.Learning.OpenMistakes))
	}
	if r.Inbox.InboundReplies > 0 {
		items = append(items, fmt.Sprintf("Respond promptly to %d inbound recruiter/ATS email reply(ies) from this period.", r.Inbox.InboundReplies))
	}
	if len(items) == 0 {
		items = append(items, weeklyMomentumItem(r))
	}
	r.ActionItems = items
	return r
}

// weeklyMomentumItem is the one suggestion for a period with nothing to unblock.
func weeklyMomentumItem(r WeeklyCareerReport) string {
	searched := r.Pipeline.AppliedInWin+r.Pipeline.MovedInWin+r.AIApply.Submitted+r.Inbox.OutboundSent+r.Interviews.CompletedCount > 0
	studied := r.Learning.StudyEventsCount+r.Learning.ProblemsSolvedWin > 0
	switch {
	case searched && studied:
		return "Momentum is healthy across both applications and study sessions — keep daily targets steady."
	case searched:
		return "Your search is moving — add a study session to stay ready for interviews."
	case studied:
		return "Your study is on track — send an application to put it to use."
	default:
		return "Nothing logged in this period yet — save a role or send one application to get started."
	}
}

func enrichWeeklyReportActionItems(r WeeklyCareerReport, meta *ResumeEnrichmentMetadata, highPriorityFollowUps int) WeeklyCareerReport {
	if highPriorityFollowUps > 0 {
		r.ActionItems = append([]string{
			fmt.Sprintf("You have %d high-priority follow-up(s) waiting in your outreach queue.", highPriorityFollowUps),
		}, r.ActionItems...)
	}
	if meta != nil {
		if meta.RoleCategory != "" && r.Pipeline.Saved == 0 && r.Pipeline.AppliedInWin == 0 {
			seniority := meta.SeniorityLevel
			if seniority == "" {
				seniority = "target"
			}
			r.ActionItems = append(r.ActionItems,
				fmt.Sprintf("Explore open %s positions matched to your %s background.", meta.RoleCategory, seniority))
		}
		if len(meta.TopSkills) > 0 && r.Learning.ProblemsSolvedWin == 0 {
			skillsStr := strings.Join(meta.TopSkills[:min(3, len(meta.TopSkills))], ", ")
			r.ActionItems = append(r.ActionItems,
				fmt.Sprintf("Practice your top technical skills (%s) with targeted Learn problems.", skillsStr))
		}
	}
	return r
}

func formatWeeklyReportMarkdown(r WeeklyCareerReport) string {
	var b strings.Builder
	b.WriteString(fmt.Sprintf("# LinearBits Weekly Career & Study Report (%dd window)\n", r.PeriodDays))
	b.WriteString(fmt.Sprintf("Window: %s to %s UTC\n\n", r.WindowStart.Format("2006-01-02"), r.WindowEnd.Format("2006-01-02")))

	b.WriteString("## Pipeline Summary\n")
	b.WriteString(fmt.Sprintf("- Applied in window: %d (Total active: %d applied, %d interviewing, %d offer(s))\n", r.Pipeline.AppliedInWin, r.Pipeline.Applied, r.Pipeline.Interviewing, r.Pipeline.Offers))
	b.WriteString(fmt.Sprintf("- Saved backlog: %d | Closed: %d | Stage transitions in window: %d\n\n", r.Pipeline.Saved, r.Pipeline.Rejected, r.Pipeline.MovedInWin))

	b.WriteString("## AI Apply & Inbox\n")
	b.WriteString(fmt.Sprintf("- AI Apply submitted: %d | Needs user: %d | Failed: %d | Active queue: %d\n", r.AIApply.Submitted, r.AIApply.NeedsUser, r.AIApply.Failed, r.AIApply.QueuedOrActive))
	b.WriteString(fmt.Sprintf("- Inbox inbound: %d | Outbound: %d | Interview signals detected: %d\n\n", r.Inbox.InboundReplies, r.Inbox.OutboundSent, r.Inbox.InterviewSignals))

	b.WriteString("## Learning & Readiness\n")
	b.WriteString(fmt.Sprintf("- Active study days: %d | Study events: %d | Problems solved in window: %d (%d cumulative)\n", r.Learning.ActiveStudyDays, r.Learning.StudyEventsCount, r.Learning.ProblemsSolvedWin, r.Learning.TotalSolved))
	b.WriteString(fmt.Sprintf("- Open Mistake Journal items: %d | Resumes in Vault: %d\n\n", r.Learning.OpenMistakes, r.Interviews.ResumesCount))

	if len(r.Channels) > 0 {
		b.WriteString("## Channels Used in Window\n")
		for _, c := range r.Channels {
			b.WriteString(fmt.Sprintf("- %s: %d\n", c.Channel, c.Count))
		}
		b.WriteString("\n")
	}

	b.WriteString("## Priority Next Actions\n")
	for _, item := range r.ActionItems {
		b.WriteString("- " + item + "\n")
	}
	return b.String()
}

func formatWeeklyReportCSV(r WeeklyCareerReport) string {
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	_ = w.Write([]string{"section", "metric", "value"})
	rows := [][3]string{
		{"meta", "period_days", strconv.Itoa(r.PeriodDays)},
		{"meta", "window_start", r.WindowStart.Format(time.RFC3339)},
		{"meta", "window_end", r.WindowEnd.Format(time.RFC3339)},
		{"pipeline", "saved", strconv.Itoa(r.Pipeline.Saved)},
		{"pipeline", "applied_total", strconv.Itoa(r.Pipeline.Applied)},
		{"pipeline", "applied_in_window", strconv.Itoa(r.Pipeline.AppliedInWin)},
		{"pipeline", "interviewing", strconv.Itoa(r.Pipeline.Interviewing)},
		{"pipeline", "offers", strconv.Itoa(r.Pipeline.Offers)},
		{"pipeline", "stage_moves_in_window", strconv.Itoa(r.Pipeline.MovedInWin)},
		{"ai_apply", "submitted", strconv.Itoa(r.AIApply.Submitted)},
		{"ai_apply", "needs_user", strconv.Itoa(r.AIApply.NeedsUser)},
		{"ai_apply", "failed", strconv.Itoa(r.AIApply.Failed)},
		{"inbox", "inbound_replies", strconv.Itoa(r.Inbox.InboundReplies)},
		{"inbox", "outbound_sent", strconv.Itoa(r.Inbox.OutboundSent)},
		{"inbox", "interview_signals", strconv.Itoa(r.Inbox.InterviewSignals)},
		{"learning", "active_study_days", strconv.Itoa(r.Learning.ActiveStudyDays)},
		{"learning", "study_events", strconv.Itoa(r.Learning.StudyEventsCount)},
		{"learning", "problems_solved_window", strconv.Itoa(r.Learning.ProblemsSolvedWin)},
		{"learning", "total_solved", strconv.Itoa(r.Learning.TotalSolved)},
		{"learning", "open_mistakes", strconv.Itoa(r.Learning.OpenMistakes)},
	}
	for _, row := range rows {
		_ = w.Write(row[:])
	}
	w.Flush()
	return buf.String()
}

// handleWeeklyCareerReport serves GET /api/jobs/reports/weekly (#11).
func (h *Handler) handleWeeklyCareerReport(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	days := 7
	if raw := strings.TrimSpace(r.URL.Query().Get("days")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			if n < 1 {
				n = 1
			} else if n > 90 {
				n = 90
			}
			days = n
		}
	}
	now := time.Now().UTC()
	since := now.Add(-time.Duration(days) * 24 * time.Hour)
	store, ok := h.repo.(weeklyReportStore)
	if !ok {
		report := finalizeWeeklyReport(WeeklyCareerReport{
			PeriodDays:  days,
			WindowStart: since,
			WindowEnd:   now,
			GeneratedAt: now,
			Channels:    []WeeklyChannelBreakdown{},
		})
		httputil.WriteJSON(w, http.StatusOK, report)
		return
	}
	report, err := store.QueryWeeklyCareerReport(ctx, p.ID, since, now, days)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "weekly report query failed")
		return
	}

	var meta *ResumeEnrichmentMetadata
	if vault, err := h.repo.GetApplicantProfile(ctx, p.ID); err == nil && vault != nil {
		if parsed, ok := readResumeEnrichmentMetadata(vault.Extra); ok && parsed.MappingHash != "" {
			meta = &parsed
		}
	}
	highPriorityFollowUps := 0
	if fq, ok := h.repo.(followUpQueueStore); ok {
		// Count what the outreach queue itself shows as priority 1: a bare
		// "past round" test counted rounds of any age and ones the user just
		// followed up on, which the queue (7-day window, 5-day suppression)
		// never lists, so the report promised items that were not there.
		if rows, err := fq.ListFollowUpCandidates(ctx, p.ID); err == nil {
			for _, item := range buildFollowUpQueue(rows, "", now) {
				if item.Priority == 1 {
					highPriorityFollowUps++
				}
			}
		}
	}
	report = enrichWeeklyReportActionItems(report, meta, highPriorityFollowUps)

	switch strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format"))) {
	case "csv":
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"linearbits-career-report-%dd.csv\"", days))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(formatWeeklyReportCSV(report)))
	case "markdown", "md":
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"linearbits-career-report-%dd.md\"", days))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(formatWeeklyReportMarkdown(report)))
	default:
		httputil.WriteJSON(w, http.StatusOK, report)
	}
}
