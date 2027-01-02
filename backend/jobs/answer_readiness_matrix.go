package jobs

import (
	"context"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
)

// ReadinessDomainCheck reports readiness for one ATS screening category.
type ReadinessDomainCheck struct {
	DomainID        string   `json:"domainId"`
	Label           string   `json:"label"`
	Status          string   `json:"status"` // "ready" | "partial" | "missing"
	CoveredItems    int      `json:"coveredItems"`
	RequiredItems   int      `json:"requiredItems"`
	MissingPrompts  []string `json:"missingPrompts"`
	RecommendedPath string   `json:"recommendedPath"`
}

// AnswerReadinessMatrix is returned by GET /api/jobs/answers/readiness-matrix.
type AnswerReadinessMatrix struct {
	OverallScore  int                    `json:"overallScore"` // 0..100
	ReadyDomains  int                    `json:"readyDomains"`
	TotalDomains  int                    `json:"totalDomains"`
	SavedAnswers  int                    `json:"savedAnswers"`
	Domains       []ReadinessDomainCheck `json:"domains"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "answer-readiness-matrix",
		Group:       "writing",
		Description: "Audits Applicant Profile and Answer Library coverage across all 8 critical ATS screening domains.",
		Workspace:   "apply",
		ModuleFlag:  jobcontract.FlagJobsWritingKit,
		Endpoints:   []string{"GET /api/jobs/answers/readiness-matrix"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/answers/readiness-matrix", h.handleAnswerReadinessMatrix)
		},
	})
}

func (h *Handler) handleAnswerReadinessMatrix(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	matrix := h.computeAnswerReadinessMatrix(r.Context(), p.ID)
	writeNoStoreJSON(w, http.StatusOK, matrix)
}

func (h *Handler) computeAnswerReadinessMatrix(ctx context.Context, profileID string) AnswerReadinessMatrix {
	var vault *ApplicantProfile
	var answers []Answer
	if h.repo != nil {
		vault, _ = h.repo.GetApplicantProfile(ctx, profileID)
		answers, _ = h.repo.ListAnswers(ctx, profileID)
	}
	return buildAnswerReadinessMatrix(vault, answers)
}

func buildAnswerReadinessMatrix(vault *ApplicantProfile, answers []Answer) AnswerReadinessMatrix {
	hasAnswerMatching := func(keywords ...string) bool {
		for _, a := range answers {
			if strings.TrimSpace(a.Answer) == "" {
				continue
			}
			hay := strings.ToLower(a.Category + " " + a.Question)
			for _, kw := range keywords {
				if strings.Contains(hay, kw) {
					return true
				}
			}
		}
		return false
	}

	check := func(id, label string, checks []struct {
		ok     bool
		prompt string
	}) ReadinessDomainCheck {
		covered := 0
		missing := []string{}
		for _, c := range checks {
			if c.ok {
				covered++
			} else {
				missing = append(missing, c.prompt)
			}
		}
		status := "missing"
		if covered == len(checks) {
			status = "ready"
		} else if covered > 0 {
			status = "partial"
		}
		return ReadinessDomainCheck{
			DomainID:        id,
			Label:           label,
			Status:          status,
			CoveredItems:    covered,
			RequiredItems:   len(checks),
			MissingPrompts:  missing,
			RecommendedPath: "/jobs/apply/profile",
		}
	}

	v := vault
	if v == nil {
		v = &ApplicantProfile{}
	}

	domains := []ReadinessDomainCheck{
		check("identity", "Contact & Identity", []struct {
			ok     bool
			prompt string
		}{
			{strings.TrimSpace(v.FullName) != "", "Full legal name"},
			{strings.TrimSpace(v.Phone) != "", "Phone number"},
			{strings.TrimSpace(v.Location) != "" || strings.TrimSpace(v.City) != "", "Current city / location"},
		}),
		check("work_auth", "Work Authorization & Sponsorship", []struct {
			ok     bool
			prompt string
		}{
			{v.WorkAuthorized != nil, "Legally authorized to work?"},
			{v.NeedsSponsorship != nil, "Will you require visa sponsorship?"},
		}),
		check("compensation", "Compensation & Availability", []struct {
			ok     bool
			prompt string
		}{
			{strings.TrimSpace(v.SalaryExpectation) != "" || v.CurrentSalary != nil || hasAnswerMatching("salary", "compensation", "pay"), "Expected salary or hourly rate"},
			{strings.TrimSpace(v.StartMode) != "" || strings.TrimSpace(v.NoticePeriod) != "" || hasAnswerMatching("start", "notice", "available"), "Earliest start date / notice period"},
		}),
		check("links", "Links & Portfolio", []struct {
			ok     bool
			prompt string
		}{
			{strings.TrimSpace(v.LinkedInURL) != "", "LinkedIn profile URL"},
			{strings.TrimSpace(v.GitHubURL) != "" || strings.TrimSpace(v.PortfolioURL) != "", "GitHub or portfolio URL"},
		}),
		check("motivation", "Motivation & Role Fit", []struct {
			ok     bool
			prompt string
		}{
			{hasAnswerMatching("why", "interest", "motivat", "company"), "Why are you interested in this role?"},
			{hasAnswerMatching("hear about", "source", "referral"), "How did you hear about us?"},
		}),
		check("experience", "Technical Stack & Experience", []struct {
			ok     bool
			prompt string
		}{
			{strings.TrimSpace(v.EmploymentStatus) != "" || len(v.Certifications) > 0 || hasAnswerMatching("years of experience", "experience with"), "Employment status / years of professional experience"},
			{hasAnswerMatching("project", "proud", "challenge", "architecture", "system"), "Proudest technical project or system shipped"},
		}),
		check("relocation", "Location, Remote & Schedule", []struct {
			ok     bool
			prompt string
		}{
			{v.WillingToRelocate != nil || hasAnswerMatching("relocat", "commute", "hybrid", "remote"), "Willingness to relocate / hybrid schedule"},
		}),
		check("compliance", "Background & Voluntary Self-ID", []struct {
			ok     bool
			prompt string
		}{
			{strings.TrimSpace(v.SecurityClearance) != "" || hasAnswerMatching("clearance", "background", "18"), "Background check / clearance status"},
			{strings.TrimSpace(v.Gender) != "" || strings.TrimSpace(v.VeteranStatus) != "" || strings.TrimSpace(v.DisabilityStatus) != "", "Voluntary EEO preferences (or 'Decline to answer')"},
		}),
	}

	readyCount, totalCovered, totalRequired := 0, 0, 0
	for _, d := range domains {
		if d.Status == "ready" {
			readyCount++
		}
		totalCovered += d.CoveredItems
		totalRequired += d.RequiredItems
	}
	score := 0
	if totalRequired > 0 {
		score = (totalCovered * 100) / totalRequired
	}
	return AnswerReadinessMatrix{
		OverallScore: score,
		ReadyDomains: readyCount,
		TotalDomains: len(domains),
		SavedAnswers: len(answers),
		Domains:      domains,
	}
}
