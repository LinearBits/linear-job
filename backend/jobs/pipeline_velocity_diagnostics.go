package jobs

import (
	"fmt"
	"sort"
	"strings"
)

// JobTypeConversionStat compares reply/interview velocity across employment types.
type JobTypeConversionStat struct {
	EmploymentType    string   `json:"employmentType"`
	Label             string   `json:"label"`
	Submitted         int      `json:"submitted"`
	Responded         int      `json:"responded"`
	Interviews        int      `json:"interviews"`
	Offers            int      `json:"offers"`
	ResponseRate      float64  `json:"responseRate"`
	InterviewRate     float64  `json:"interviewRate"`
	MedianDaysToReply *float64 `json:"medianDaysToReply"`
}

// LeadSourceConversionStat compares outcomes by lead acquisition channel.
type LeadSourceConversionStat struct {
	LeadSource    string  `json:"leadSource"`
	Label         string  `json:"label"`
	Submitted     int     `json:"submitted"`
	Responded     int     `json:"responded"`
	Interviews    int     `json:"interviews"`
	Offers        int     `json:"offers"`
	ResponseRate  float64 `json:"responseRate"`
	InterviewRate float64 `json:"interviewRate"`
}

// FunnelDiagnosticTip is a concrete data-driven recommendation to land a job faster.
type FunnelDiagnosticTip struct {
	ID          string `json:"id"`
	Severity    string `json:"severity"` // "good" | "warn" | "info"
	Title       string `json:"title"`
	Detail      string `json:"detail"`
	ActionLabel string `json:"actionLabel,omitempty"`
	ActionPath  string `json:"actionPath,omitempty"`
}

type velocityTypeAgg struct {
	sub, resp, iv, offer int
	replyDays            []float64
}

type velocitySrcAgg struct {
	sub, resp, iv, offer int
}

func populateFunnelBreakdowns(
	report *PipelineVelocityReport,
	typeMap map[string]*velocityTypeAgg,
	srcMap map[string]*velocitySrcAgg,
	withOutreachSub, withOutreachIV, noOutreachSub, noOutreachIV, savedCount int,
) {
	empTypeLabels := map[string]string{
		"full_time":   "Full-time",
		"contract":    "Contract",
		"part_time":   "Part-time",
		"temporary":   "Temporary",
		"internship":  "Internship",
		"unspecified": "Unspecified",
	}
	for _, key := range []string{"full_time", "contract", "part_time", "temporary", "internship", "unspecified"} {
		ta, ok := typeMap[key]
		if !ok || ta.sub == 0 {
			continue
		}
		report.JobTypeConversion = append(report.JobTypeConversion, JobTypeConversionStat{
			EmploymentType:    key,
			Label:             empTypeLabels[key],
			Submitted:         ta.sub,
			Responded:         ta.resp,
			Interviews:        ta.iv,
			Offers:            ta.offer,
			ResponseRate:      safeRate(ta.resp, ta.sub),
			InterviewRate:     safeRate(ta.iv, ta.sub),
			MedianDaysToReply: medianFloat64(ta.replyDays),
		})
	}

	leadSourceLabels := map[string]string{
		"referral":          "Warm referral",
		"recruiter_inbound": "Recruiter inbound",
		"hiring_post":       "Hiring post",
		"staffing_agency":   "Staffing agency",
		"cold_outreach":     "Direct outreach",
		"company_site":      "Company careers",
		"job_board":         "Job board",
		"extension":         "Job Companion",
		"ai_apply":          "AI Apply",
		"email_forward":     "Email forward",
		"other":             "Other",
	}
	for src, sa := range srcMap {
		if sa.sub == 0 {
			continue
		}
		label := leadSourceLabels[src]
		if label == "" {
			label = src
		}
		report.LeadSourceConversion = append(report.LeadSourceConversion, LeadSourceConversionStat{
			LeadSource:    src,
			Label:         label,
			Submitted:     sa.sub,
			Responded:     sa.resp,
			Interviews:    sa.iv,
			Offers:        sa.offer,
			ResponseRate:  safeRate(sa.resp, sa.sub),
			InterviewRate: safeRate(sa.iv, sa.sub),
		})
	}
	sort.Slice(report.LeadSourceConversion, func(i, j int) bool {
		if report.LeadSourceConversion[i].InterviewRate != report.LeadSourceConversion[j].InterviewRate {
			return report.LeadSourceConversion[i].InterviewRate > report.LeadSourceConversion[j].InterviewRate
		}
		if report.LeadSourceConversion[i].Submitted != report.LeadSourceConversion[j].Submitted {
			return report.LeadSourceConversion[i].Submitted > report.LeadSourceConversion[j].Submitted
		}
		return report.LeadSourceConversion[i].LeadSource < report.LeadSourceConversion[j].LeadSource
	})

	report.DiagnosticTips = buildFunnelDiagnosticTips(*report, withOutreachSub, withOutreachIV, noOutreachSub, noOutreachIV, savedCount)
}

func buildFunnelDiagnosticTips(
	report PipelineVelocityReport,
	withOutreachSub, withOutreachIV, noOutreachSub, noOutreachIV, savedCount int,
) []FunnelDiagnosticTip {
	tips := make([]FunnelDiagnosticTip, 0, 5)
	if noOutreachSub >= 3 && (withOutreachSub == 0 || safeRate(withOutreachIV, withOutreachSub) >= safeRate(noOutreachIV, noOutreachSub)) {
		tips = append(tips, FunnelDiagnosticTip{
			ID:          "add-direct-outreach",
			Severity:    "warn",
			Title:       fmt.Sprintf("%d submitted role%s have no direct outreach or contact yet", noOutreachSub, pluralS(noOutreachSub)),
			Detail:      "Pair each priority application with a hiring manager or recruiter DM within 24 hours to escape ATS queues.",
			ActionLabel: "Find contacts",
			ActionPath:  "/jobs/pipeline/network",
		})
	}
	if len(report.JobTypeConversion) >= 2 {
		bestIdx := -1
		for i, jt := range report.JobTypeConversion {
			if jt.Submitted < 2 {
				continue
			}
			if bestIdx < 0 || jt.ResponseRate > report.JobTypeConversion[bestIdx].ResponseRate || (jt.ResponseRate == report.JobTypeConversion[bestIdx].ResponseRate && jt.InterviewRate > report.JobTypeConversion[bestIdx].InterviewRate) {
				bestIdx = i
			}
		}
		if bestIdx >= 0 && report.JobTypeConversion[bestIdx].ResponseRate > 0 {
			best := report.JobTypeConversion[bestIdx]
			tips = append(tips, FunnelDiagnosticTip{
				ID:          "fastest-job-type",
				Severity:    "good",
				Title:       fmt.Sprintf("%s roles are converting best (%.0f%% reply rate)", best.Label, best.ResponseRate),
				Detail:      fmt.Sprintf("Lean into %s searches while keeping your other tracks running.", strings.ToLower(best.Label)),
				ActionLabel: "Search " + best.Label,
				ActionPath:  "/jobs/search?employmentType=" + best.EmploymentType + "&sort=fresh",
			})
		}
	} else if report.SubmittedCount >= 5 {
		hasContract := false
		for _, jt := range report.JobTypeConversion {
			if jt.EmploymentType == "contract" || jt.EmploymentType == "part_time" {
				hasContract = true
				break
			}
		}
		if !hasContract {
			tips = append(tips, FunnelDiagnosticTip{
				ID:          "diversify-contract-parttime",
				Severity:    "info",
				Title:       "Add a Contract or Part-Time track to speed up interviews",
				Detail:      "Contract and fractional roles typically run shorter 1-2 round hiring loops than full-time enterprise roles.",
				ActionLabel: "Explore Contract",
				ActionPath:  "/jobs/search?employmentType=contract,part_time&sort=fresh",
			})
		}
	}
	if savedCount >= 5 {
		tips = append(tips, FunnelDiagnosticTip{
			ID:          "clear-saved-backlog",
			Severity:    "warn",
			Title:       fmt.Sprintf("%d saved role%s waiting to be submitted", savedCount, pluralS(savedCount)),
			Detail:      "Convert high-fit saved roles into submitted applications before postings close or hit 30 days.",
			ActionLabel: "Open Saved",
			ActionPath:  "/jobs/pipeline?status=saved",
		})
	}
	if report.SubmittedCount >= 8 && report.OverallReplyRate < 12 {
		tips = append(tips, FunnelDiagnosticTip{
			ID:          "boost-reply-rate",
			Severity:    "warn",
			Title:       fmt.Sprintf("Reply rate is %.0f%% across %d applications", report.OverallReplyRate, report.SubmittedCount),
			Detail:      "Focus on <24h postings, tailor your résumé top-third to missing JD keywords, and follow up directly on P1 roles.",
			ActionLabel: "Browse <24h Roles",
			ActionPath:  "/jobs/search?postedWithinDays=1&sort=fresh",
		})
	}
	return tips
}
