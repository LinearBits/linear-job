package jobs

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/access"
)

// FollowUpTouchStep is one scheduled step in a stage-aware 3-touch follow-up cadence.
type FollowUpTouchStep struct {
	StepNumber  int       `json:"stepNumber"`
	Label       string    `json:"label"`
	DayOffset   int       `json:"dayOffset"`
	SuggestedAt time.Time `json:"suggestedAt"`
	Channel     string    `json:"channel"` // "email" | "linkedin"
	Subject     string    `json:"subject"`
	Body        string    `json:"body"`
	DueNow      bool      `json:"dueNow"`
}

// FollowUpSequencePlan is returned by GET /api/jobs/applications/{id}/sequence.
type FollowUpSequencePlan struct {
	ApplicationID string              `json:"applicationId"`
	JobTitle      string              `json:"jobTitle"`
	JobCompany    string              `json:"jobCompany"`
	Status        string              `json:"status"`
	CadenceKind   string              `json:"cadenceKind"` // "fast_contract" | "interview_loop" | "standard_applied" | "offer_review"
	Steps         []FollowUpTouchStep `json:"steps"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "follow-up-sequence",
		Group:       "pipeline",
		Description: "Builds stage-aware 3-touch follow-up cadences tailored to role type, stage, and applied date.",
		Workspace:   "pipeline",
		Endpoints:   []string{"GET /api/jobs/applications/{id}/sequence"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/applications/{id}/sequence", h.handleFollowUpSequence)
		},
	})
}

func (h *Handler) handleFollowUpSequence(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	id, ok := requirePathUUID(w, r, "id", "application id")
	if !ok {
		return
	}
	app, err := h.repo.GetApplication(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not load application")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "application not found")
		return
	}
	sender := strings.TrimSpace(p.DisplayName)
	if prof, err := h.repo.GetApplicantProfile(ctx, p.ID); err == nil && prof != nil && strings.TrimSpace(prof.FullName) != "" {
		sender = strings.TrimSpace(prof.FullName)
	}
	if sender == "" {
		sender = "Candidate"
	}
	plan := buildFollowUpSequence(*app, sender, time.Now().UTC())
	writeNoStoreJSON(w, http.StatusOK, plan)
}

func buildFollowUpSequence(app Application, sender string, now time.Time) FollowUpSequencePlan {
	anchor := app.UpdatedAt
	if app.AppliedAt != nil && !app.AppliedAt.IsZero() && app.Status == "applied" {
		anchor = *app.AppliedAt
	}
	if anchor.IsZero() {
		anchor = now
	}
	role := firstNonEmpty(app.JobTitle, "the role")
	company := firstNonEmpty(app.JobCompany, "your team")

	cadenceKind := "standard_applied"
	offsets := [3]int{4, 9, 16}
	switch {
	case app.Status == "interviewing":
		cadenceKind = "interview_loop"
		offsets = [3]int{1, 5, 10}
	case app.Status == "offer":
		cadenceKind = "offer_review"
		offsets = [3]int{1, 3, 5}
	case app.EmploymentType == "contract" || app.EmploymentType == "part_time" || strings.EqualFold(app.Priority, "high"):
		cadenceKind = "fast_contract"
		offsets = [3]int{2, 5, 10}
	}

	stepSpec := []struct {
		label, channel, subject, body string
	}{
		{
			label:   "Touch 1 — Concise Check-In",
			channel: "email",
			subject: fmt.Sprintf("Following up: %s at %s", role, company),
			body: fmt.Sprintf(
				"Hi %s Recruiting Team,\n\nI recently submitted my application for the %s role and wanted to briefly reiterate my enthusiasm for %s. Please let me know if any additional context or work samples would be helpful as you review candidates.\n\nBest,\n%s",
				company, role, company, sender,
			),
		},
		{
			label:   "Touch 2 — Value-Add & Direct Outreach",
			channel: "linkedin",
			subject: fmt.Sprintf("Quick note on %s (%s)", role, company),
			body: fmt.Sprintf(
				"Hi — I applied for the %s opening at %s and noticed your team is tackling problems closely aligned with my recent production work. Happy to share a brief breakdown of how I've solved similar scaling/reliability challenges if useful. Appreciate your time!\n— %s",
				role, company, sender,
			),
		},
		{
			label:   "Touch 3 — Graceful Loop Closure",
			channel: "email",
			subject: fmt.Sprintf("Checking status — %s", role),
			body: fmt.Sprintf(
				"Hi %s Team,\n\nChecking in one last time on the %s opening. I remain very interested in %s; if the role has already moved forward or been filled, I completely understand and would love to stay in touch for future openings.\n\nWarm regards,\n%s",
				company, role, company, sender,
			),
		},
	}

	if cadenceKind == "interview_loop" {
		stepSpec[0].label = "Touch 1 — Post-Interview Thank You"
		stepSpec[0].subject = fmt.Sprintf("Thank you — %s conversation", role)
		stepSpec[0].body = fmt.Sprintf(
			"Hi %s Team,\n\nThank you for the thoughtful conversation about the %s role today. Hearing about your team's priorities made me even more excited about contributing at %s. Please let me know if I can clarify anything ahead of next steps.\n\nBest,\n%s",
			company, role, company, sender,
		)
	}

	steps := make([]FollowUpTouchStep, 0, len(stepSpec))
	for i, s := range stepSpec {
		at := anchor.AddDate(0, 0, offsets[i])
		steps = append(steps, FollowUpTouchStep{
			StepNumber:  i + 1,
			Label:       s.label,
			DayOffset:   offsets[i],
			SuggestedAt: at,
			Channel:     s.channel,
			Subject:     s.subject,
			Body:        s.body,
			DueNow:      !at.After(now),
		})
	}
	return FollowUpSequencePlan{
		ApplicationID: app.ID,
		JobTitle:      app.JobTitle,
		JobCompany:    app.JobCompany,
		Status:        app.Status,
		CadenceKind:   cadenceKind,
		Steps:         steps,
	}
}
