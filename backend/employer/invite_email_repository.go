package employer

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// reserveInviteEmail checks that membershipID can be emailed now and, when
// record is true, books the send as an audit row under the company lock so
// two clicks cannot both pass the limits. A failed send releases the row.
// record=false only resolves the target.
func (r *Repository) reserveInviteEmail(
	ctx context.Context, organizationID, membershipID, actorID string, resend, record bool,
) (inviteEmailTarget, int64, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return inviteEmailTarget{}, 0, err
	}
	defer database.RollbackTx(ctx, tx)
	if record {
		if err := lockOrganizationTx(ctx, tx, organizationID); err != nil {
			return inviteEmailTarget{}, 0, err
		}
	}
	var target inviteEmailTarget
	var status, memberProfileID, inviteEmail string
	err = tx.QueryRow(ctx, `
		select m.id::text, m.status, m.role, o.name,
		  coalesce(m.profile_id::text, ''), coalesce(m.invite_email, '')
		from jobs.employer_memberships m
		join jobs.employer_organizations o on o.id=m.organization_id
		where m.id=$1::uuid and m.organization_id=$2::uuid and m.status <> 'revoked'
		for update of m`,
		membershipID, organizationID,
	).Scan(&target.MembershipID, &status, &target.Role, &target.OrganizationName,
		&memberProfileID, &inviteEmail)
	if errors.Is(err, pgx.ErrNoRows) {
		return inviteEmailTarget{}, 0, ErrNotFound
	}
	if err != nil {
		return inviteEmailTarget{}, 0, err
	}
	resolvedEmail := strings.ToLower(strings.TrimSpace(inviteEmail))
	if r.profileLookup != nil && (memberProfileID != "" || actorID != "") {
		profiles, err := r.profileLookup.ProfileSummariesByIDs(ctx, []string{memberProfileID, actorID})
		if err != nil {
			return inviteEmailTarget{}, 0, err
		}
		if actorID != "" {
			if actor, ok := profiles[actorID]; ok {
				target.InviterName = strings.TrimSpace(actor.DisplayName)
			}
		}
		if memberProfileID != "" {
			if member, ok := profiles[memberProfileID]; ok && !member.IsAnonymous {
				if e := strings.TrimSpace(member.Email); e != "" {
					resolvedEmail = strings.ToLower(e)
				}
			}
		}
	}
	target.Email = resolvedEmail
	// Only a pending invitation is mailed: everyone added starts as one, and
	// someone who has joined needs no invitation.
	if status != "invited" {
		return inviteEmailTarget{}, 0, ErrNotPendingInvite
	}
	if !record {
		return target, 0, nil
	}
	// The limits and the audit row key on target_id (text): use the id as the
	// database spells it, or an upper-case or undashed copy of the same UUID
	// would start its own count and skip the cooldown and per-invitee cap.
	membershipID = target.MembershipID
	if err := checkInviteEmailLimits(ctx, tx, organizationID, membershipID, actorID); err != nil {
		return inviteEmailTarget{}, 0, err
	}
	metadata := fmt.Sprintf(`{"resend":%t}`, resend)
	var auditID int64
	if err := tx.QueryRow(ctx, `
		insert into jobs.employer_audit_records(
		  organization_id, actor_profile_id, action, target_type, target_id, metadata
		) values ($1::uuid, nullif($2, '')::uuid, $3, 'membership', $4, $5::jsonb)
		returning id`,
		organizationID, actorID, inviteEmailedAction, membershipID, metadata,
	).Scan(&auditID); err != nil {
		return inviteEmailTarget{}, 0, err
	}
	if resend {
		if _, err := tx.Exec(ctx, `
			update jobs.employer_memberships
			set invited_at=now(), invited_by_profile_id=nullif($2, '')::uuid, updated_at=now()
			where id=$1::uuid`, membershipID, actorID); err != nil {
			return inviteEmailTarget{}, 0, err
		}
	}
	return target, auditID, tx.Commit(ctx)
}

func checkInviteEmailLimits(ctx context.Context, tx pgx.Tx, organizationID, membershipID, actorID string) error {
	var (
		sinceLast      *float64
		inviteeCount   int
		companyCount   int
		oldestInvitee  *float64
		oldestCompany  *float64
		cooldownWindow = inviteEmailCooldown.Seconds()
	)
	if err := tx.QueryRow(ctx, `
		select
		  extract(epoch from now() - max(created_at) filter (where target_id=$2)),
		  count(*) filter (where target_id=$2),
		  count(*),
		  extract(epoch from now() - min(created_at) filter (where target_id=$2)),
		  extract(epoch from now() - min(created_at))
		from jobs.employer_audit_records
		where organization_id=$1::uuid
		  and action=$3
		  and created_at > now() - interval '1 day'`,
		organizationID, membershipID, inviteEmailedAction,
	).Scan(&sinceLast, &inviteeCount, &companyCount, &oldestInvitee, &oldestCompany); err != nil {
		return err
	}
	if sinceLast != nil && *sinceLast < cooldownWindow {
		wait := time.Duration((cooldownWindow - *sinceLast) * float64(time.Second))
		return &inviteEmailLimitError{
			status:     InviteEmailRecent,
			retryAfter: wait,
			message:    "We emailed this invitation " + agoText(*sinceLast) + ". You can resend it " + inText(wait) + ".",
		}
	}
	day := (24 * time.Hour).Seconds()
	if inviteeCount >= inviteEmailsPerInvitee {
		wait := untilWindowFrees(oldestInvitee, day)
		return &inviteEmailLimitError{
			status:     InviteEmailLimited,
			retryAfter: wait,
			message: fmt.Sprintf("This invitation was emailed %d times today. You can resend it %s, "+
				"or ask them to sign in to LinearBits with the invited address.", inviteeCount, inText(wait)),
		}
	}
	if companyCount >= inviteEmailsPerOrganization {
		wait := untilWindowFrees(oldestCompany, day)
		return &inviteEmailLimitError{
			status:     InviteEmailLimited,
			retryAfter: wait,
			message: fmt.Sprintf("Your company sent %d invitation emails today, the daily limit. "+
				"You can send more %s.", companyCount, inText(wait)),
		}
	}
	if actorID == "" {
		return nil
	}
	var actorCount int
	var oldestActor *float64
	if err := tx.QueryRow(ctx, `
		select count(*), extract(epoch from now() - min(a.created_at))
		from jobs.employer_audit_records a
		where a.organization_id in (
		    select organization_id from jobs.employer_memberships
		    where profile_id=$1::uuid
		  )
		  and a.actor_profile_id=$1::uuid
		  and a.action=$2
		  and a.created_at > now() - interval '1 day'`,
		actorID, inviteEmailedAction,
	).Scan(&actorCount, &oldestActor); err != nil {
		return err
	}
	if actorCount >= inviteEmailsPerActor {
		wait := untilWindowFrees(oldestActor, day)
		return &inviteEmailLimitError{
			status:     InviteEmailLimited,
			retryAfter: wait,
			message: fmt.Sprintf("You sent %d invitation emails today, the daily limit. "+
				"You can send more %s.", actorCount, inText(wait)),
		}
	}
	return nil
}

// releaseInviteEmail drops the booking for a mail that never went out, so the
// limits only count mail the provider accepted.
func (r *Repository) releaseInviteEmail(ctx context.Context, organizationID string, auditID int64) error {
	_, err := r.db.Pool().Exec(ctx, `
		delete from jobs.employer_audit_records
		where id=$1 and organization_id=$2::uuid and action=$3`,
		auditID, organizationID, inviteEmailedAction)
	return err
}
