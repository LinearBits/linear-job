package employer

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// maxOrganizationsPerAccount bounds how many companies one account creates.
// A company sends team invitations and holds candidates' applications, so an
// account cannot mint them without end; operators are exempt.
const maxOrganizationsPerAccount = 10

// ErrOrganizationLimit refuses a company past maxOrganizationsPerAccount.
var ErrOrganizationLimit = errors.New("you have reached the limit of 10 companies for one account")

// Invitation is a hiring-team seat offered to the signed-in account.
type Invitation struct {
	ID               string    `json:"id"`
	OrganizationID   string    `json:"organizationId"`
	OrganizationName string    `json:"organizationName"`
	Role             string    `json:"role"`
	InvitedBy        string    `json:"invitedBy,omitempty"`
	InvitedAt        time.Time `json:"invitedAt"`
}

// invitationForProfile matches a pending invitation that is $1's: linked to
// the account, or naming an address the account has proved it owns. Anyone
// can register with an address they do not own, so an unconfirmed address
// matches nothing.
const invitationForProfile = `
	m.status='invited'
	and (
	  m.profile_id=$1::uuid
	  or (m.profile_id is null and $2 <> '' and lower(m.invite_email)=$2)
	)`

func (r *Repository) verifiedProfileEmail(ctx context.Context, profileID string) (string, error) {
	if r.profileLookup == nil {
		return "", nil
	}
	p, err := r.profileLookup.ProfileSummaryByID(ctx, profileID)
	if err != nil || p == nil || p.IsAnonymous || p.EmailVerifiedAt == nil {
		return "", err
	}
	return strings.ToLower(strings.TrimSpace(p.Email)), nil
}

// ListInvitations is the account's pending hiring-team invitations, newest
// first.
func (r *Repository) ListInvitations(ctx context.Context, profileID string) ([]Invitation, error) {
	verifiedEmail, err := r.verifiedProfileEmail(ctx, profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select m.id::text, o.id::text, o.name, m.role,
		  coalesce(m.invited_by_profile_id::text, ''), m.invited_at
		from jobs.employer_memberships m
		join jobs.employer_organizations o on o.id=m.organization_id
		where `+invitationForProfile+`
		order by m.invited_at desc, m.id
		limit 50`, profileID, verifiedEmail)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Invitation, 0)
	var inviterIDs []string
	for rows.Next() {
		var inv Invitation
		var inviterID string
		if err := rows.Scan(&inv.ID, &inv.OrganizationID, &inv.OrganizationName, &inv.Role,
			&inviterID, &inv.InvitedAt); err != nil {
			return nil, err
		}
		inv.InvitedBy = inviterID
		if inviterID != "" {
			inviterIDs = append(inviterIDs, inviterID)
		}
		out = append(out, inv)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(inviterIDs) > 0 && r.profileLookup != nil {
		profiles, err := r.profileLookup.ProfileSummariesByIDs(ctx, inviterIDs)
		if err != nil {
			return nil, err
		}
		for i := range out {
			if out[i].InvitedBy != "" {
				out[i].InvitedBy = strings.TrimSpace(profiles[out[i].InvitedBy].DisplayName)
			}
		}
	} else {
		for i := range out {
			out[i].InvitedBy = ""
		}
	}
	return out, nil
}

// RespondToInvitation accepts (takes the seat) or declines one of the
// account's pending invitations. Someone else's invitation is ErrNotFound, so
// an id reveals nothing.
func (r *Repository) RespondToInvitation(ctx context.Context, profileID, membershipID string, accept bool) (Membership, error) {
	verifiedEmail, err := r.verifiedProfileEmail(ctx, profileID)
	if err != nil {
		return Membership{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return Membership{}, err
	}
	defer database.RollbackTx(ctx, tx)
	var organizationID string
	if err := tx.QueryRow(ctx, `
		select m.organization_id::text
		from jobs.employer_memberships m
		where m.id=$3::uuid and `+invitationForProfile,
		profileID, verifiedEmail, membershipID,
	).Scan(&organizationID); err != nil {
		return Membership{}, wrapNotFound(err)
	}
	// The company first, as every membership change locks it, then the row
	// again under that lock: a re-invite or removal may have just changed it.
	if err := lockOrganizationTx(ctx, tx, organizationID); err != nil {
		return Membership{}, err
	}
	var still bool
	if err := tx.QueryRow(ctx, `
		select true
		from jobs.employer_memberships m
		where m.id=$3::uuid and `+invitationForProfile+`
		for update of m`,
		profileID, verifiedEmail, membershipID,
	).Scan(&still); err != nil {
		return Membership{}, wrapNotFound(err)
	}
	action, args, update := "membership.declined", []any{membershipID}, `
		update jobs.employer_memberships
		set status='revoked', updated_at=now()
		where id=$1::uuid`
	if accept {
		// A seat this account already holds (added by profile while an address
		// invitation was pending) would break the one-seat-per-company index.
		var seated bool
		if err := tx.QueryRow(ctx, `
			select exists(
			  select 1 from jobs.employer_memberships
			  where organization_id=$1::uuid and profile_id=$2::uuid
			    and status <> 'revoked' and id <> $3::uuid
			)`, organizationID, profileID, membershipID,
		).Scan(&seated); err != nil {
			return Membership{}, err
		}
		if seated {
			return Membership{}, ErrConflict
		}
		action, args, update = "membership.accepted", []any{membershipID, profileID}, `
			update jobs.employer_memberships
			set profile_id=$2::uuid, status='active', joined_at=now(), updated_at=now()
			where id=$1::uuid`
	}
	var m Membership
	err = tx.QueryRow(ctx, update+`
		returning id::text, organization_id::text, coalesce(profile_id::text, ''),
		  coalesce(invite_email, ''), role, status, invited_at, joined_at, updated_at`,
		args...,
	).Scan(
		&m.ID, &m.OrganizationID, &m.ProfileID, &m.InviteEmail,
		&m.Role, &m.Status, &m.InvitedAt, &m.JoinedAt, &m.UpdatedAt,
	)
	if err != nil {
		return Membership{}, err
	}
	if err := auditTx(ctx, tx, organizationID, profileID, action, "membership", m.ID, `{}`); err != nil {
		return Membership{}, err
	}
	return m, tx.Commit(ctx)
}

// countCreatedOrganizationsTx counts the companies profileID created, holding
// a per-account lock until the transaction ends so two creates cannot both
// pass the limit.
func countCreatedOrganizationsTx(ctx context.Context, tx pgx.Tx, profileID string) (int, error) {
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('employer-organization-create:' || $1, 0))`, profileID); err != nil {
		return 0, err
	}
	var count int
	err := tx.QueryRow(ctx, `
		select count(*) from jobs.employer_organizations
		where created_by_profile_id=$1::uuid`, profileID).Scan(&count)
	return count, err
}
