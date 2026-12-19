package employer

import (
	"context"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// presenceApplicationLimit bounds the applications a presence lists; the
// count covers all of them.
const presenceApplicationLimit = 20

type (
	CandidateApplicationSummary = jobcontract.CandidateApplicationSummary
	MembershipSummary           = jobcontract.MembershipSummary
	CareerPresence              = jobcontract.CareerPresence
)

// CareerPresence reads a member's Jobs footprint (see Repository.CareerPresence).
func (h *Handler) CareerPresence(ctx context.Context, profileID string) (CareerPresence, error) {
	return h.repo.CareerPresence(ctx, profileID)
}

// MembershipsForProfiles reads several members' employer memberships.
func (h *Handler) MembershipsForProfiles(ctx context.Context, profileIDs []string) (map[string][]MembershipSummary, error) {
	return h.repo.MembershipsForProfiles(ctx, profileIDs)
}
