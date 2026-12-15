package jobs

import (
	"context"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5/pgtype"
)

// PipelineStageDwell summarizes active volume and median time spent in one stage.
type PipelineStageDwell struct {
	Status      string   `json:"status"`
	Label       string   `json:"label"`
	ActiveCount int      `json:"activeCount"`
	MedianDays  *float64 `json:"medianDays"`
}

// PipelineTransitionStat tracks observed stage-to-stage movement and speed.
type PipelineTransitionStat struct {
	FromStatus string   `json:"fromStatus"`
	ToStatus   string   `json:"toStatus"`
	Count      int      `json:"count"`
	MedianDays *float64 `json:"medianDays"`
}

// ChannelConversionStat compares outcomes by submission channel.
type ChannelConversionStat struct {
	Channel       string  `json:"channel"`
	Label         string  `json:"label"`
	Submitted     int     `json:"submitted"`
	Interviews    int     `json:"interviews"`
	Offers        int     `json:"offers"`
	InterviewRate float64 `json:"interviewRate"`
	OfferRate     float64 `json:"offerRate"`
}

// MatchBandConversionStat shows how résumé match score correlates with interviews.
type MatchBandConversionStat struct {
	Band          string  `json:"band"`
	Submitted     int     `json:"submitted"`
	Responded     int     `json:"responded"`
	Interviews    int     `json:"interviews"`
	Offers        int     `json:"offers"`
	ResponseRate  float64 `json:"responseRate"`
	InterviewRate float64 `json:"interviewRate"`
}

// EmployerVelocityStat highlights employers that reply fastest.
type EmployerVelocityStat struct {
	Company          string   `json:"company"`
	Applications     int      `json:"applications"`
	Interviews       int      `json:"interviews"`
	MedianDaysToMove *float64 `json:"medianDaysToMove"`
}

// PipelineVelocityReport is returned by GET /api/jobs/analytics/velocity.
type PipelineVelocityReport struct {
	WindowDays           int                        `json:"windowDays"`
	TotalApplications    int                        `json:"totalApplications"`
	SubmittedCount       int                        `json:"submittedCount"`
	InterviewedCount     int                        `json:"interviewedCount"`
	OfferCount           int                        `json:"offerCount"`
	AcceptedCount        int                        `json:"acceptedCount"`
	OverallReplyRate     float64                    `json:"overallReplyRate"`
	StageDwell           []PipelineStageDwell       `json:"stageDwell"`
	Transitions          []PipelineTransitionStat   `json:"transitions"`
	ChannelConversion    []ChannelConversionStat    `json:"channelConversion"`
	JobTypeConversion    []JobTypeConversionStat    `json:"jobTypeConversion"`
	LeadSourceConversion []LeadSourceConversionStat `json:"leadSourceConversion"`
	MatchBandBreakdown   []MatchBandConversionStat  `json:"matchBandBreakdown"`
	FastestEmployers     []EmployerVelocityStat     `json:"fastestEmployers"`
	DiagnosticTips       []FunnelDiagnosticTip      `json:"diagnosticTips"`
}

type velocityAppRow struct {
	ID             string
	JobID          string
	Company        string
	Status         string
	AppliedAt      *time.Time
	CreatedAt      time.Time
	StageEnteredAt time.Time
	MatchScore     *int
	AIChannel      string
	EmploymentType string
	LeadSource     string
	HasOutreach    bool
}

type velocityTransitionRow struct {
	ApplicationID string
	FromStatus    string
	ToStatus      string
	CreatedAt     time.Time
}

type pipelineVelocityStore interface {
	QueryPipelineVelocityData(ctx context.Context, profileID string, since time.Time) ([]velocityAppRow, []velocityTransitionRow, error)
}

func (r *Repository) QueryPipelineVelocityData(ctx context.Context, profileID string, since time.Time) ([]velocityAppRow, []velocityTransitionRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, nil, err
	}
	appRows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(a.job_id::text, ''),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), 'Unknown employer'),
  a.status,
  a.applied_at,
  a.created_at,
  coalesce(a.stage_entered_at, a.pipeline_activity_at, a.applied_at, a.created_at),
  ms.score,
  coalesce((
    select r.channel
    from linear_job.jobtrace_ai_apply_runs r
    where r.application_id = a.id and r.profile_id = a.profile_id and r.status = 'submitted'
    order by r.finished_at desc nulls last, r.created_at desc
    limit 1
  ), ''),
  coalesce(nullif(a.employment_type, ''), coalesce(j.employment_type, '')),
  coalesce(a.lead_source, ''),
  (exists (select 1 from linear_job.jobtrace_application_contacts ac where ac.application_id = a.id)
   or exists (select 1 from linear_job.jobtrace_application_events e where e.application_id = a.id and e.profile_id = a.profile_id and e.kind = 'outreach'))
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
left join linear_job.jobtrace_match_scores ms on ms.job_id = a.job_id and ms.resume_id = a.resume_id
where a.profile_id = $1
  and coalesce(a.applied_at, a.created_at) >= $2
order by a.created_at desc
limit 5000`, pid, since)
	if err != nil {
		return nil, nil, err
	}
	defer appRows.Close()

	apps := make([]velocityAppRow, 0, 128)
	for appRows.Next() {
		var row velocityAppRow
		var appliedAt pgtype.Timestamptz
		var score pgtype.Int4
		if err := appRows.Scan(&row.ID, &row.JobID, &row.Company, &row.Status, &appliedAt, &row.CreatedAt, &row.StageEnteredAt, &score, &row.AIChannel, &row.EmploymentType, &row.LeadSource, &row.HasOutreach); err != nil {
			return nil, nil, err
		}
		row.AppliedAt = pgTimestamptzPtr(appliedAt)
		if score.Valid {
			v := int(score.Int32)
			row.MatchScore = &v
		}
		apps = append(apps, row)
	}
	if err := appRows.Err(); err != nil {
		return nil, nil, err
	}

	evRows, err := r.db.Pool().Query(ctx, `
select e.application_id::text, coalesce(e.from_status, ''), coalesce(e.to_status, ''), e.created_at
from linear_job.jobtrace_application_events e
join linear_job.jobtrace_applications a on a.id = e.application_id
where e.profile_id = $1
  and e.kind in ('stage_change', 'status_change')
  and coalesce(a.applied_at, a.created_at) >= $2
order by e.application_id, e.created_at asc
limit 20000`, pid, since)
	if err != nil {
		return nil, nil, err
	}
	defer evRows.Close()

	transitions := make([]velocityTransitionRow, 0, 256)
	for evRows.Next() {
		var tr velocityTransitionRow
		if err := evRows.Scan(&tr.ApplicationID, &tr.FromStatus, &tr.ToStatus, &tr.CreatedAt); err != nil {
			return nil, nil, err
		}
		transitions = append(transitions, tr)
	}
	return apps, transitions, evRows.Err()
}

func computePipelineVelocityReport(apps []velocityAppRow, transitions []velocityTransitionRow, windowDays int, now time.Time) PipelineVelocityReport {
	report := PipelineVelocityReport{
		WindowDays:           windowDays,
		TotalApplications:    len(apps),
		StageDwell:           []PipelineStageDwell{},
		Transitions:          []PipelineTransitionStat{},
		ChannelConversion:    []ChannelConversionStat{},
		JobTypeConversion:    []JobTypeConversionStat{},
		LeadSourceConversion: []LeadSourceConversionStat{},
		MatchBandBreakdown:   []MatchBandConversionStat{},
		FastestEmployers:     []EmployerVelocityStat{},
		DiagnosticTips:       []FunnelDiagnosticTip{},
	}

	stageOrder := []string{"saved", "applied", "interviewing", "offer", "accepted", "rejected", "no_response"}
	dwellDaysByStage := make(map[string][]float64, len(stageOrder))
	activeByStage := make(map[string]int, len(stageOrder))

	type chanAgg struct{ sub, iv, offer int }
	channelAgg := map[string]*chanAgg{
		"ai_apply_browser": {},
		"email_apply":      {},
		"manual":           {},
	}
	type bandAgg struct{ sub, resp, iv, offer int }
	bandOrder := []string{"85+", "70-84", "50-69", "<50", "unscored"}
	bandAggMap := make(map[string]*bandAgg, len(bandOrder))
	for _, b := range bandOrder {
		bandAggMap[b] = &bandAgg{}
	}

	eventsByApp := make(map[string][]velocityTransitionRow, len(apps))
	for _, tr := range transitions {
		eventsByApp[tr.ApplicationID] = append(eventsByApp[tr.ApplicationID], tr)
	}

	type empAgg struct {
		name string
		apps int
		ivs  int
		days []float64
	}
	empMap := map[string]*empAgg{}

	typeMap := map[string]*velocityTypeAgg{}
	srcMap := map[string]*velocitySrcAgg{}
	withOutreachSub, withOutreachIV := 0, 0
	noOutreachSub, noOutreachIV := 0, 0
	savedCount := 0

	repliedCount := 0
	for _, app := range apps {
		activeByStage[app.Status]++
		if !app.StageEnteredAt.IsZero() && now.After(app.StageEnteredAt) {
			dwellDaysByStage[app.Status] = append(dwellDaysByStage[app.Status], now.Sub(app.StageEnteredAt).Hours()/24.0)
		}

		isSubmitted := app.AppliedAt != nil || (app.Status != "saved" && app.Status != "tentative")
		hasInterview := app.Status == "interviewing" || app.Status == "offer" || app.Status == "accepted"
		hasOffer := app.Status == "offer" || app.Status == "accepted"
		hasReply := hasInterview || app.Status == "rejected"

		if !hasInterview {
			for _, tr := range eventsByApp[app.ID] {
				if tr.ToStatus == "interviewing" || tr.ToStatus == "offer" || tr.ToStatus == "accepted" {
					hasInterview = true
					hasReply = true
					break
				}
			}
		}

		if isSubmitted {
			report.SubmittedCount++
			if app.HasOutreach {
				withOutreachSub++
				if hasInterview {
					withOutreachIV++
				}
			} else {
				noOutreachSub++
				if hasInterview {
					noOutreachIV++
				}
			}
			empTypeKey := firstNonBlank(app.EmploymentType, "unspecified")
			ta := typeMap[empTypeKey]
			if ta == nil {
				ta = &velocityTypeAgg{}
				typeMap[empTypeKey] = ta
			}
			ta.sub++
			if hasReply {
				ta.resp++
			}
			if hasInterview {
				ta.iv++
			}
			if hasOffer {
				ta.offer++
			}
			srcKey := app.LeadSource
			if srcKey == "" {
				if app.AIChannel != "" {
					srcKey = "ai_apply"
				} else {
					srcKey = "job_board"
				}
			}
			sa := srcMap[srcKey]
			if sa == nil {
				sa = &velocitySrcAgg{}
				srcMap[srcKey] = sa
			}
			sa.sub++
			if hasReply {
				sa.resp++
			}
			if hasInterview {
				sa.iv++
			}
			if hasOffer {
				sa.offer++
			}
			if hasReply {
				repliedCount++
			}
			if hasInterview {
				report.InterviewedCount++
			}
			if hasOffer {
				report.OfferCount++
			}
			if app.Status == "accepted" {
				report.AcceptedCount++
			}

			ch := "manual"
			if app.AIChannel == "browser" {
				ch = "ai_apply_browser"
			} else if app.AIChannel == "email" {
				ch = "email_apply"
			}
			ca := channelAgg[ch]
			ca.sub++
			if hasInterview {
				ca.iv++
			}
			if hasOffer {
				ca.offer++
			}

			band := "unscored"
			if app.MatchScore != nil {
				switch {
				case *app.MatchScore >= 85:
					band = "85+"
				case *app.MatchScore >= 70:
					band = "70-84"
				case *app.MatchScore >= 50:
					band = "50-69"
				default:
					band = "<50"
				}
			}
			ba := bandAggMap[band]
			ba.sub++
			if hasReply {
				ba.resp++
			}
			if hasInterview {
				ba.iv++
			}
			if hasOffer {
				ba.offer++
			}

			empKey := normalizeEmployerKey(app.Company)
			if empKey != "" {
				ea, ok := empMap[empKey]
				if !ok {
					ea = &empAgg{name: app.Company}
					empMap[empKey] = ea
				}
				ea.apps++
				if hasInterview {
					ea.ivs++
				}
			}
		} else if app.Status == "saved" {
			savedCount++
		}
	}

	report.OverallReplyRate = safeRate(repliedCount, report.SubmittedCount)

	// Walk ordered transitions per application to measure transition dwell & employer speed.
	type transKey struct{ from, to string }
	transCounts := map[transKey]int{}
	transDurations := map[transKey][]float64{}
	appByID := make(map[string]velocityAppRow, len(apps))
	for _, app := range apps {
		appByID[app.ID] = app
	}
	for appID, evs := range eventsByApp {
		app := appByID[appID]
		empKey := normalizeEmployerKey(app.Company)
		var prevAt *time.Time
		var appliedAt *time.Time
		if app.AppliedAt != nil {
			appliedAt = app.AppliedAt
		}
		for _, ev := range evs {
			from := strings.TrimSpace(ev.FromStatus)
			to := strings.TrimSpace(ev.ToStatus)
			if to == "" || from == to {
				t := ev.CreatedAt
				prevAt = &t
				continue
			}
			if from != "" {
				k := transKey{from: from, to: to}
				transCounts[k]++
				if prevAt != nil && !ev.CreatedAt.Before(*prevAt) {
					days := ev.CreatedAt.Sub(*prevAt).Hours() / 24.0
					transDurations[k] = append(transDurations[k], days)
					dwellDaysByStage[from] = append(dwellDaysByStage[from], days)
				}
			}
			if to == "applied" && appliedAt == nil {
				t := ev.CreatedAt
				appliedAt = &t
			}
			if (to == "interviewing" || to == "offer" || to == "rejected") && appliedAt != nil && !ev.CreatedAt.Before(*appliedAt) {
				replyD := ev.CreatedAt.Sub(*appliedAt).Hours() / 24.0
				if ea, ok := empMap[empKey]; ok {
					ea.days = append(ea.days, replyD)
				}
				empTypeKey := firstNonBlank(app.EmploymentType, "unspecified")
				if ta, ok := typeMap[empTypeKey]; ok {
					ta.replyDays = append(ta.replyDays, replyD)
				}
			}
			t := ev.CreatedAt
			prevAt = &t
		}
	}

	for _, st := range stageOrder {
		report.StageDwell = append(report.StageDwell, PipelineStageDwell{
			Status:      st,
			Label:       applicationStatusLabel(st),
			ActiveCount: activeByStage[st],
			MedianDays:  medianFloat64(dwellDaysByStage[st]),
		})
	}

	for k, count := range transCounts {
		report.Transitions = append(report.Transitions, PipelineTransitionStat{
			FromStatus: k.from,
			ToStatus:   k.to,
			Count:      count,
			MedianDays: medianFloat64(transDurations[k]),
		})
	}
	sort.Slice(report.Transitions, func(i, j int) bool {
		if report.Transitions[i].Count != report.Transitions[j].Count {
			return report.Transitions[i].Count > report.Transitions[j].Count
		}
		return report.Transitions[i].FromStatus < report.Transitions[j].FromStatus
	})

	channelLabels := map[string]string{
		"ai_apply_browser": "AI Apply (Browser)",
		"email_apply":      "Email Apply",
		"manual":           "Manual / Direct",
	}
	for _, ch := range []string{"ai_apply_browser", "email_apply", "manual"} {
		ca := channelAgg[ch]
		report.ChannelConversion = append(report.ChannelConversion, ChannelConversionStat{
			Channel:       ch,
			Label:         channelLabels[ch],
			Submitted:     ca.sub,
			Interviews:    ca.iv,
			Offers:        ca.offer,
			InterviewRate: safeRate(ca.iv, ca.sub),
			OfferRate:     safeRate(ca.offer, ca.sub),
		})
	}

	for _, band := range bandOrder {
		ba := bandAggMap[band]
		report.MatchBandBreakdown = append(report.MatchBandBreakdown, MatchBandConversionStat{
			Band:          band,
			Submitted:     ba.sub,
			Responded:     ba.resp,
			Interviews:    ba.iv,
			Offers:        ba.offer,
			ResponseRate:  safeRate(ba.resp, ba.sub),
			InterviewRate: safeRate(ba.iv, ba.sub),
		})
	}

	for _, ea := range empMap {
		if len(ea.days) == 0 {
			continue
		}
		report.FastestEmployers = append(report.FastestEmployers, EmployerVelocityStat{
			Company:          ea.name,
			Applications:     ea.apps,
			Interviews:       ea.ivs,
			MedianDaysToMove: medianFloat64(ea.days),
		})
	}
	sort.Slice(report.FastestEmployers, func(i, j int) bool {
		di, dj := *report.FastestEmployers[i].MedianDaysToMove, *report.FastestEmployers[j].MedianDaysToMove
		if di != dj {
			return di < dj
		}
		return report.FastestEmployers[i].Applications > report.FastestEmployers[j].Applications
	})
	if len(report.FastestEmployers) > 8 {
		report.FastestEmployers = report.FastestEmployers[:8]
	}

	populateFunnelBreakdowns(&report, typeMap, srcMap, withOutreachSub, withOutreachIV, noOutreachSub, noOutreachIV, savedCount)
	return report
}

func (h *Handler) handlePipelineVelocity(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.repo.(pipelineVelocityStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	days := 90
	if raw := strings.TrimSpace(r.URL.Query().Get("days")); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v >= 7 && v <= 365 {
			days = v
		}
	}
	now := time.Now().UTC()
	since := now.Add(-time.Duration(days) * 24 * time.Hour)
	apps, transitions, err := store.QueryPipelineVelocityData(r.Context(), p.ID, since)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "velocity query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, computePipelineVelocityReport(apps, transitions, days, now))
}
