package jobs

import (
	"context"
	"net/http"
	"net/url"
	"sort"
	"strings"

	"github.com/LinearBits/linear-job/access"
)

// ATSAdapterSpec declaratively describes one Applicant Tracking System
// supported by Linear Jobs and Job Companion. Adding an ATS requires only one
// entry here and in the extension registry.
type ATSAdapterSpec struct {
	ID                   string   `json:"id"`
	Label                string   `json:"label"`
	HostSuffixes         []string `json:"hostSuffixes"`
	AutomationTier       string   `json:"automationTier"` // "native" | "full" | "assisted" | "board_redirect"
	RequiresAccount      bool     `json:"requiresAccount"`
	SupportsResumeUpload bool     `json:"supportsResumeUpload"`
	SupportsCoverLetter  bool     `json:"supportsCoverLetter"`
	SupportsPhotoUpload  bool     `json:"supportsPhotoUpload"`
	TypicalFillSeconds   int      `json:"typicalFillSeconds"`
	TypicalQuestions     []string `json:"typicalQuestions"`
	CommonGotchas        []string `json:"commonGotchas"`
	Tips                 []string `json:"tips"`
	// Live personal telemetry fields populated per-request when available.
	Attempts     int      `json:"attempts,omitempty"`
	SuccessRate  *float64 `json:"successRate,omitempty"`
	AvgDurationS *int     `json:"avgDurationSeconds,omitempty"`
}

var builtInATSAdapters = []ATSAdapterSpec{
	{
		ID: "linearbits", Label: "LinearBits Hiring (First-Party)",
		HostSuffixes: []string{"linearbits.com"}, AutomationTier: "native",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 5,
		TypicalQuestions:   []string{"Role screening questions", "Availability"},
		Tips:               []string{"Instant first-party submission with live stage sync and recruiter chat."},
	},
	{
		ID: "greenhouse", Label: "Greenhouse",
		HostSuffixes: []string{"greenhouse.io", "grnh.se"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 35,
		TypicalQuestions:   []string{"Work authorization", "Sponsorship", "LinkedIn URL", "Salary expectations", "Voluntary EEO"},
		CommonGotchas:      []string{"Some employers embed Greenhouse inside an iframe with an email security code."},
		Tips:               []string{"Keep your Apply Inbox active so Greenhouse verification codes auto-fill."},
	},
	{
		ID: "lever", Label: "Lever",
		HostSuffixes: []string{"lever.co"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 30,
		TypicalQuestions:   []string{"Current company", "LinkedIn / GitHub / Portfolio", "Work authorization", "Additional information"},
		CommonGotchas:      []string{"Occasional hCaptcha check on high-volume postings."},
		Tips:               []string{"Lever parses your attached PDF résumé into the top header automatically."},
	},
	{
		ID: "ashby", Label: "Ashby",
		HostSuffixes: []string{"ashbyhq.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 28,
		TypicalQuestions:   []string{"Work authorization", "Location / timezone", "Why this company?", "GitHub / Portfolio"},
		CommonGotchas:      []string{"Custom yes/no pill toggles require exact option text."},
		Tips:               []string{"Fast single-page React form; great success rate with AI Apply."},
	},
	{
		ID: "workday", Label: "Workday",
		HostSuffixes: []string{"myworkdayjobs.com", "myworkdaysite.com"}, AutomationTier: "full",
		RequiresAccount: true, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 95,
		TypicalQuestions:   []string{"Account creation & email verify", "Previous employer check", "Work history", "Work authorization", "Sponsorship", "Voluntary self-ID"},
		CommonGotchas:      []string{"Each employer tenant needs its own portal account and password.", "Multi-step wizard with strict password rules."},
		Tips:               []string{"AI Apply generates a unique encrypted password per employer tenant and saves it in your Portal Vault."},
	},
	{
		ID: "smartrecruiters", Label: "SmartRecruiters",
		HostSuffixes: []string{"smartrecruiters.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: true,
		TypicalFillSeconds: 45,
		TypicalQuestions:   []string{"Contact details", "Work experience", "Message to hiring manager", "Privacy consent"},
		CommonGotchas:      []string{"Multi-page wizard may validate work experience date overlaps."},
		Tips:               []string{"Complete City and LinkedIn in your Applicant Profile for smooth auto-advance."},
	},
	{
		ID: "bamboohr", Label: "BambooHR",
		HostSuffixes: []string{"bamboohr.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 32,
		TypicalQuestions:   []string{"Desired salary", "Available start date", "Address", "Website / LinkedIn"},
		Tips:               []string{"Clean single-page form; keep desired salary and start availability filled in your profile."},
	},
	{
		ID: "workable", Label: "Workable",
		HostSuffixes: []string{"workable.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: true,
		TypicalFillSeconds: 38,
		TypicalQuestions:   []string{"Phone number", "Location", "Summary", "Role screening questions"},
		Tips:               []string{"Supports quick résumé upload plus custom screening answers."},
	},
	{
		ID: "rippling", Label: "Rippling ATS",
		HostSuffixes: []string{"rippling.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 34,
		TypicalQuestions:   []string{"Work authorization", "Sponsorship", "LinkedIn", "Expected compensation"},
		Tips:               []string{"Modern single-page form with clean labels."},
	},
	{
		ID: "icims", Label: "iCIMS",
		HostSuffixes: []string{"icims.com"}, AutomationTier: "assisted",
		RequiresAccount: true, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 110,
		TypicalQuestions:   []string{"Email verification / account", "Work history", "EEO & veteran status", "Availability"},
		CommonGotchas:      []string{"Heavy nested iframes and mandatory account creation."},
		Tips:               []string{"Watch for email verification codes in your Apply Inbox."},
	},
	{
		ID: "taleo", Label: "Oracle Taleo",
		HostSuffixes: []string{"taleo.net"}, AutomationTier: "assisted",
		RequiresAccount: true, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 130,
		TypicalQuestions:   []string{"Account login", "Full employment history", "Education dates", "E-signature"},
		CommonGotchas:      []string{"Legacy multi-step form with mandatory legal e-signature."},
		Tips:               []string{"AI Apply pauses cleanly at legal e-signatures so you sign yourself."},
	},
	{
		ID: "oraclehcm", Label: "Oracle Cloud HCM",
		HostSuffixes: []string{"oraclecloud.com"}, AutomationTier: "assisted",
		RequiresAccount: true, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 105,
		TypicalQuestions:   []string{"Email OTP verification", "Address", "Work auth", "E-signature"},
		CommonGotchas:      []string{"Sends a 6-digit verification PIN before opening the form."},
		Tips:               []string{"Ensure your Apply Inbox is active to capture the verification PIN automatically."},
	},
	{
		ID: "successfactors", Label: "SAP SuccessFactors",
		HostSuffixes: []string{"successfactors.com", "successfactors.eu", "sapsf.com", "sapsf.eu"}, AutomationTier: "assisted",
		RequiresAccount: true, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 115,
		TypicalQuestions:   []string{"Portal account", "Country of residence", "Notice period", "Data privacy"},
		Tips:               []string{"Keep structured address and country filled in Applicant Profile."},
	},
	{
		ID: "jobvite", Label: "Jobvite",
		HostSuffixes: []string{"jobvite.com"}, AutomationTier: "assisted",
		RequiresAccount: true, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 70,
		TypicalQuestions:   []string{"Contact info", "Work auth", "Referral source"},
		Tips:               []string{"Check if the employer requires a portal password."},
	},
	{
		ID: "breezy", Label: "Breezy HR",
		HostSuffixes: []string{"breezy.hr"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 30,
		TypicalQuestions:   []string{"Full name", "Email & phone", "Résumé", "Cover letter"},
	},
	{
		ID: "recruitee", Label: "Recruitee",
		HostSuffixes: []string{"recruitee.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: true,
		TypicalFillSeconds: 32,
		TypicalQuestions:   []string{"Contact details", "LinkedIn", "Motivational letter", "GDPR consent"},
	},
	{
		ID: "personio", Label: "Personio",
		HostSuffixes: []string{"personio.de", "personio.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 35,
		TypicalQuestions:   []string{"Available from", "Expected salary", "Notice period", "Privacy policy"},
	},
	{
		ID: "pinpoint", Label: "Pinpoint",
		HostSuffixes: []string{"pinpointhq.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 30,
		TypicalQuestions:   []string{"Contact details", "Work auth", "Screening questions"},
	},
	{
		ID: "dover", Label: "Dover",
		HostSuffixes: []string{"dover.com", "dover.io"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 28,
		TypicalQuestions:   []string{"LinkedIn", "GitHub", "Why this role?"},
	},
	{
		ID: "gem", Label: "Gem",
		HostSuffixes: []string{"gem.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 28,
		TypicalQuestions:   []string{"Work authorization", "LinkedIn", "Preferred location"},
	},
	{
		ID: "eightfold", Label: "Eightfold AI",
		HostSuffixes: []string{"eightfold.ai"}, AutomationTier: "assisted",
		RequiresAccount: true, SupportsResumeUpload: true, SupportsCoverLetter: false, SupportsPhotoUpload: false,
		TypicalFillSeconds: 85,
		TypicalQuestions:   []string{"Account login", "Résumé parse confirmation", "Work auth"},
	},
	{
		ID: "jazzhr", Label: "JazzHR",
		HostSuffixes: []string{"applytojob.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 35,
		TypicalQuestions:   []string{"Contact details", "Desired pay", "Earliest start date"},
	},
	{
		ID: "teamtailor", Label: "Teamtailor",
		HostSuffixes: []string{"teamtailor.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 35,
		TypicalQuestions:   []string{"Contact details", "Pitch", "Privacy consent"},
	},
	{
		ID: "comeet", Label: "Comeet",
		HostSuffixes: []string{"comeet.com"}, AutomationTier: "full",
		RequiresAccount: false, SupportsResumeUpload: true, SupportsCoverLetter: true, SupportsPhotoUpload: false,
		TypicalFillSeconds: 35,
		TypicalQuestions:   []string{"Contact details", "LinkedIn", "Portfolio"},
	},
}

// BuiltInATSAdapters returns a fresh defensive copy of all registered ATS specs.
func BuiltInATSAdapters() []ATSAdapterSpec {
	out := make([]ATSAdapterSpec, len(builtInATSAdapters))
	copy(out, builtInATSAdapters)
	return out
}

// LookupATSAdapter finds the matching ATSAdapterSpec by provider ID or URL.
func LookupATSAdapter(rawURL, providerHint string) ATSAdapterSpec {
	provider := strings.ToLower(strings.TrimSpace(providerHint))
	if rawURL != "" {
		detected := detectApplyATS(rawURL, provider)
		if detected != "" && detected != "generic" {
			provider = detected
		} else if parsed, err := url.Parse(strings.TrimSpace(rawURL)); err == nil {
			host := strings.ToLower(parsed.Hostname())
			for _, spec := range builtInATSAdapters {
				for _, suffix := range spec.HostSuffixes {
					if host == suffix || strings.HasSuffix(host, "."+suffix) {
						return spec
					}
				}
			}
		}
	}
	for _, spec := range builtInATSAdapters {
		if spec.ID == provider {
			return spec
		}
	}
	if aiApplyJobBoardURL(rawURL) {
		return ATSAdapterSpec{
			ID:             "job_board",
			Label:          "Job Board Redirect",
			AutomationTier: "board_redirect",
			CommonGotchas:  []string{"Job board listings (LinkedIn, Indeed, Glassdoor) require opening the employer's direct careers URL for AI Apply."},
			Tips:           []string{"Click 'Apply on company site' or paste the employer's direct ATS URL."},
		}
	}
	label := atsLabels[provider]
	if label == "" {
		label = "Direct Employer Site"
	}
	return ATSAdapterSpec{
		ID:                   firstNonEmpty(provider, "generic"),
		Label:                label,
		AutomationTier:       "assisted",
		RequiresAccount:      accountATS[provider],
		SupportsResumeUpload: true,
		SupportsCoverLetter:  true,
		TypicalFillSeconds:   60,
		TypicalQuestions:     []string{"Contact details", "Work authorization", "Sponsorship", "Résumé upload"},
		Tips:                 []string{"Job Companion autofills contact fields and hands off smoothly if the site uses custom widgets."},
	}
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "ats-adapters",
		Group:       "apply",
		Description: "Unified ATS adapter catalog, compatibility diagnostics, and personal telemetry.",
		Workspace:   "apply",
		Endpoints:   []string{"GET /api/jobs/ats/adapters"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/ats/adapters", h.handleListATSAdapters)
		},
	})
}

func (h *Handler) handleListATSAdapters(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	queryURL := strings.TrimSpace(r.URL.Query().Get("url"))
	if queryURL != "" {
		adapter := LookupATSAdapter(queryURL, strings.TrimSpace(r.URL.Query().Get("provider")))
		writeNoStoreJSON(w, http.StatusOK, map[string]any{
			"matched": adapter,
			"isBoard": aiApplyJobBoardURL(queryURL),
		})
		return
	}
	adapters := BuiltInATSAdapters()
	if p != nil && !p.IsAnonymous {
		if healthStore := h.storesView().atsTelemetryStore; healthStore != nil {
			if stats, err := h.atsHealthCache.loadContext(ctx, "platform", func(loadCtx context.Context) ([]ATSProviderHealth, error) {
				return healthStore.QueryATSProviderHealth(loadCtx)
			}); err == nil {
				byID := make(map[string]ATSProviderHealth, len(stats))
				for _, s := range stats {
					byID[strings.ToLower(s.ATSProvider)] = s
				}
				for i := range adapters {
					if st, found := byID[adapters[i].ID]; found && st.TotalRuns > 0 {
						adapters[i].Attempts = st.TotalRuns
						rate := st.SuccessRate
						adapters[i].SuccessRate = &rate
						if st.AvgSeconds != nil && *st.AvgSeconds > 0 {
							dur := int(*st.AvgSeconds)
							adapters[i].AvgDurationS = &dur
						}
					}
				}
			}
		}
	}
	sort.SliceStable(adapters, func(i, j int) bool {
		tierRank := func(t string) int {
			switch t {
			case "native":
				return 0
			case "full":
				return 1
			case "assisted":
				return 2
			default:
				return 3
			}
		}
		ri, rj := tierRank(adapters[i].AutomationTier), tierRank(adapters[j].AutomationTier)
		if ri != rj {
			return ri < rj
		}
		return adapters[i].Label < adapters[j].Label
	})
	writeNoStoreJSON(w, http.StatusOK, map[string]any{
		"adapters": adapters,
		"total":    len(adapters),
	})
}
