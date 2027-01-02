package jobs

import (
	"context"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/jobparse"
	"github.com/LinearBits/linear-job/jobs/policyrules"
)

// JDAnalysisRequest accepts any pasted job description and optional metadata.
type JDAnalysisRequest struct {
	Title       string `json:"title"`
	Company     string `json:"company"`
	Location    string `json:"location"`
	URL         string `json:"url"`
	Description string `json:"description"`
}

// JDCompensationSignal captures detected salary range transparency from JD text.
type JDCompensationSignal struct {
	Disclosed bool   `json:"disclosed"`
	Min       *int   `json:"min,omitempty"`
	Max       *int   `json:"max,omitempty"`
	Currency  string `json:"currency,omitempty"`
	Period    string `json:"period,omitempty"`
	Excerpt   string `json:"excerpt,omitempty"`
}

// JDFlag describes one risk, eligibility restriction, or credibility signal.
type JDFlag struct {
	Code     string `json:"code"`
	Severity string `json:"severity"` // "high" | "medium" | "info"
	Label    string `json:"label"`
	Detail   string `json:"detail"`
}

// JDAnalysisResult is returned by POST /api/jobs/analyze-jd (zero AI tokens).
type JDAnalysisResult struct {
	CleanTitle       string                 `json:"cleanTitle"`
	Seniority        string                 `json:"seniority"`
	WorkMode         string                 `json:"workMode"`
	EmploymentType   string                 `json:"employmentType"`
	ContractType     string                 `json:"contractType,omitempty"`
	WordCount        int                    `json:"wordCount"`
	QualityScore     int                    `json:"qualityScore"` // 0..100
	ATS              ATSAdapterSpec         `json:"ats"`
	Skills           []string               `json:"skills"`
	Compensation     JDCompensationSignal   `json:"compensation"`
	Sponsorship      string                 `json:"sponsorship"` // "yes" | "no" | "unknown"
	ClearanceReq     bool                   `json:"clearanceRequired"`
	CitizenshipReq   bool                   `json:"citizenshipRequired"`
	Flags            []JDFlag               `json:"flags"`
	BestResume       *ResumeRecommendation  `json:"bestResume,omitempty"`
	AllResumeMatches []ResumeRecommendation `json:"allResumeMatches"`
}

var (
	jdSalaryRangeRe = regexp.MustCompile(`(?i)(USD|\$|EUR|€|GBP|£|CAD|AUD)\s*([0-9]{2,3}(?:,[0-9]{3})+|[0-9]{2,3}\s*k)\s*(?:-|to|–|—)\s*(?:USD|\$|EUR|€|GBP|£|CAD|AUD)?\s*([0-9]{2,3}(?:,[0-9]{3})+|[0-9]{2,3}\s*k)`)
	jdHourlyRangeRe = regexp.MustCompile(`(?i)\$\s*([0-9]{2,3})\s*(?:-|to|–)\s*\$?\s*([0-9]{2,3})\s*(?:/\s*hr|per\s+hour|hourly)`)
)

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "jd-analyzer",
		Group:       "discover",
		Description: "Zero-token deep Job Description intelligence: skills, compensation transparency, policy flags, and résumé fit.",
		Workspace:   "discover",
		Endpoints:   []string{"POST /api/jobs/analyze-jd"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("POST /api/jobs/analyze-jd", h.handleAnalyzeJD)
		},
		ToolsFn: func(_ context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool {
			return []mcp.Tool{
				{
					Scope:       scopeRead,
					Name:        "analyze_job_description",
					Title:       "Analyze a job description",
					Description: "Extracts skills, compensation range, seniority, work mode, visa/clearance/scam flags, ATS adapter, and best matching résumé.",
					InputSchema: mcp.Input(mcp.Fields{
						"title":       mcp.Text("Role title.", 160),
						"company":     mcp.Text("Employer name.", 160),
						"location":    mcp.Text("Location text.", 120),
						"url":         mcp.Text("Posting URL.", 400),
						"description": mcp.Text("Job description text.", 15000),
					}, "description"),
					Annotations: mcp.ReadOnly(),
					Run: func(ctx context.Context, args map[string]any) (any, error) {
						return h.analyzeJobDescription(ctx, p.ID, JDAnalysisRequest{
							Title:       argString(args, "title"),
							Company:     argString(args, "company"),
							Location:    argString(args, "location"),
							URL:         argString(args, "url"),
							Description: argString(args, "description"),
						}), nil
					},
				},
			}
		},
	})
}

func (h *Handler) handleAnalyzeJD(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	var req JDAnalysisRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Description) == "" && strings.TrimSpace(req.Title) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "validation_error", "Paste a job description or title to analyze.")
		return
	}
	profileID := ""
	if p != nil && !p.IsAnonymous {
		profileID = p.ID
	}
	res := h.analyzeJobDescription(r.Context(), profileID, req)
	writeNoStoreJSON(w, http.StatusOK, res)
}

func (h *Handler) analyzeJobDescription(ctx context.Context, profileID string, req JDAnalysisRequest) JDAnalysisResult {
	title := jobparse.CleanJobTitle(clampLen(strings.TrimSpace(req.Title), maxTitleLen))
	desc := clampLen(strings.TrimSpace(req.Description), aiApplyDescriptionLimit)
	company := clampLen(strings.TrimSpace(req.Company), maxTitleLen)
	loc := clampLen(strings.TrimSpace(req.Location), maxShortFieldLen)

	combined := title + "\n" + desc
	skills := SkillsForJob(title, "", desc, nil)
	remote := jobparse.InferRemote(loc + " " + title)
	workMode := jobparse.DeriveWorkMode("", remote, loc, title, desc)
	seniority := jobparse.DeriveSeniority(title, "")
	empType := jobparse.DeriveEmploymentType("", title, desc)
	contractType := jobparse.DeriveContractType("", title, desc)

	policy := policyrules.Classify(combined)
	clearance, citizenship := policyrules.Restrictions(combined)
	sponsorship := "unknown"
	switch {
	case policy.SponsorshipNo:
		sponsorship = "no"
	case policy.SponsorshipYes:
		sponsorship = "yes"
	}

	comp := extractJDCompensation(desc)
	flags := []JDFlag{}
	quality := 70

	if policy.SponsorshipNo {
		flags = append(flags, JDFlag{Code: "no_sponsorship", Severity: "medium", Label: "No visa sponsorship", Detail: "Posting explicitly indicates employer will not sponsor work visas."})
	} else if policy.SponsorshipYes {
		flags = append(flags, JDFlag{Code: "sponsorship_yes", Severity: "info", Label: "Visa sponsorship offered", Detail: "Posting mentions sponsorship availability."})
	}
	if clearance {
		flags = append(flags, JDFlag{Code: "clearance_required", Severity: "high", Label: "Security clearance required", Detail: "Posting requires an active or eligible security clearance."})
	}
	if citizenship {
		flags = append(flags, JDFlag{Code: "citizenship_required", Severity: "medium", Label: "Citizenship requirement", Detail: "Posting restricts eligibility by citizenship or residency."})
	}
	if comp.Disclosed {
		quality += 15
	} else {
		quality -= 8
		flags = append(flags, JDFlag{Code: "no_salary_band", Severity: "info", Label: "Compensation not disclosed", Detail: "No salary or hourly range found in the description; verify band on the first recruiter screen."})
	}

	words := len(strings.Fields(desc))
	if words > 0 && words < 75 {
		quality -= 15
		flags = append(flags, JDFlag{Code: "thin_description", Severity: "medium", Label: "Very brief posting", Detail: "Under 75 words — verify role scope and employer legitimacy before sharing sensitive details."})
	} else if words >= 180 {
		quality += 10
	}

	lowerDesc := strings.ToLower(desc)
	if strings.Contains(lowerDesc, "telegram") || strings.Contains(lowerDesc, "whatsapp") || strings.Contains(lowerDesc, "wire transfer") || strings.Contains(lowerDesc, "buy your own equipment") {
		quality -= 35
		flags = append(flags, JDFlag{Code: "scam_signal", Severity: "high", Label: "Potential scam wording", Detail: "Contains messaging-app or equipment-payment patterns commonly flagged in recruitment scams."})
	}
	if strings.Contains(lowerDesc, "evergreen") || strings.Contains(lowerDesc, "pipeline requisition") || strings.Contains(lowerDesc, "building a talent pool") {
		quality -= 10
		flags = append(flags, JDFlag{Code: "evergreen_pool", Severity: "medium", Label: "Evergreen talent pool", Detail: "Role appears to be a continuous talent-pool posting rather than a single immediate headcount."})
	}

	ats := LookupATSAdapter(req.URL, "")
	var matches []ResumeRecommendation
	var best *ResumeRecommendation
	if profileID != "" && h.resumes != nil {
		rec := h.recommendResumesForJob(ctx, profileID, JobMatchData{
			Title: title, CompanyName: company, Description: desc,
		})
		matches = rec.Recommendations
		if len(matches) > 0 {
			top := matches[0]
			best = &top
		}
	}
	if matches == nil {
		matches = []ResumeRecommendation{}
	}

	return JDAnalysisResult{
		CleanTitle:       title,
		Seniority:        seniority,
		WorkMode:         workMode,
		EmploymentType:   empType,
		ContractType:     contractType,
		WordCount:        words,
		QualityScore:     min(max(quality, 0), 100),
		ATS:              ats,
		Skills:           nonNilSlice(skills),
		Compensation:     comp,
		Sponsorship:      sponsorship,
		ClearanceReq:     clearance,
		CitizenshipReq:   citizenship,
		Flags:            flags,
		BestResume:       best,
		AllResumeMatches: matches,
	}
}

func extractJDCompensation(text string) JDCompensationSignal {
	if m := jdHourlyRangeRe.FindStringSubmatch(text); len(m) == 3 {
		lo, _ := strconv.Atoi(m[1])
		hi, _ := strconv.Atoi(m[2])
		if lo >= 15 && hi >= lo && hi <= 500 {
			return JDCompensationSignal{Disclosed: true, Min: &lo, Max: &hi, Currency: "USD", Period: "hour", Excerpt: m[0]}
		}
	}
	if m := jdSalaryRangeRe.FindStringSubmatch(text); len(m) == 4 {
		lo := parseSalaryToken(m[2])
		hi := parseSalaryToken(m[3])
		if lo >= 20000 && hi >= lo && hi <= 2000000 {
			cur := "USD"
			switch strings.ToUpper(strings.TrimSpace(m[1])) {
			case "EUR", "€":
				cur = "EUR"
			case "GBP", "£":
				cur = "GBP"
			case "CAD":
				cur = "CAD"
			case "AUD":
				cur = "AUD"
			}
			return JDCompensationSignal{Disclosed: true, Min: &lo, Max: &hi, Currency: cur, Period: "year", Excerpt: m[0]}
		}
	}
	return JDCompensationSignal{Disclosed: false}
}

func parseSalaryToken(raw string) int {
	clean := strings.ToLower(strings.TrimSpace(raw))
	clean = strings.ReplaceAll(clean, ",", "")
	if strings.HasSuffix(clean, "k") {
		n, err := strconv.Atoi(strings.TrimSpace(strings.TrimSuffix(clean, "k")))
		if err == nil {
			return n * 1000
		}
		return 0
	}
	n, _ := strconv.Atoi(clean)
	return n
}
