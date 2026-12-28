package jobs

// ApplicationsPage is a paginated list of pipeline applications.
type ApplicationsPage struct {
	Applications []Application `json:"applications"`
	Total        int           `json:"total"`
	Limit        int           `json:"limit"`
	Offset       int           `json:"offset"`
}
