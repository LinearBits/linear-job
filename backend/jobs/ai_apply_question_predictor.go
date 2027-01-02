package jobs

import (
	"context"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
)

// PredictedQuestion represents one anticipated employer ATS form question and
// its pre-compiled answer from the candidate's Applicant Profile or Answer Library.
type PredictedQuestion struct {
	Key            string `json:"key"`
	Label          string `json:"label"`
	Category       string `json:"category"`
	FieldType      string `json:"fieldType"` // "text" | "yes_no" | "number" | "date" | "url" | "textarea"
	Required       bool   `json:"required"`
	Status         string `json:"status"` // "resolved" | "gap" | "manual_only"
	Source         string `json:"source"` // "profile" | "saved_answer" | "none"
	SuggestedValue string `json:"suggestedValue,omitempty"`
	FixHint        string `json:"fixHint,omitempty"`
	FixPath        string `json:"fixPath,omitempty"`
}

// PredictQuestionsResponse is returned by POST /api/jobs/ai-apply/predict-questions.
type PredictQuestionsResponse struct {
	ATS            ATSAdapterSpec      `json:"ats"`
	TotalQuestions int                 `json:"totalQuestions"`
	ResolvedCount  int                 `json:"resolvedCount"`
	GapCount       int                 `json:"gapCount"`
	ManualOnly     int                 `json:"manualOnlyCount"`
	CoveragePct    int                 `json:"coveragePct"`
	ReadyForAuto   bool                `json:"readyForAuto"`
	Questions      []PredictedQuestion `json:"questions"`
}

type predictedQuestionSpec struct {
	key       string
	label     string
	category  string
	fieldType string
	required  bool
	manual    bool
	fixHint   string
	fixPath   string
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "ai-apply-question-predictor",
		Group:       "apply",
		Description: "Pre-compiles ATS-specific screening questions and predicts answer gaps before queuing.",
		Workspace:   "apply",
		ModuleFlag:  jobcontract.FlagJobsAiApply,
		Endpoints:   []string{"POST /api/jobs/ai-apply/predict-questions"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("POST /api/jobs/ai-apply/predict-questions", h.handlePredictQuestions)
		},
	})
}

func (h *Handler) handlePredictQuestions(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	var body struct {
		URL         string   `json:"url"`
		Provider    string   `json:"provider"`
		Title       string   `json:"title"`
		Company     string   `json:"company"`
		Description string   `json:"description"`
		ExtraLabels []string `json:"extraQuestions"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	resp := h.predictScreeningQuestions(ctx, p.ID, body.URL, body.Provider, body.Title, body.Company, body.Description, body.ExtraLabels)
	writeNoStoreJSON(w, http.StatusOK, resp)
}

func (h *Handler) predictScreeningQuestions(
	ctx context.Context,
	profileID, rawURL, provider, title, company, description string,
	extraLabels []string,
) PredictQuestionsResponse {
	ats := LookupATSAdapter(rawURL, provider)
	var vault *ApplicantProfile
	var answers []Answer
	if h.repo != nil {
		vault, _ = h.repo.GetApplicantProfile(ctx, profileID)
		answers, _ = h.repo.ListAnswers(ctx, profileID)
	}
	savedByNorm := make(map[string]Answer, len(answers))
	for _, a := range answers {
		if norm := normalizeQuestion(a.Question); norm != "" && strings.TrimSpace(a.Answer) != "" {
			if _, exists := savedByNorm[norm]; !exists {
				savedByNorm[norm] = a
			}
		}
	}

	specs := atsScreeningTemplate(ats, title, company, description, extraLabels)
	items := make([]PredictedQuestion, 0, len(specs))
	resolved, gaps, manual := 0, 0, 0

	for _, spec := range specs {
		item := PredictedQuestion{
			Key:       spec.key,
			Label:     spec.label,
			Category:  spec.category,
			FieldType: spec.fieldType,
			Required:  spec.required,
			FixHint:   spec.fixHint,
			FixPath:   spec.fixPath,
		}
		if spec.manual {
			item.Status = "manual_only"
			item.Source = "none"
			manual++
			items = append(items, item)
			continue
		}

		if vault != nil {
			q := aiQuestion{Label: spec.label, Type: spec.fieldType}
			if val, ok := answerFromProfile(q, vault, ""); ok && strings.TrimSpace(val) != "" {
				item.Status = "resolved"
				item.Source = "profile"
				item.SuggestedValue = val
				resolved++
				items = append(items, item)
				continue
			}
		}
		if ans, ok := matchSavedScreeningAnswer(spec.label, savedByNorm); ok {
			item.Status = "resolved"
			item.Source = "saved_answer"
			item.SuggestedValue = ans.Answer
			resolved++
			items = append(items, item)
			continue
		}

		item.Status = "gap"
		item.Source = "none"
		gaps++
		items = append(items, item)
	}

	totalAuto := resolved + gaps
	coverage := 100
	if totalAuto > 0 {
		coverage = (resolved * 100) / totalAuto
	}
	return PredictQuestionsResponse{
		ATS:            ats,
		TotalQuestions: len(items),
		ResolvedCount:  resolved,
		GapCount:       gaps,
		ManualOnly:     manual,
		CoveragePct:    coverage,
		ReadyForAuto:   gaps == 0,
		Questions:      items,
	}
}

func matchSavedScreeningAnswer(label string, byNorm map[string]Answer) (Answer, bool) {
	norm := normalizeQuestion(label)
	if a, ok := byNorm[norm]; ok {
		return a, true
	}
	for k, a := range byNorm {
		if len(k) >= 12 && (strings.Contains(k, norm) || strings.Contains(norm, k)) {
			return a, true
		}
	}
	return Answer{}, false
}

func atsScreeningTemplate(ats ATSAdapterSpec, title, company, description string, extraLabels []string) []predictedQuestionSpec {
	specs := []predictedQuestionSpec{
		{key: "full_name", label: "Full Name", category: "identity", fieldType: "text", required: true, fixHint: "Add your full name in Applicant Profile.", fixPath: "/jobs/apply/profile"},
		{key: "phone", label: "Phone", category: "identity", fieldType: "text", required: true, fixHint: "Add your phone number in Applicant Profile.", fixPath: "/jobs/apply/profile"},
		{key: "location", label: "Location", category: "identity", fieldType: "text", required: true, fixHint: "Add your city and state in Applicant Profile.", fixPath: "/jobs/apply/profile"},
		{key: "linkedin", label: "LinkedIn Profile", category: "links", fieldType: "url", required: false, fixHint: "Add your LinkedIn URL in Applicant Profile.", fixPath: "/jobs/apply/profile"},
		{key: "work_auth", label: "Are you legally authorized to work in the United States?", category: "work_auth", fieldType: "yes_no", required: true, fixHint: "Set work authorization in Applicant Profile.", fixPath: "/jobs/apply/profile"},
		{key: "sponsorship", label: "Will you now or in the future require sponsorship for employment visa status?", category: "work_auth", fieldType: "yes_no", required: true, fixHint: "Set sponsorship preference in Applicant Profile.", fixPath: "/jobs/apply/profile"},
		{key: "salary", label: "Desired Salary", category: "compensation", fieldType: "number", required: false, fixHint: "Set your target salary in Applicant Profile.", fixPath: "/jobs/apply/profile"},
		{key: "start_date", label: "Earliest Start Date", category: "availability", fieldType: "text", required: false, fixHint: "Set start availability in Applicant Profile.", fixPath: "/jobs/apply/profile"},
	}

	switch ats.ID {
	case "workday", "icims", "taleo", "successfactors":
		specs = append(specs,
			predictedQuestionSpec{key: "how_heard", label: "How did you hear about us?", category: "referral", fieldType: "text", required: true, fixHint: "Save a default 'How did you hear about us?' answer.", fixPath: "/jobs/apply/profile"},
			predictedQuestionSpec{key: "prev_employed", label: "Have you previously worked for this company?", category: "history", fieldType: "yes_no", required: true, fixHint: "Verified automatically against your résumé when previously employed; otherwise reviewed by you.", fixPath: "/jobs/apply/profile"},
			predictedQuestionSpec{key: "legal_sig", label: "Electronic signature / legal attestation", category: "compliance", fieldType: "text", required: true, manual: true, fixHint: "AI Apply always pauses so you personally confirm legal attestations."},
		)
	case "ashby", "lever", "greenhouse":
		specs = append(specs,
			predictedQuestionSpec{key: "github_portfolio", label: "GitHub / Portfolio URL", category: "links", fieldType: "url", required: false, fixHint: "Add GitHub or portfolio link in Applicant Profile.", fixPath: "/jobs/apply/profile"},
			predictedQuestionSpec{key: "why_company", label: "Why are you interested in " + firstNonEmpty(company, "this role") + "?", category: "motivation", fieldType: "textarea", required: false, fixHint: "Generate a cover letter or save a reusable motivation pitch in Writing Kit.", fixPath: "/jobs/apply/profile"},
		)
	}

	descLower := strings.ToLower(description + " " + title)
	if strings.Contains(descLower, "clearance") || strings.Contains(descLower, "secret") || strings.Contains(descLower, "ts/sci") {
		specs = append(specs, predictedQuestionSpec{
			key: "clearance", label: "Security Clearance", category: "compliance", fieldType: "text", required: true,
			fixHint: "Add your security clearance status in Applicant Profile.", fixPath: "/jobs/apply/profile",
		})
	}
	if strings.Contains(descLower, "relocat") || strings.Contains(descLower, "on-site") || strings.Contains(descLower, "onsite") {
		specs = append(specs, predictedQuestionSpec{
			key: "relocate", label: "Are you willing to relocate?", category: "availability", fieldType: "yes_no", required: false,
			fixHint: "Add a relocation preference answer in Answer Library.", fixPath: "/jobs/apply/profile",
		})
	}

	seen := make(map[string]bool, len(specs))
	for _, s := range specs {
		seen[normalizeQuestion(s.label)] = true
	}
	for i, raw := range extraLabels {
		label := clampLen(strings.TrimSpace(raw), 200)
		norm := normalizeQuestion(label)
		if label == "" || seen[norm] {
			continue
		}
		seen[norm] = true
		specs = append(specs, predictedQuestionSpec{
			key: "custom_" + string(rune('a'+i%26)), label: label, category: "custom", fieldType: "text", required: true,
			fixHint: "Save an answer to this question in Answer Library before running AI Apply.", fixPath: "/jobs/apply/profile",
		})
		if len(specs) >= 24 {
			break
		}
	}
	return specs
}
