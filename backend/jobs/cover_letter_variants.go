package jobs

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
)

// CoverLetterVariant is one complete, placeholder-free cover letter angle.
type CoverLetterVariant struct {
	ID              string   `json:"id"`
	Angle           string   `json:"angle"` // "executive_impact" | "technical_depth" | "mission_fit"
	Label           string   `json:"label"`
	Tone            string   `json:"tone"`
	WordCount       int      `json:"wordCount"`
	KeywordCoverage int      `json:"keywordCoveragePct"`
	MatchedSkills   []string `json:"matchedSkills"`
	Subject         string   `json:"subject"`
	Body            string   `json:"body"`
}

// CoverLetterVariantsResponse is returned by POST /api/jobs/cover-letters/variants.
type CoverLetterVariantsResponse struct {
	RoleTitle   string               `json:"roleTitle"`
	CompanyName string               `json:"companyName"`
	SenderName  string               `json:"senderName"`
	Variants    []CoverLetterVariant `json:"variants"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "cover-letter-variants",
		Group:       "writing",
		Description: "Generates three role-grounded, placeholder-free cover letter variants (Executive, Technical, Mission) side by side.",
		Workspace:   "apply",
		ModuleFlag:  jobcontract.FlagJobsWritingKit,
		Endpoints:   []string{"POST /api/jobs/cover-letters/variants"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("POST /api/jobs/cover-letters/variants", h.handleGenerateCoverLetterVariants)
		},
	})
}

func (h *Handler) handleGenerateCoverLetterVariants(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	var body struct {
		Title          string `json:"title"`
		Company        string `json:"company"`
		JobDescription string `json:"jobDescription"`
		Highlight      string `json:"highlight"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	role := clampLen(strings.TrimSpace(body.Title), maxTitleLen)
	company := clampLen(strings.TrimSpace(body.Company), maxTitleLen)
	desc := clampLen(strings.TrimSpace(body.JobDescription), aiApplyDescriptionLimit)
	if role == "" || company == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "validation_error", "Provide both title and company.")
		return
	}

	sender := strings.TrimSpace(p.DisplayName)
	if h.repo != nil {
		if prof, err := h.repo.GetApplicantProfile(ctx, p.ID); err == nil && prof != nil && strings.TrimSpace(prof.FullName) != "" {
			sender = strings.TrimSpace(prof.FullName)
		}
	}
	if sender == "" {
		sender = "Applicant"
	}

	jdSkills := SkillsForJob(role, "", desc, nil)
	matchedSkills := jdSkills
	if h.resumes != nil {
		rec := h.recommendResumesForJob(ctx, p.ID, JobMatchData{Title: role, CompanyName: company, Description: desc})
		if len(rec.Recommendations) > 0 && len(rec.Recommendations[0].MatchedSkills) > 0 {
			matchedSkills = rec.Recommendations[0].MatchedSkills
		}
	}

	variants := buildCoverLetterVariants(role, company, sender, strings.TrimSpace(body.Highlight), jdSkills, matchedSkills)
	writeNoStoreJSON(w, http.StatusOK, CoverLetterVariantsResponse{
		RoleTitle:   role,
		CompanyName: company,
		SenderName:  sender,
		Variants:    variants,
	})
}

func buildCoverLetterVariants(role, company, sender, highlight string, jdSkills, matchedSkills []string) []CoverLetterVariant {
	topSkills := matchedSkills
	if len(topSkills) > 4 {
		topSkills = topSkills[:4]
	}
	skillPhrase := "production engineering and cross-functional delivery"
	if len(topSkills) > 0 {
		skillPhrase = strings.Join(topSkills, ", ")
	}
	proofLine := "In my recent roles, I have owned high-reliability systems from architecture through launch, focusing on measurable latency, reliability, and customer impact."
	if highlight != "" {
		proofLine = "Most recently, " + strings.TrimSuffix(highlight, ".") + "."
	}

	specs := []struct {
		id, angle, label, tone, subject, body string
	}{
		{
			id:      "executive_impact",
			angle:   "executive_impact",
			label:   "Executive Impact",
			tone:    "concise",
			subject: fmt.Sprintf("%s — %s", role, sender),
			body: fmt.Sprintf(
				"Dear %s Hiring Team,\n\nI am applying for the %s position at %s. My background aligns directly with your core priorities around %s.\n\n%s\n\nI thrive in environments with clear ownership, fast iteration, and measurable outcomes, and I would welcome the chance to contribute immediately to %s's roadmap.\n\nThank you for your time and consideration.\n\nBest regards,\n%s",
				company, role, company, skillPhrase, proofLine, company, sender,
			),
		},
		{
			id:      "technical_depth",
			angle:   "technical_depth",
			label:   "Technical Deep-Dive",
			tone:    "direct",
			subject: fmt.Sprintf("Application: %s (%s)", role, sender),
			body: fmt.Sprintf(
				"Hello %s Engineering Team,\n\nThe %s opening stood out immediately because of its focus on %s.\n\n%s Beyond hands-on implementation, I prioritize clean abstractions, automated verification, and predictable operational behavior so teams ship faster without accumulating fragile complexity.\n\nI would enjoy walking through relevant architecture trade-offs and learning more about the technical challenges on your team at %s.\n\nBest,\n%s",
				company, role, skillPhrase, proofLine, company, sender,
			),
		},
		{
			id:      "mission_fit",
			angle:   "mission_fit",
			label:   "Mission & Collaboration",
			tone:    "warm",
			subject: fmt.Sprintf("Excited about %s at %s", role, company),
			body: fmt.Sprintf(
				"Hi %s Team,\n\nI have followed %s's work closely and am excited to apply for the %s role. Bringing hands-on experience in %s, I enjoy partnering closely across product, design, and engineering to turn ambiguous customer needs into dependable software.\n\n%s\n\nThank you for reviewing my application — I look forward to speaking with your team.\n\nWarm regards,\n%s",
				company, company, role, skillPhrase, proofLine, sender,
			),
		},
	}

	out := make([]CoverLetterVariant, 0, len(specs))
	for _, s := range specs {
		bodyLower := strings.ToLower(s.body)
		hits := 0
		for _, sk := range jdSkills {
			if strings.Contains(bodyLower, strings.ToLower(sk)) {
				hits++
			}
		}
		cov := 100
		if len(jdSkills) > 0 {
			cov = min(100, (hits*100)/len(jdSkills))
		}
		out = append(out, CoverLetterVariant{
			ID:              s.id,
			Angle:           s.angle,
			Label:           s.label,
			Tone:            s.tone,
			WordCount:       len(strings.Fields(s.body)),
			KeywordCoverage: cov,
			MatchedSkills:   nonNilSlice(topSkills),
			Subject:         s.subject,
			Body:            s.body,
		})
	}
	return out
}
