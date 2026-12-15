package jobs

// boardRowExtras are the per-row board fields this phase added to JobSummary.
type boardRowExtras struct {
	// MatchScorerVersion names the scorer behind MatchScore (fit_service.go).
	MatchScorerVersion string `json:"matchScorerVersion,omitempty"`
	// PayTransparency is "disclosed" when the posting states pay, "missing"
	// when a pay-transparency law covers the role and it states none, else "".
	PayTransparency string `json:"payTransparency,omitempty"`
}

// boardPageExtras are the page-level board fields this phase added to JobsPage.
type boardPageExtras struct {
	// NextCursor continues the board after this page (keyset paging); "" when
	// this is the last page. Offset paging still works for older clients.
	NextCursor string `json:"nextCursor,omitempty"`
	// MatchCoverage is "scored N of M" for the résumé on the first page.
	MatchCoverage *MatchCoverage `json:"matchCoverage,omitempty"`
	// Eligibility reports the "Only roles I'm eligible for" filter.
	Eligibility *BoardEligibility `json:"eligibility,omitempty"`
}

// MatchCoverage counts the active catalog jobs a résumé's owner can see
// (Total) and how many have a stored score for it (Scored).
type MatchCoverage struct {
	ResumeID string `json:"resumeId"`
	Scored   int64  `json:"scored"`
	Total    int64  `json:"total"`
}

// BoardEligibility is the eligibility filter a board page applied.
type BoardEligibility struct {
	// Available: the applicant vault states a sponsorship need, a missing
	// clearance or where the candidate may work, so "Only roles I'm eligible
	// for" can filter.
	Available bool `json:"available"`
	// Applied: this page hides roles the vault rules out.
	Applied bool `json:"applied"`
	// FromVault: the filter was defaulted from the vault, not sent explicitly.
	FromVault        bool   `json:"fromVault"`
	Sponsorship      string `json:"sponsorship,omitempty"`
	ExcludeClearance bool   `json:"excludeClearance"`
	// ExcludeCitizenship: citizens-only roles of other countries are hidden.
	ExcludeCitizenship bool `json:"excludeCitizenship"`
	// VaultSponsorship and VaultExcludeClearance are what the vault implies
	// whatever this request chose, so a client can show the defaults in its
	// controls and send an explicit off value ("any", false) over them.
	VaultSponsorship      string `json:"vaultSponsorship,omitempty"`
	VaultExcludeClearance bool   `json:"vaultExcludeClearance"`
}

// boardFilterExtras are the JobFilter fields this phase added.
type boardFilterExtras struct {
	// SponsorshipOKCountries are stored country names where Sponsorship
	// "not_false" keeps no-sponsorship roles (the candidate may work there).
	SponsorshipOKCountries []string
	// ExcludeClearance hides roles that need a security clearance.
	ExcludeClearance bool
	// ExcludeCitizenship hides citizens-only roles (citizenship or U.S.-person
	// status) of countries the candidate is neither a citizen nor a permanent
	// resident of: CitizenshipBarred are those work_restrictions codes
	// ("citizenship:us"), CitizenOfCountries the stored country names they
	// are, for "citizenship:any" (the job's own country) and unread postings.
	ExcludeCitizenship bool
	CitizenshipBarred  []string
	CitizenOfCountries []string
	// PayDisclosed keeps only postings that state pay.
	PayDisclosed bool
	// ApplyableOnly keeps only postings that can still be applied to (active
	// and under 30 days old), for alerts and feeds.
	ApplyableOnly bool
	// AfterKey is the decoded keyset cursor (nil = first page).
	AfterKey []string
}
