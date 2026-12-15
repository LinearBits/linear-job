package jobs

// JobFacetCounts holds per-option tallies for filter sidebar facets. Counts are
// filter-aware (disjunctive): each dimension omits its own active filter.
type JobFacetCounts struct {
	Sources             map[string]int `json:"sources,omitempty"`
	Departments         map[string]int `json:"departments,omitempty"`
	WorkModes           map[string]int `json:"workModes,omitempty"`
	EmploymentTypes     map[string]int `json:"employmentTypes,omitempty"`
	ContractTypes       map[string]int `json:"contractTypes,omitempty"`
	Seniorities         map[string]int `json:"seniorities,omitempty"`
	SalaryCurrencies    map[string]int `json:"salaryCurrencies,omitempty"`
	Benefits            map[string]int `json:"benefits,omitempty"`
	Industries          map[string]int `json:"industries,omitempty"`
	CompanySizes        map[string]int `json:"companySizes,omitempty"`
	ApplicationChannels map[string]int `json:"applicationChannels,omitempty"`
	PayTransparency     map[string]int `json:"payTransparency,omitempty"`
}

// JobFacets contains filter-aware catalog options and per-option counts. It is
// returned on the first page so filter controls never depend on whichever page
// happens to load.
type JobFacets struct {
	Sources             []string        `json:"sources"`
	Departments         []string        `json:"departments"`
	WorkModes           []string        `json:"workModes"`
	EmploymentTypes     []string        `json:"employmentTypes"`
	ContractTypes       []string        `json:"contractTypes,omitempty"`
	Seniorities         []string        `json:"seniorities"`
	SalaryCurrencies    []string        `json:"salaryCurrencies"`
	Benefits            []string        `json:"benefits"`
	Industries          []string        `json:"industries"`
	CompanySizes        []string        `json:"companySizes"`
	ApplicationChannels []string        `json:"applicationChannels"`
	PayTransparency     []string        `json:"payTransparency,omitempty"`
	Counts              *JobFacetCounts `json:"counts,omitempty"`
}

// SearchSuggestion is one typeahead row for the hero search box. Kind tells
// the client how to apply the pick: a company filters the board by
// CompanySlug, a title or skill becomes the free-text query.
type SearchSuggestion struct {
	Kind        string `json:"kind"` // 'company' | 'title' | 'skill'
	Label       string `json:"label"`
	CompanySlug string `json:"companySlug,omitempty"`
}

// SearchSuggestions is the typeahead response envelope.
type SearchSuggestions struct {
	Suggestions []SearchSuggestion `json:"suggestions"`
}

// MatchCount is the "Job Matches Found" tile: how many active jobs a résumé
// scores at or above MinScore across the whole board, not just a loaded page.
type MatchCount struct {
	ResumeID string `json:"resumeId"`
	MinScore int    `json:"minScore"`
	Count    int    `json:"count"`
	// Coverage is "scored N of M": how much of the catalog the count covers.
	Coverage *MatchCoverage `json:"coverage,omitempty"`
}

// ApplicationsPage is a paginated list of pipeline applications.
type ApplicationsPage struct {
	Applications []Application `json:"applications"`
	Total        int           `json:"total"`
	Limit        int           `json:"limit"`
	Offset       int           `json:"offset"`
}
