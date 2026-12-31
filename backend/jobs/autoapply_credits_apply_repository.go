package jobs

import (
	"context"
	"fmt"
	"math"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// CountEmailAppliesInWindow reports how many email applies actually went out
// for a profile within the last windowHours (used by autopilot's per-day cap).
func (r *Repository) CountEmailAppliesInWindow(ctx context.Context, profileID string, windowHours int) (int, error) {
	if windowHours <= 0 || windowHours > math.MaxInt32 {
		return 0, fmt.Errorf("email apply window is out of range")
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	n, err := r.db.Q.CountJobtraceEmailAppliesInWindow(ctx, postgres.CountJobtraceEmailAppliesInWindowParams{
		ProfileID:   pid,
		WindowHours: int32(windowHours), // #nosec G115 -- validated against math.MaxInt32 above.
	})
	if err != nil {
		return 0, err
	}
	return int(n), nil
}

// RevertApplicationApply rolls an application back from 'applied' to 'saved'
// (scoped to the apply method that claimed it) so a failed charge/send can be
// retried. Returns whether a row was reverted.
func (r *Repository) RevertApplicationApply(ctx context.Context, id, profileID, applyMethod string) (bool, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.RevertJobtraceApplicationApply(ctx, postgres.RevertJobtraceApplicationApplyParams{
		ID:          uid,
		ProfileID:   pid,
		ApplyMethod: applyMethod,
	})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}
