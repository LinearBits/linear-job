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

func finalizeWeeklyReport(r WeeklyCareerReport) WeeklyCareerReport {
	items := make([]string, 0, 5)
	if r.AIApply.NeedsUser > 0 {
		items = append(items, fmt.Sprintf("Unblock %d AI Apply run%s waiting for manual review or CAPTCHA completion.", r.AIApply.NeedsUser, pluralS(r.AIApply.NeedsUser)))
	}
	if r.Pipeline.Saved > 0 && r.Pipeline.AppliedInWin == 0 {
		items = append(items, fmt.Sprintf("You have %d saved role%s queued — convert top matches to applications this week.", r.Pipeline.Saved, pluralS(r.Pipeline.Saved)))
	}
	if r.Pipeline.Interviewing > 0 && r.Learning.StudyEventsCount == 0 {
		items = append(items, fmt.Sprintf("You have %d active interview loop%s — schedule a Learn mock session or problem set.", r.Pipeline.Interviewing, pluralS(r.Pipeline.Interviewing)))
	}
	if r.Learning.OpenMistakes > 0 {
		items = append(items, fmt.Sprintf("Review %d open item%s in your Mistake Journal before your next coding round.", r.Learning.OpenMistakes, pluralS(r.Learning.OpenMistakes)))
	}
	if r.Inbox.InboundReplies > 0 {
		replies := "replies"
		if r.Inbox.InboundReplies == 1 {
			replies = "reply"
		}
		items = append(items, fmt.Sprintf("Respond promptly to %d inbound recruiter/ATS email %s from this period.", r.Inbox.InboundReplies, replies))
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
			fmt.Sprintf("You have %d high-priority follow-up%s waiting in your outreach queue.", highPriorityFollowUps, pluralS(highPriorityFollowUps)),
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
	store := h.storesView().weeklyReportStore
	ok = store != nil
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
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "weekly report query failed")
		return
	}

	var meta *ResumeEnrichmentMetadata
	if vault, err := h.repo.GetApplicantProfile(ctx, p.ID); err == nil && vault != nil {
		if parsed, ok := readResumeEnrichmentMetadata(vault.Extra); ok && parsed.MappingHash != "" {
			meta = &parsed
		}
	}
	highPriorityFollowUps := 0
	if fq := h.storesView().followUpQueueStore; fq != nil { // Count what the outreach queue itself shows as priority 1: a bare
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
