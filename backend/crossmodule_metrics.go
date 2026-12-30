package jobhub

import (
	"context"
	"errors"

	"github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

var errNoDatabase = errors.New("jobs: no database")

// CareerValue counts the member's tracked applications, the ones interviewing
// or at offer, and their live résumés, for billing's value prompts.
func (h *Hub) CareerValue(ctx context.Context, profileID string) (jobcontract.CareerValue, error) {
	var out jobcontract.CareerValue
	if h == nil || h.db == nil {
		return out, errNoDatabase
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return out, err
	}
	return queryCareerValue(ctx, h.db, pid)
}

// DashboardMetrics is the Jobs share of the admin dashboard KPIs.
func (h *Hub) DashboardMetrics(ctx context.Context) (jobcontract.DashboardMetrics, error) {
	var out jobcontract.DashboardMetrics
	if h == nil || h.db == nil {
		return out, errNoDatabase
	}
	return queryDashboardMetrics(ctx, h.db)
}
