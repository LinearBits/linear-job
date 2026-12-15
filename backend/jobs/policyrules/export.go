package policyrules

import (
	"bytes"
	"encoding/json"
)

// Document is the rules.json shape Job Companion reads. Patterns are
// case-insensitive (Flags) and portable between RE2 and ECMAScript.
type Document struct {
	Version     int    `json:"version"`
	GeneratedBy string `json:"generatedBy"`
	Flags       string `json:"flags"`
	Policy      struct {
		// Precedence: the first category that matches decides sponsorship.
		// Clearance and citizenship requirements read as "no sponsorship".
		Precedence        []string `json:"precedence"`
		SponsorshipNo     []Rule   `json:"sponsorshipNo"`
		SponsorshipYes    []Rule   `json:"sponsorshipYes"`
		Clearance         []Rule   `json:"clearance"`
		Citizenship       []Rule   `json:"citizenship"`
		RelocationOffered []Rule   `json:"relocationOffered"`
		Negation          struct {
			Negation
			Window    int      `json:"window"`
			StopChars string   `json:"stopChars"`
			AppliesTo []string `json:"appliesTo"`
		} `json:"negation"`
		// SponsorshipYesNegation cancels a sponsorshipYes match the same way,
		// over the same window and stop characters.
		SponsorshipYesNegation Negation `json:"sponsorshipYesNegation"`
	} `json:"policy"`
	Health struct {
		HeadChars int          `json:"headChars"`
		Rules     []HealthRule `json:"rules"`
	} `json:"health"`
	Scam struct {
		SentenceSplit string     `json:"sentenceSplit"`
		Warning       string     `json:"skipSentencesMatching"`
		Rules         []ScamRule `json:"rules"`
	} `json:"scam"`
	Reports struct {
		Reasons       map[string]int `json:"reasonWeights"`
		Cap           int            `json:"cap"`
		FlagThreshold int            `json:"flagThreshold"`
		Flag          string         `json:"flag"`
	} `json:"reports"`
}

// Export returns the rule table as a Document.
func Export() Document {
	var doc Document
	doc.Version = Version
	doc.GeneratedBy = "go generate ./jobs/policyrules (linear-job-oss/backend); do not edit"
	doc.Flags = "i"
	doc.Policy.Precedence = []string{"sponsorshipNo", "clearance", "citizenship", "sponsorshipYes"}
	doc.Policy.SponsorshipNo = SponsorshipNo
	doc.Policy.SponsorshipYes = SponsorshipYes
	doc.Policy.Clearance = Clearance
	doc.Policy.Citizenship = Citizenship
	doc.Policy.RelocationOffered = RelocationOffered
	doc.Policy.Negation.Negation = RequirementNegation
	doc.Policy.Negation.Window = NegationWindow
	doc.Policy.Negation.StopChars = NegationStops
	doc.Policy.SponsorshipYesNegation = SponsorshipYesNegation
	doc.Policy.Negation.AppliesTo = []string{"clearance", "citizenship", "relocationOffered"}
	doc.Health.HeadChars = HeadChars
	doc.Health.Rules = Health
	doc.Scam.SentenceSplit = ScamSentenceSplit
	doc.Scam.Warning = ScamWarning
	doc.Scam.Rules = Scam
	doc.Reports.Reasons = ReportReasons
	doc.Reports.Cap = ReportScoreCap
	doc.Reports.FlagThreshold = ReportedFlagThreshold
	doc.Reports.Flag = FlagUserReported
	return doc
}

// JSON renders Export as the bytes rules.json holds.
func JSON() ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	if err := enc.Encode(Export()); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
