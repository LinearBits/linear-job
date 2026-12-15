package jobs

import (
	"context"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// Structured dismiss reasons a job mute may carry. Besides hiding the job,
// each one is a soft ranking penalty on similar postings when the board is
// sorted by match or relevance (the dismissed CTE in ListJobtraceJobs):
//
//	company     same employer board          25 points
//	role        same role category           15 points
//	seniority   same seniority               15 points
//	location    same location, or same country when neither is remote  15 points
//	pay         pay at or below the dismissed role's, in USD           10 points
//
// The penalties add up to at most 40 points. not_interested only hides.
var dismissReasonCodes = map[string]bool{
	"seniority": true, "location": true, "pay": true, "role": true, "company": true, "not_interested": true,
}

// normalizeDismissReason returns the reason code, "" for none, and false for
// an unknown code.
func normalizeDismissReason(raw string) (string, bool) {
	code := strings.ToLower(strings.TrimSpace(raw))
	if code == "" {
		return "", true
	}
	return code, dismissReasonCodes[code]
}

// dismissReasonStore stores a job mute's structured reason.
type dismissReasonStore interface {
	SetJobMuteReasonCode(ctx context.Context, muteID, profileID, code string) error
}

func (r *Repository) SetJobMuteReasonCode(ctx context.Context, muteID, profileID, code string) error {
	id, err := database.ParseUUID(muteID)
	if err != nil {
		return err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Q.SetJobMuteReasonCode(ctx, postgres.SetJobMuteReasonCodeParams{ReasonCode: code, ID: id, ProfileID: pid})
	return err
}

var _ dismissReasonStore = (*Repository)(nil)
