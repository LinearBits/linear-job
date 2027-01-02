package jobs

import (
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// CompareFitTarget is one job target to score all résumés against.
type CompareFitTarget struct {
	ApplicationID string `json:"applicationId,omitempty"`
	JobID         string `json:"jobId,omitempty"`
	Title         string `json:"title,omitempty"`
	Company       string `json:"company,omitempty"`
	Description   string `json:"description,omitempty"`
}

// CompareFitRow holds the head-to-head résumé rankings for one job target.
type CompareFitRow struct {
	ApplicationID     string                 `json:"applicationId,omitempty"`
	JobID             string                 `json:"jobId,omitempty"`
	Title             string                 `json:"title"`
	Company           string                 `json:"company"`
	WinnerResumeID    string                 `json:"winnerResumeId,omitempty"`
	WinnerResumeTitle string                 `json:"winnerResumeTitle,omitempty"`
	WinnerScore       int                    `json:"winnerScore"`
	ScoreSpread       int                    `json:"scoreSpread"`
	AttachedResumeID  string                 `json:"attachedResumeId,omitempty"`
	ShouldSwitch      bool                   `json:"shouldSwitch"`
	Rankings          []ResumeRecommendation `json:"rankings"`
}

// CompareFitMatrixResponse is returned by POST /api/jobs/resumes/compare-fit.
type CompareFitMatrixResponse struct {
	ResumeCount int             `json:"resumeCount"`
	TargetCount int             `json:"targetCount"`
	SwitchCount int             `json:"switchCount"`
	Rows        []CompareFitRow `json:"rows"`
}

const maxCompareFitTargets = 10

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "resume-compare-fit",
		Group:       "resumes",
		Description: "Head-to-head multi-résumé fit matrix across one or up to 10 target roles with switch recommendations.",
		Workspace:   "apply",
		ModuleFlag:  jobcontract.FlagJobsResumes,
		Endpoints:   []string{"POST /api/jobs/resumes/compare-fit"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("POST /api/jobs/resumes/compare-fit", h.handleCompareResumeFit)
		},
	})
}

func (h *Handler) handleCompareResumeFit(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	var body struct {
		Targets []CompareFitTarget `json:"targets"`
		// Single-target shorthand fields for ergonomic callers.
		ApplicationID string `json:"applicationId"`
		Title         string `json:"title"`
		Company       string `json:"company"`
		Description   string `json:"description"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	targets := body.Targets
	if len(targets) == 0 && (body.ApplicationID != "" || body.Title != "" || body.Description != "") {
		targets = []CompareFitTarget{{
			ApplicationID: body.ApplicationID,
			Title:         body.Title,
			Company:       body.Company,
			Description:   body.Description,
		}}
	}
	if len(targets) == 0 || len(targets) > maxCompareFitTargets {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "validation_error", "Provide between 1 and 10 job targets to compare.")
		return
	}

	snap := h.loadResumeRecommendSnapshot(ctx, p.ID)
	rows := make([]CompareFitRow, 0, len(targets))
	switchCount := 0

	for _, t := range targets {
		job := JobMatchData{
			ID:          strings.TrimSpace(t.JobID),
			Title:       clampLen(strings.TrimSpace(t.Title), maxTitleLen),
			CompanyName: clampLen(strings.TrimSpace(t.Company), maxTitleLen),
			Description: clampLen(strings.TrimSpace(t.Description), aiApplyDescriptionLimit),
		}
		attachedID := ""
		appID := strings.TrimSpace(t.ApplicationID)
		if appID != "" && h.repo != nil {
			if _, err := database.ParseUUID(appID); err == nil {
				if app, err := h.repo.GetApplication(ctx, appID, p.ID); err == nil && app != nil {
					if job.Title == "" {
						job.Title = app.JobTitle
					}
					if job.CompanyName == "" {
						job.CompanyName = app.JobCompany
					}
					if job.Description == "" {
						job.Description = app.CapturedDescription
					}
					if job.ID == "" {
						job.ID = app.JobID
					}
					if app.ResumeID != nil {
						attachedID = *app.ResumeID
					}
				}
			}
		}
		if job.Description == "" && job.ID != "" && h.repo != nil {
			if full, err := h.repo.GetJob(ctx, job.ID); err == nil && full != nil &&
				(full.OwnerProfileID == "" || full.OwnerProfileID == p.ID) {
				job.Description = full.Description
				if job.Title == "" {
					job.Title = full.Title
				}
				if job.CompanyName == "" {
					job.CompanyName = full.CompanyName
				}
			}
		}

		res := snap.recommend(job)
		row := CompareFitRow{
			ApplicationID:    appID,
			JobID:            job.ID,
			Title:            job.Title,
			Company:          job.CompanyName,
			AttachedResumeID: attachedID,
			Rankings:         res.Recommendations,
		}
		if len(res.Recommendations) > 0 {
			winner := res.Recommendations[0]
			last := res.Recommendations[len(res.Recommendations)-1]
			row.WinnerResumeID = winner.ResumeID
			row.WinnerResumeTitle = winner.Title
			row.WinnerScore = winner.Score
			row.ScoreSpread = winner.Score - last.Score
			if attachedID != "" && attachedID != winner.ResumeID {
				// Recommend switching when the winner beats the attached résumé by >= 5 points.
				for _, r := range res.Recommendations {
					if r.ResumeID == attachedID && winner.Score-r.Score >= 5 {
						row.ShouldSwitch = true
						switchCount++
						break
					}
				}
			}
		}
		rows = append(rows, row)
	}

	writeNoStoreJSON(w, http.StatusOK, CompareFitMatrixResponse{
		ResumeCount: len(snap.entries),
		TargetCount: len(rows),
		SwitchCount: switchCount,
		Rows:        rows,
	})
}
