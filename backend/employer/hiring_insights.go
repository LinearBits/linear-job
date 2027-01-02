package employer

import (
	"context"
	"math"
	"net/http"
	"sort"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// HiringStageBottleneck flags an active candidate exceeding review SLA in a stage.
type HiringStageBottleneck struct {
	SubmissionID  string `json:"submissionId"`
	CandidateName string `json:"candidateName"`
	JobTitle      string `json:"jobTitle"`
	Stage         string `json:"stage"`
	DaysWaiting   int    `json:"daysWaiting"`
	AssigneeName  string `json:"assigneeName,omitempty"`
}

// ScorecardCalibrationItem compares panel scores across candidates to surface
// strong-hire consensus or high-variance split decisions.
type ScorecardCalibrationItem struct {
	SubmissionID   string  `json:"submissionId"`
	CandidateName  string  `json:"candidateName"`
	JobTitle       string  `json:"jobTitle"`
	ScorecardCount int     `json:"scorecardCount"`
	AverageScore   float64 `json:"averageScore"`
	ScoreSpread    int     `json:"scoreSpread"`
	Consensus      string  `json:"consensus"` // "strong_hire" | "aligned" | "split_decision" | "pass"
	Recommendation string  `json:"recommendation"`
}

// HiringInsightsReport is returned by GET /api/employer/organizations/{orgId}/hiring-insights.
type HiringInsightsReport struct {
	GeneratedAt          time.Time                  `json:"generatedAt"`
	OpenPostings         int                        `json:"openPostings"`
	TotalApplicants      int                        `json:"totalApplicants"`
	ActiveApplicants     int                        `json:"activeApplicants"`
	UnassignedCount      int                        `json:"unassignedCount"`
	SLABreachCount       int                        `json:"slaBreachCount"`
	StageCounts          map[string]int             `json:"stageCounts"`
	StageConversionRates map[string]float64         `json:"stageConversionRates"`
	Bottlenecks          []HiringStageBottleneck    `json:"bottlenecks"`
	Calibration          []ScorecardCalibrationItem `json:"calibration"`
	Recommendations      []string                   `json:"recommendations"`
}

type hiringInsightsStore interface {
	ListPostings(ctx context.Context, organizationID string) ([]Posting, error)
	ListApplicants(ctx context.Context, organizationID string, filter ApplicantFilter) (ApplicantPage, error)
	ListInterviewScorecardsBySubmissions(ctx context.Context, organizationID string, submissionIDs []string) (map[string][]InterviewScorecard, error)
}

func (h *Handler) handleHiringInsights(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	_, access, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	report, err := loadHiringInsightsReport(ctx, h.repo, access.OrganizationID, h.now().UTC())
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, report)
}

func loadHiringInsightsReport(ctx context.Context, store hiringInsightsStore, organizationID string, now time.Time) (HiringInsightsReport, error) {
	postings, err := store.ListPostings(ctx, organizationID)
	if err != nil {
		return HiringInsightsReport{}, err
	}
	page, err := store.ListApplicants(ctx, organizationID, ApplicantFilter{Limit: maxApplicantBoardSize})
	if err != nil {
		return HiringInsightsReport{}, err
	}

	submissionIDs := make([]string, 0)
	for _, app := range page.Applicants {
		if app.Stage == "interview" || app.Stage == "offer" || app.Stage == "hired" {
			submissionIDs = append(submissionIDs, app.ID)
		}
	}
	scorecardsBySubmission, err := store.ListInterviewScorecardsBySubmissions(ctx, organizationID, submissionIDs)
	if err != nil {
		return HiringInsightsReport{}, err
	}
	if scorecardsBySubmission == nil {
		scorecardsBySubmission = map[string][]InterviewScorecard{}
	}
	return computeHiringInsights(postings, page.Applicants, scorecardsBySubmission, now), nil
}

func computeHiringInsights(
	postings []Posting,
	applicants []Applicant,
	scorecards map[string][]InterviewScorecard,
	now time.Time,
) HiringInsightsReport {
	out := HiringInsightsReport{
		GeneratedAt:          now,
		TotalApplicants:      len(applicants),
		StageCounts:          map[string]int{},
		StageConversionRates: map[string]float64{},
		Bottlenecks:          []HiringStageBottleneck{},
		Calibration:          []ScorecardCalibrationItem{},
		Recommendations:      []string{},
	}

	for _, p := range postings {
		if p.Status == "published" {
			out.OpenPostings++
		}
	}

	progressedReview, progressedInterview, progressedOffer, hired := 0, 0, 0, 0
	for _, app := range applicants {
		out.StageCounts[app.Stage]++
		switch app.Stage {
		case "screening":
			progressedReview++
		case "interview":
			progressedReview++
			progressedInterview++
		case "offer":
			progressedReview++
			progressedInterview++
			progressedOffer++
		case "hired":
			progressedReview++
			progressedInterview++
			progressedOffer++
			hired++
		}

		isActive := app.Stage != "rejected" && app.Stage != "withdrawn" && app.Stage != "hired"
		if isActive {
			out.ActiveApplicants++
			if app.AssigneeProfileID == "" {
				out.UnassignedCount++
			}
			days := max(0, int(now.Sub(app.UpdatedAt).Hours()/24.0))
			if days >= 5 {
				out.SLABreachCount++
				out.Bottlenecks = append(out.Bottlenecks, HiringStageBottleneck{
					SubmissionID:  app.ID,
					CandidateName: app.CandidateName,
					JobTitle:      app.JobTitle,
					Stage:         app.Stage,
					DaysWaiting:   days,
					AssigneeName:  app.AssigneeDisplayName,
				})
			}
		}

		if scs := scorecards[app.ID]; len(scs) > 0 {
			minScore, maxScore, sum := 5, 1, 0
			strongYes, noVotes := 0, 0
			for _, sc := range scs {
				sum += sc.OverallScore
				if sc.OverallScore < minScore {
					minScore = sc.OverallScore
				}
				if sc.OverallScore > maxScore {
					maxScore = sc.OverallScore
				}
				if sc.Recommendation == "strong_yes" || sc.Recommendation == "yes" {
					strongYes++
				} else if sc.Recommendation == "no" || sc.Recommendation == "strong_no" {
					noVotes++
				}
			}
			avg := math.Round((float64(sum)/float64(len(scs)))*10) / 10
			spread := maxScore - minScore
			consensus := "aligned"
			rec := "Advance to next stage"
			switch {
			case spread >= 2 || (strongYes > 0 && noVotes > 0):
				consensus = "split_decision"
				rec = "Schedule 15-min calibration debrief across interviewers"
			case avg >= 4.2 && noVotes == 0:
				consensus = "strong_hire"
				rec = "Fast-track offer / final round"
			case avg < 2.8:
				consensus = "pass"
				rec = "Close loop promptly with respectful update"
			}
			out.Calibration = append(out.Calibration, ScorecardCalibrationItem{
				SubmissionID:   app.ID,
				CandidateName:  app.CandidateName,
				JobTitle:       app.JobTitle,
				ScorecardCount: len(scs),
				AverageScore:   avg,
				ScoreSpread:    spread,
				Consensus:      consensus,
				Recommendation: rec,
			})
		}
	}

	if len(applicants) > 0 {
		out.StageConversionRates["to_review_pct"] = math.Round((float64(progressedReview)*1000)/float64(len(applicants))) / 10
		out.StageConversionRates["to_interview_pct"] = math.Round((float64(progressedInterview)*1000)/float64(len(applicants))) / 10
		out.StageConversionRates["to_offer_pct"] = math.Round((float64(progressedOffer)*1000)/float64(len(applicants))) / 10
		out.StageConversionRates["to_hire_pct"] = math.Round((float64(hired)*1000)/float64(len(applicants))) / 10
	}

	sort.SliceStable(out.Bottlenecks, func(i, j int) bool {
		return out.Bottlenecks[i].DaysWaiting > out.Bottlenecks[j].DaysWaiting
	})
	if len(out.Bottlenecks) > 20 {
		out.Bottlenecks = out.Bottlenecks[:20]
	}
	sort.SliceStable(out.Calibration, func(i, j int) bool {
		return out.Calibration[i].AverageScore > out.Calibration[j].AverageScore
	})

	if out.SLABreachCount > 0 {
		out.Recommendations = append(out.Recommendations, "Review candidates waiting 5+ days in the same stage to protect offer acceptance rate.")
	}
	if out.UnassignedCount > 0 {
		out.Recommendations = append(out.Recommendations, "Assign owners to unassigned active applicants so no candidate stalls.")
	}
	for _, c := range out.Calibration {
		if c.Consensus == "split_decision" {
			out.Recommendations = append(out.Recommendations, "Panel split detected on "+c.CandidateName+" — hold a quick calibration sync.")
			break
		}
	}
	if len(out.Recommendations) == 0 {
		out.Recommendations = append(out.Recommendations, "Hiring pipeline is healthy with all active candidates inside SLA.")
	}
	return out
}
