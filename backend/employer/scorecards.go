package employer

import (
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

const (
	maxScorecardRubricItems = 12
	maxScorecardLabelChars  = 80
	maxScorecardNoteChars   = 500
	maxScorecardSummaryLen  = 4000
	maxScorecardStageLen    = 64
)

var validScorecardRecommendations = map[string]bool{
	"strong_yes": true,
	"yes":        true,
	"mixed":      true,
	"no":         true,
	"strong_no":  true,
}

// ScorecardCriterion is one rubric dimension scored during an interview stage.
type ScorecardCriterion struct {
	Label string `json:"label"`
	Score int    `json:"score"`
	Note  string `json:"note,omitempty"`
}

// InterviewScorecard is one reviewer's structured evaluation of an applicant.
type InterviewScorecard struct {
	ID                   string               `json:"id"`
	OrganizationID       string               `json:"organizationId"`
	PostingID            string               `json:"postingId"`
	SubmissionID         string               `json:"submissionId"`
	InterviewerProfileID string               `json:"interviewerProfileId"`
	Stage                string               `json:"stage"`
	OverallScore         int                  `json:"overallScore"`
	Recommendation       string               `json:"recommendation"`
	Rubric               []ScorecardCriterion `json:"rubric"`
	Summary              string               `json:"summary"`
	SubmittedAt          time.Time            `json:"submittedAt"`
	UpdatedAt            time.Time            `json:"updatedAt"`
}

// ScorecardSummary aggregates submitted scorecards for one candidate.
type ScorecardSummary struct {
	Count           int            `json:"count"`
	AverageScore    float64        `json:"averageScore"`
	Recommendations map[string]int `json:"recommendations"`
}

// UpsertScorecardInput holds validated scorecard write inputs.
type UpsertScorecardInput struct {
	Stage          string               `json:"stage"`
	OverallScore   int                  `json:"overallScore"`
	Recommendation string               `json:"recommendation"`
	Rubric         []ScorecardCriterion `json:"rubric"`
	Summary        string               `json:"summary"`
}

func validateScorecardInput(in UpsertScorecardInput) (UpsertScorecardInput, string) {
	out := UpsertScorecardInput{
		Stage:          strings.TrimSpace(in.Stage),
		OverallScore:   in.OverallScore,
		Recommendation: strings.ToLower(strings.TrimSpace(in.Recommendation)),
		Summary:        strings.TrimSpace(in.Summary),
		Rubric:         make([]ScorecardCriterion, 0, len(in.Rubric)),
	}
	if out.Stage == "" {
		out.Stage = "interview"
	}
	if utf8.RuneCountInString(out.Stage) > maxScorecardStageLen {
		return out, "Stage name must be 64 characters or fewer."
	}
	if out.OverallScore < 1 || out.OverallScore > 5 {
		return out, "Overall score must be between 1 and 5."
	}
	if !validScorecardRecommendations[out.Recommendation] {
		return out, "Choose a recommendation: strong_yes, yes, mixed, no, or strong_no."
	}
	if utf8.RuneCountInString(out.Summary) > maxScorecardSummaryLen {
		return out, "Summary must be 4,000 characters or fewer."
	}
	if len(in.Rubric) > maxScorecardRubricItems {
		return out, "Include at most 12 rubric criteria."
	}
	for _, item := range in.Rubric {
		label := strings.TrimSpace(item.Label)
		if label == "" || utf8.RuneCountInString(label) > maxScorecardLabelChars {
			return out, "Each rubric label needs 1 to 80 characters."
		}
		if item.Score < 1 || item.Score > 5 {
			return out, "Each rubric score must be between 1 and 5."
		}
		note := strings.TrimSpace(item.Note)
		if utf8.RuneCountInString(note) > maxScorecardNoteChars {
			return out, "Each rubric note must be 500 characters or fewer."
		}
		out.Rubric = append(out.Rubric, ScorecardCriterion{Label: label, Score: item.Score, Note: note})
	}
	return out, ""
}

func summarizeScorecards(cards []InterviewScorecard) ScorecardSummary {
	summary := ScorecardSummary{
		Count:           len(cards),
		Recommendations: map[string]int{},
	}
	if len(cards) == 0 {
		return summary
	}
	total := 0
	for _, c := range cards {
		total += c.OverallScore
		summary.Recommendations[c.Recommendation]++
	}
	summary.AverageScore = float64(total) / float64(len(cards))
	return summary
}

func (h *Handler) handleListScorecards(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("submissionId"), "applicant not found") {
		return
	}
	if err := h.repo.RequireApplicant(r.Context(), r.PathValue("orgId"), r.PathValue("submissionId")); err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	cards, err := h.repo.ListInterviewScorecards(r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"scorecards": cards,
		"summary":    summarizeScorecards(cards),
	})
}

func (h *Handler) handleUpsertScorecard(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("submissionId"), "applicant not found") {
		return
	}
	var raw UpsertScorecardInput
	if !decodeJSON(w, r, &raw) {
		return
	}
	input, msg := validateScorecardInput(raw)
	if msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	card, err := h.repo.UpsertInterviewScorecard(r.Context(), r.PathValue("orgId"), r.PathValue("submissionId"), p.ID, input)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"scorecard": card})
}

func (h *Handler) handleDeleteScorecard(w http.ResponseWriter, r *http.Request) {
	p, acc, ok := h.access(w, r, accessApplicants, true)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("submissionId"), "applicant not found") || !requireUUID(w, r, r.PathValue("scorecardId"), "scorecard not found") {
		return
	}
	deleted, err := h.repo.DeleteInterviewScorecard(
		r.Context(),
		r.PathValue("orgId"),
		r.PathValue("submissionId"),
		r.PathValue("scorecardId"),
		p.ID,
		acc.CanAdminister(),
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	if !deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "scorecard not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
