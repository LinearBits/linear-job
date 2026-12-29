package access

import "github.com/LinearBits/linear-bits/shared/jobcontract"

const (
	MeterResumeSlots     = "resume_slots"
	MeterResumeExports   = "resume_exports"
	FreeResumeSlots      = 4
	ProResumeSlots       = 20
	FreeMonthlyApplies   = 5
	ProMonthlyApplies    = 200
	FreeTrialSubmissions = 5
)

// PlanFeatures supplies the fallback grants when the live catalog is unavailable.
func PlanFeatures(plan string) []string {
	switch plan {
	case "free", "starter":
		return []string{jobcontract.FlagResumes, jobcontract.FlagJobtrace}
	case "pro":
		return []string{jobcontract.FlagResumes, jobcontract.FlagJobtrace, jobcontract.FlagAutoApply}
	default:
		return nil
	}
}

// FeatureMinimums supplies the upgrade hint for features absent from the live plan catalog.
func FeatureMinimums() map[string]string {
	return map[string]string{jobcontract.FlagAIResume: "pro"}
}

// PlanLimits supplies the Jobs defaults for the host and standalone test catalog.
// The billing engine resolves active grants and operator overrides first.
func PlanLimits(plan string) map[string]int {
	switch plan {
	case "free", "starter":
		return map[string]int{
			jobcontract.MeterJobApplies:    FreeMonthlyApplies,
			jobcontract.MeterSavedSearches: 10,
			jobcontract.MeterTrackedJobs:   20,
			MeterResumeSlots:               FreeResumeSlots,
		}
	case "pro":
		return map[string]int{
			jobcontract.MeterJobApplies:         ProMonthlyApplies,
			jobcontract.MeterSavedSearches:      50,
			jobcontract.MeterTrackedJobs:        jobcontract.Unlimited,
			jobcontract.MeterHostedResumeDrafts: 20,
			jobcontract.MeterSemanticMatches:    jobcontract.Unlimited,
			MeterResumeSlots:                    ProResumeSlots,
		}
	default:
		return nil
	}
}

type FeatureSurface struct {
	Key         string
	Order       int
	Description string
	Meters      []string
}

func FeatureSurfaces() []FeatureSurface {
	return []FeatureSurface{
		{jobcontract.FlagResumes, 0, "Create and edit active résumés. Saved versions and application snapshots use no extra slots.", []string{MeterResumeSlots}},
		{jobcontract.FlagJobtrace, 1, "Save jobs and track applications, follow-ups, interviews and offers.", []string{jobcontract.MeterTrackedJobs}},
		{jobcontract.FlagAutoApply, 2, "Pro includes monthly AI Apply credits. Free includes five browser submissions once per account, separate from email credits.", []string{jobcontract.MeterJobApplies}},
		{jobcontract.FlagAIResume, 3, "Tailor résumés and write cover letters with a personal AI key or an eligible hosted allowance.", []string{jobcontract.MeterHostedResumeDrafts}},
	}
}

type UsageSurface struct {
	Key         string
	Description string
	Enforced    bool
	Countable   bool
}

func UsageSurfaces() []UsageSurface {
	return []UsageSurface{
		{jobcontract.MeterTrackedJobs, "Count each job added or marked applied once per UTC day across the app, Job Companion and MCP.", true, false},
		{jobcontract.MeterJobApplies, "Monthly email credits on Free and Starter. Pro shares its monthly allowance across email and AI Apply. The Free trial is separate.", true, false},
		{MeterResumeSlots, "Active source résumés. Downgrades keep existing documents accessible.", true, true},
		{MeterResumeExports, "Résumé exports.", false, false},
		{jobcontract.MeterHostedResumeDrafts, "Hosted résumé drafts for a specific job when the hosted service is enabled.", true, false},
		{jobcontract.MeterSemanticMatches, "Semantic skill comparisons.", false, false},
		{jobcontract.MeterSavedSearches, "Saved job searches.", false, true},
	}
}
