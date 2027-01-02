package jobs

import (
	"context"
	"encoding/json"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// ApplicationCounts is the per-status breakdown of a profile's whole pipeline,
// independent of the page the client asked for.
type ApplicationCounts struct {
	Total         int            `json:"total"`
	Tentative     int            `json:"tentative"`
	NoResponse    int            `json:"no_response"`
	Saved         int            `json:"saved"`
	InProgress    int            `json:"in_progress"`
	Applied       int            `json:"applied"`
	Interviewing  int            `json:"interviewing"`
	Offer         int            `json:"offer"`
	Accepted      int            `json:"accepted"`
	Rejected      int            `json:"rejected"`
	Withdrawn     int            `json:"withdrawn"`
	AppliedLast7  int            `json:"appliedLast7"`
	AppliedLast30 int            `json:"appliedLast30"`
	History       map[string]int `json:"history,omitempty"`
}

func (c ApplicationCounts) forStatus(status string) int {
	switch status {
	case "tentative":
		return c.Tentative
	case "no_response":
		return c.NoResponse
	case "saved":
		return c.Saved
	case "in_progress":
		return c.InProgress
	case "applied":
		return c.Applied
	case "interviewing":
		return c.Interviewing
	case "offer":
		return c.Offer
	case "accepted":
		return c.Accepted
	case "rejected":
		return c.Rejected
	case "withdrawn":
		return c.Withdrawn
	default:
		return c.Total
	}
}

func (r *Repository) ApplicationStats(ctx context.Context, profileID string) (ApplicationCounts, error) {
	uid, err := database.ParseUUID(profileID)
	if err != nil {
		return ApplicationCounts{}, err
	}
	row, err := r.db.Q.JobtraceApplicationStats(ctx, uid)
	if err != nil {
		return ApplicationCounts{}, err
	}
	var history map[string]int
	if err := json.Unmarshal(row.History, &history); err != nil {
		return ApplicationCounts{}, err
	}
	return ApplicationCounts{
		History:       history,
		Total:         int(row.Total),
		Tentative:     int(row.Tentative),
		NoResponse:    int(row.NoResponse),
		Saved:         int(row.Saved),
		InProgress:    int(row.InProgress),
		Applied:       int(row.Applied),
		Interviewing:  int(row.Interviewing),
		Offer:         int(row.Offer),
		Accepted:      int(row.Accepted),
		Rejected:      int(row.Rejected),
		Withdrawn:     int(row.Withdrawn),
		AppliedLast7:  int(row.AppliedLast7),
		AppliedLast30: int(row.AppliedLast30),
	}, nil
}
