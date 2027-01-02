package employer

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func memberRoleOrder(role string) int {
	switch role {
	case "owner":
		return 0
	case "admin":
		return 1
	case "recruiter":
		return 2
	default:
		return 3
	}
}

func (r *Repository) ListMembers(ctx context.Context, organizationID string) ([]Membership, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select m.id::text, m.organization_id::text, coalesce(m.profile_id::text, ''),
		  coalesce(m.invite_email, ''), m.role, m.status,
		  m.invited_at, m.joined_at, m.updated_at
		from jobs.employer_memberships m
		where m.organization_id=$1::uuid and m.status <> 'revoked'`, organizationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Membership, 0)
	var profileIDs []string
	for rows.Next() {
		var m Membership
		if err := rows.Scan(
			&m.ID, &m.OrganizationID, &m.ProfileID, &m.InviteEmail,
			&m.Role, &m.Status, &m.InvitedAt, &m.JoinedAt, &m.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if m.ProfileID != "" {
			profileIDs = append(profileIDs, m.ProfileID)
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(profileIDs) > 0 && r.profileLookup != nil {
		profiles, err := r.profileLookup.ProfileSummariesByIDs(ctx, profileIDs)
		if err != nil {
			return nil, err
		}
		for i := range out {
			if out[i].ProfileID != "" {
				out[i].DisplayName = profiles[out[i].ProfileID].DisplayName
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		ri, rj := memberRoleOrder(out[i].Role), memberRoleOrder(out[j].Role)
		if ri != rj {
			return ri < rj
		}
		ki, kj := out[i].DisplayName, out[j].DisplayName
		if out[i].ProfileID == "" {
			ki = out[i].InviteEmail
		}
		if out[j].ProfileID == "" {
			kj = out[j].InviteEmail
		}
		return ki < kj
	})
	return out, nil
}

// GetMember is one row of ListMembers.
func (r *Repository) GetMember(ctx context.Context, organizationID, memberID string) (Membership, error) {
	var m Membership
	err := r.db.Pool().QueryRow(ctx, `
		select m.id::text, m.organization_id::text, coalesce(m.profile_id::text, ''),
		  coalesce(m.invite_email, ''), m.role, m.status,
		  m.invited_at, m.joined_at, m.updated_at
		from jobs.employer_memberships m
		where m.id=$1::uuid and m.organization_id=$2::uuid and m.status <> 'revoked'`,
		memberID, organizationID,
	).Scan(
		&m.ID, &m.OrganizationID, &m.ProfileID, &m.InviteEmail,
		&m.Role, &m.Status, &m.InvitedAt, &m.JoinedAt, &m.UpdatedAt,
	)
	if err != nil {
		return m, wrapNotFound(err)
	}
	if m.ProfileID != "" && r.profileLookup != nil {
		p, err := r.profileLookup.ProfileSummaryByID(ctx, m.ProfileID)
		if err != nil {
			return Membership{}, err
		}
		if p != nil {
			m.DisplayName = p.DisplayName
		}
	}
	return m, nil
}

func (r *Repository) AddMember(ctx context.Context, organizationID, actorID, profileID, email, role string) (Membership, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return Membership{}, err
	}
	defer database.RollbackTx(ctx, tx)
	if err := lockOrganizationTx(ctx, tx, organizationID); err != nil {
		return Membership{}, err
	}
	actorRole, err := activeMemberRoleTx(ctx, tx, organizationID, actorID)
	if err != nil {
		return Membership{}, err
	}
	if actorRole != RoleOwner && actorRole != RoleAdmin {
		return Membership{}, ErrInsufficientRole
	}
	if role == RoleOwner && !canAssignMembershipRole(actorRole, role) {
		return Membership{}, ErrInsufficientRole
	}
	email = strings.ToLower(strings.TrimSpace(email))
	if r.profileLookup == nil {
		return Membership{}, errors.New("profile lookup is required")
	}
	if profileID == "" && email != "" {
		// Only an account that proved it owns the address has the invitation
		// linked now; ListInvitations finds it for an account confirmed later.
		p, err := r.profileLookup.ProfileSummaryByVerifiedEmail(ctx, email)
		if err != nil {
			return Membership{}, err
		}
		if p != nil {
			profileID = p.ID
		}
	} else if profileID != "" {
		var p *jobcontract.ProfileSummary
		p, err := r.profileLookup.ProfileSummaryByID(ctx, profileID)
		if err != nil {
			return Membership{}, err
		}
		if p == nil || p.IsAnonymous {
			return Membership{}, ErrNotFound
		}
	}
	// Every add is an invitation the person accepts or declines
	// (RespondToInvitation): a seat opens the company's applicants, so no one
	// is put on a team without saying yes. A known account only has the
	// invitation linked to it, so it shows in their Hiring Studio.
	var m Membership
	// Inviting someone who already has a pending invitation refreshes it (new
	// role, new invite date) instead of failing, so "Resend" and a double submit
	// both work. Someone already active on the team is a real conflict.
	var existingID, existingStatus, existingRole string
	err = tx.QueryRow(ctx, `
		select id::text, status, role
		from jobs.employer_memberships
		where organization_id=$1::uuid
		  and status <> 'revoked'
		  and (
		    (nullif($2, '') is not null and profile_id=nullif($2, '')::uuid)
		    or (nullif($3, '') is not null and lower(invite_email)=lower($3))
		  )
		order by (status='active') desc, (nullif($2, '') is not null and profile_id=nullif($2, '')::uuid) desc, updated_at desc, id
		limit 1`,
		organizationID, profileID, email,
	).Scan(&existingID, &existingStatus, &existingRole)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return Membership{}, err
	}
	if err == nil {
		if existingStatus != "invited" {
			return Membership{}, ErrConflict
		}
		// Re-inviting rewrites the pending row's role, so it is a role change
		// and needs what UpdateMemberRole needs: only an owner moves an owner
		// invitation (an admin re-inviting it as recruiter would demote it).
		if ownerRoleMutationRequiresOwner(existingRole, role) {
			actorRole, err := activeMemberRoleTx(ctx, tx, organizationID, actorID)
			if err != nil {
				return Membership{}, err
			}
			if actorRole != RoleOwner {
				return Membership{}, ErrInsufficientRole
			}
		}
		err = tx.QueryRow(ctx, `
			update jobs.employer_memberships
			set role=$2,
			  invited_by_profile_id=$3::uuid,
			  invited_at=now(),
			  profile_id=coalesce(nullif($4, '')::uuid, profile_id),
			  updated_at=now()
			where id=$1::uuid
			returning id::text, organization_id::text, coalesce(profile_id::text, ''),
			  coalesce(invite_email, ''), role, status, invited_at, joined_at, updated_at`,
			existingID, role, actorID, profileID,
		).Scan(
			&m.ID, &m.OrganizationID, &m.ProfileID, &m.InviteEmail,
			&m.Role, &m.Status, &m.InvitedAt, &m.JoinedAt, &m.UpdatedAt,
		)
		if err != nil {
			return Membership{}, err
		}
		if err := auditTx(ctx, tx, organizationID, actorID, "membership.reinvited", "membership", m.ID,
			fmt.Sprintf(`{"role":%q}`, role)); err != nil {
			return Membership{}, err
		}
		return m, tx.Commit(ctx)
	}
	action := "membership.reactivated"
	err = tx.QueryRow(ctx, `
		update jobs.employer_memberships
		set profile_id=nullif($2, '')::uuid,
		  invite_email=nullif($3, ''),
		  role=$4,
		  status='invited',
		  invited_by_profile_id=$5::uuid,
		  invited_at=now(),
		  joined_at=null,
		  updated_at=now()
		where id=(
		  select id
		  from jobs.employer_memberships
		  where organization_id=$1::uuid
		    and status='revoked'
		    and (
		      (nullif($2, '') is not null and profile_id=nullif($2, '')::uuid)
		      or (nullif($3, '') is not null and lower(invite_email)=lower($3))
		    )
		  order by updated_at desc, id
		  limit 1
		)
		returning id::text, organization_id::text, coalesce(profile_id::text, ''),
		  coalesce(invite_email, ''), role, status, invited_at, joined_at, updated_at`,
		organizationID, profileID, email, role, actorID,
	).Scan(
		&m.ID, &m.OrganizationID, &m.ProfileID, &m.InviteEmail,
		&m.Role, &m.Status, &m.InvitedAt, &m.JoinedAt, &m.UpdatedAt,
	)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return Membership{}, err
	}
	if errors.Is(err, pgx.ErrNoRows) {
		action = "membership.created"
		err = tx.QueryRow(ctx, `
			insert into jobs.employer_memberships(
			  organization_id, profile_id, invite_email, role, status, invited_by_profile_id
			) values ($1::uuid, nullif($2, '')::uuid, nullif($3, ''), $4, 'invited', $5::uuid)
			returning id::text, organization_id::text, coalesce(profile_id::text, ''),
			  coalesce(invite_email, ''), role, status, invited_at, joined_at, updated_at`,
			organizationID, profileID, email, role, actorID,
		).Scan(
			&m.ID, &m.OrganizationID, &m.ProfileID, &m.InviteEmail,
			&m.Role, &m.Status, &m.InvitedAt, &m.JoinedAt, &m.UpdatedAt,
		)
	}
	if err != nil {
		return Membership{}, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, action, "membership", m.ID,
		fmt.Sprintf(`{"role":%q}`, role)); err != nil {
		return Membership{}, err
	}
	return m, tx.Commit(ctx)
}

func (r *Repository) UpdateMemberRole(ctx context.Context, organizationID, memberID, actorID, role string) (Membership, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return Membership{}, err
	}
	defer database.RollbackTx(ctx, tx)
	if err := lockOrganizationTx(ctx, tx, organizationID); err != nil {
		return Membership{}, err
	}
	var oldRole, targetStatus string
	err = tx.QueryRow(ctx, `
		select role, status from jobs.employer_memberships
		where id=$1::uuid and organization_id=$2::uuid and status <> 'revoked'
		for update`, memberID, organizationID).Scan(&oldRole, &targetStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return Membership{}, ErrNotFound
	}
	if err != nil {
		return Membership{}, err
	}
	actorRole, err := activeMemberRoleTx(ctx, tx, organizationID, actorID)
	if err != nil {
		return Membership{}, err
	}
	if actorRole != RoleOwner && actorRole != RoleAdmin {
		return Membership{}, ErrInsufficientRole
	}
	if ownerRoleMutationRequiresOwner(oldRole, role) && actorRole != RoleOwner {
		return Membership{}, ErrInsufficientRole
	}
	if targetStatus == "active" && oldRole == RoleOwner && role != RoleOwner {
		var owners int
		if err := tx.QueryRow(ctx, `
			select count(*) from jobs.employer_memberships
			where organization_id=$1::uuid and role='owner' and status='active'`,
			organizationID).Scan(&owners); err != nil {
			return Membership{}, err
		}
		if owners <= 1 {
			return Membership{}, ErrLastOwner
		}
	}
	var m Membership
	err = tx.QueryRow(ctx, `
		update jobs.employer_memberships
		set role=$3, updated_at=now()
		where id=$1::uuid and organization_id=$2::uuid and status <> 'revoked'
		returning id::text, organization_id::text, coalesce(profile_id::text, ''),
		  coalesce(invite_email, ''), role, status, invited_at, joined_at, updated_at`,
		memberID, organizationID, role,
	).Scan(
		&m.ID, &m.OrganizationID, &m.ProfileID, &m.InviteEmail,
		&m.Role, &m.Status, &m.InvitedAt, &m.JoinedAt, &m.UpdatedAt,
	)
	if err != nil {
		return Membership{}, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "membership.role_updated", "membership", memberID,
		fmt.Sprintf(`{"from":%q,"to":%q}`, oldRole, role)); err != nil {
		return Membership{}, err
	}
	return m, tx.Commit(ctx)
}

func (r *Repository) RemoveMember(ctx context.Context, organizationID, memberID, actorID string) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer database.RollbackTx(ctx, tx)
	if err := lockOrganizationTx(ctx, tx, organizationID); err != nil {
		return err
	}
	var role, targetStatus string
	err = tx.QueryRow(ctx, `
		select role, status from jobs.employer_memberships
		where id=$1::uuid and organization_id=$2::uuid and status <> 'revoked'
		for update`, memberID, organizationID).Scan(&role, &targetStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	actorRole, err := activeMemberRoleTx(ctx, tx, organizationID, actorID)
	if err != nil {
		return err
	}
	if actorRole != RoleOwner && actorRole != RoleAdmin {
		return ErrInsufficientRole
	}
	if role == RoleOwner && actorRole != RoleOwner {
		return ErrInsufficientRole
	}
	if targetStatus == "active" && role == RoleOwner {
		var owners int
		if err := tx.QueryRow(ctx, `
			select count(*) from jobs.employer_memberships
			where organization_id=$1::uuid and role='owner' and status='active'`,
			organizationID).Scan(&owners); err != nil {
			return err
		}
		if owners <= 1 {
			return ErrLastOwner
		}
	}
	if _, err := tx.Exec(ctx, `
		update jobs.employer_memberships
		set status='revoked', updated_at=now()
		where id=$1::uuid and organization_id=$2::uuid`, memberID, organizationID); err != nil {
		return err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "membership.revoked", "membership", memberID, `{}`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func ownerRoleMutationRequiresOwner(oldRole, newRole string) bool {
	return oldRole == RoleOwner || newRole == RoleOwner
}

func canAssignMembershipRole(actorRole, newRole string) bool {
	return newRole != RoleOwner || actorRole == RoleOwner
}

func activeMemberRoleTx(ctx context.Context, tx pgx.Tx, organizationID, profileID string) (string, error) {
	var role string
	err := tx.QueryRow(ctx, `
		select role
		from jobs.employer_memberships
		where organization_id=$1::uuid
		  and profile_id=$2::uuid
		  and status='active'`,
		organizationID, profileID,
	).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrInsufficientRole
	}
	return role, err
}

func lockOrganizationTx(ctx context.Context, tx pgx.Tx, organizationID string) error {
	var lockedID string
	err := tx.QueryRow(ctx, `
		select id::text
		from jobs.employer_organizations
		where id=$1::uuid
		for update`,
		organizationID,
	).Scan(&lockedID)
	return wrapNotFound(err)
}

func auditTx(ctx context.Context, tx pgx.Tx, organizationID, actorID, action, targetType, targetID, metadata string) error {
	_, err := tx.Exec(ctx, `
		insert into jobs.employer_audit_records(
		  organization_id, actor_profile_id, action, target_type, target_id, metadata
		) values ($1::uuid, nullif($2, '')::uuid, $3, $4, $5, $6::jsonb)`,
		organizationID, actorID, action, targetType, targetID, metadata)
	return err
}

func wrapNotFound(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}
