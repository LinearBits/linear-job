package employer

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	netmail "net/mail"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/telemetry"
	"github.com/jackc/pgx/v5"
)

// Team invitations are mailed straight from the request: the person invited
// usually has no LinearBits account yet, so the profile-keyed notification
// outbox cannot address them. Joining needs no token: signed in with the
// invited address, they accept the invitation in Hiring Studio (see
// ListInvitations), so the mail only has to say who invited them and where
// to go.

const (
	inviteEmailedAction = "membership.invite_emailed"
	// inviteEmailCooldown spaces two mails to the same invitee.
	inviteEmailCooldown = 10 * time.Minute
	// Per rolling day: mails to one invitee, from one company, and from one
	// person across every company they belong to. Inviting is open to
	// unverified companies, so these bound what one account can send to
	// addresses that never asked for mail.
	inviteEmailsPerInvitee      = 3
	inviteEmailsPerOrganization = 25
	inviteEmailsPerActor        = 50
	inviteEmailSendTimeout      = 15 * time.Second
	inviteEmailReleaseTimeout   = 5 * time.Second
)

// InviteEmailStatus says what happened to the invitation email.
type InviteEmailStatus string

const (
	InviteEmailSent InviteEmailStatus = "sent"
	// InviteEmailUnavailable: this deploy has no outbound mail configured.
	InviteEmailUnavailable InviteEmailStatus = "unavailable"
	// InviteEmailRecent: they were emailed moments ago, so no second copy.
	InviteEmailRecent InviteEmailStatus = "recent"
	// InviteEmailLimited: a daily invitation-mail limit is used up.
	InviteEmailLimited InviteEmailStatus = "limited"
	InviteEmailFailed  InviteEmailStatus = "failed"
)

// ErrNotPendingInvite: Resend was asked for someone who already joined.
var ErrNotPendingInvite = errors.New("they already joined your hiring team")

// inviteEmailLimitError refuses a mail that would break a rate limit.
type inviteEmailLimitError struct {
	status     InviteEmailStatus
	retryAfter time.Duration
	message    string
}

func (e *inviteEmailLimitError) Error() string { return e.message }

// inviteMailer is the part of the mail service invitations use.
type inviteMailer interface {
	Available() bool
	AppBaseURL() string
	SendNotification(ctx context.Context, to string, data mail.NotificationData) error
}

// inviteEmailTarget is everything the invitation mail says.
type inviteEmailTarget struct {
	MembershipID     string
	OrganizationName string
	InviterName      string
	Email            string
	Role             string
}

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
	defer tx.Rollback(ctx)
	if record {
		if err := lockOrganizationTx(ctx, tx, organizationID); err != nil {
			return inviteEmailTarget{}, 0, err
		}
	}
	var target inviteEmailTarget
	var status string
	err = tx.QueryRow(ctx, `
		select m.id::text, m.status, m.role, o.name,
		  coalesce(nullif(btrim(actor.display_name), ''), ''),
		  lower(btrim(coalesce(
		    case when p.id is not null and not p.is_anonymous then nullif(btrim(p.email), '') end,
		    m.invite_email, ''
		  )))
		from linear_job.employer_memberships m
		join linear_job.employer_organizations o on o.id=m.organization_id
		left join public.profiles p on p.id=m.profile_id
		left join public.profiles actor on actor.id=nullif($3, '')::uuid
		where m.id=$1::uuid and m.organization_id=$2::uuid and m.status <> 'revoked'
		for update of m`,
		membershipID, organizationID, actorID,
	).Scan(&target.MembershipID, &status, &target.Role, &target.OrganizationName,
		&target.InviterName, &target.Email)
	if errors.Is(err, pgx.ErrNoRows) {
		return inviteEmailTarget{}, 0, ErrNotFound
	}
	if err != nil {
		return inviteEmailTarget{}, 0, err
	}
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
		insert into linear_job.employer_audit_records(
		  organization_id, actor_profile_id, action, target_type, target_id, metadata
		) values ($1::uuid, nullif($2, '')::uuid, $3, 'membership', $4, $5::jsonb)
		returning id`,
		organizationID, actorID, inviteEmailedAction, membershipID, metadata,
	).Scan(&auditID); err != nil {
		return inviteEmailTarget{}, 0, err
	}
	if resend {
		if _, err := tx.Exec(ctx, `
			update linear_job.employer_memberships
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
		from linear_job.employer_audit_records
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
		from linear_job.employer_audit_records a
		where a.organization_id in (
		    select organization_id from linear_job.employer_memberships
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
		delete from linear_job.employer_audit_records
		where id=$1 and organization_id=$2::uuid and action=$3`,
		auditID, organizationID, inviteEmailedAction)
	return err
}

func untilWindowFrees(oldestAgeSeconds *float64, window float64) time.Duration {
	if oldestAgeSeconds == nil || *oldestAgeSeconds >= window {
		return time.Minute
	}
	return time.Duration((window - *oldestAgeSeconds) * float64(time.Second))
}

func agoText(seconds float64) string {
	minutes := int(math.Floor(seconds / 60))
	switch {
	case minutes < 1:
		return "just now"
	case minutes == 1:
		return "a minute ago"
	default:
		return strconv.Itoa(minutes) + " minutes ago"
	}
}

func inText(wait time.Duration) string {
	minutes := int(math.Ceil(wait.Minutes()))
	switch {
	case minutes <= 1:
		return "in a minute"
	case minutes < 60:
		return "in " + strconv.Itoa(minutes) + " minutes"
	}
	hours := int(math.Ceil(wait.Hours()))
	if hours <= 1 {
		return "in an hour"
	}
	return "in " + strconv.Itoa(hours) + " hours"
}

// emailInvitation mails the person behind membershipID and reports what
// happened. A limit refusal comes back as both a status and the error, so
// Resend can answer 429 while a fresh invite just reports it.
func (h *Handler) emailInvitation(
	ctx context.Context, organizationID, membershipID, actorID string, resend bool,
) (InviteEmailStatus, error) {
	available := h.mail != nil && h.mail.Available()
	target, auditID, err := h.repo.reserveInviteEmail(ctx, organizationID, membershipID, actorID, resend, available)
	var limit *inviteEmailLimitError
	if errors.As(err, &limit) {
		return limit.status, err
	}
	if err != nil {
		return "", err
	}
	if !available {
		slog.InfoContext(ctx, "employer: invitation email not sent; outbound mail is not configured",
			"organizationId", organizationID, "membershipId", membershipID)
		return InviteEmailUnavailable, nil
	}
	sendCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), inviteEmailSendTimeout)
	defer cancel()
	sendErr := errors.New("invitation address is not deliverable")
	if address, parseErr := netmail.ParseAddress(target.Email); parseErr == nil && address.Address == target.Email {
		sendErr = h.mail.SendNotification(sendCtx, target.Email, invitationNotification(target, h.mail.AppBaseURL()))
	}
	if sendErr != nil {
		// sendCtx may be what just expired; the release must still run.
		releaseCtx, releaseCancel := context.WithTimeout(context.WithoutCancel(ctx), inviteEmailReleaseTimeout)
		releaseErr := h.repo.releaseInviteEmail(releaseCtx, organizationID, auditID)
		releaseCancel()
		if releaseErr != nil {
			slog.WarnContext(ctx, "employer: release unsent invitation email", "error", releaseErr)
		}
		telemetry.Failure(ctx, "employer.invitation_email", sendErr,
			"organizationId", organizationID, "membershipId", membershipID, "resend", resend)
		return InviteEmailFailed, nil
	}
	telemetry.Event(ctx, "employer.invitation_email",
		"outcome", "success", "organizationId", organizationID, "resend", resend)
	return InviteEmailSent, nil
}

func (h *Handler) handleResendInvite(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	memberID := r.PathValue("memberId")
	if !requireUUID(w, memberID, "This invitation no longer exists.") {
		return
	}
	organizationID := r.PathValue("orgId")
	status, err := h.emailInvitation(r.Context(), organizationID, memberID, p.ID, true)
	var limit *inviteEmailLimitError
	switch {
	case errors.As(err, &limit):
		w.Header().Set("Retry-After", strconv.Itoa(max(1, int(math.Ceil(limit.retryAfter.Seconds())))))
		httputil.WriteErr(w, http.StatusTooManyRequests, limit.message)
		return
	case errors.Is(err, ErrNotPendingInvite):
		httputil.WriteErr(w, http.StatusConflict, "They already joined your hiring team.")
		return
	case errors.Is(err, ErrNotFound):
		httputil.WriteErr(w, http.StatusNotFound, "This invitation no longer exists.")
		return
	case err != nil:
		writeRepositoryError(w, err)
		return
	}
	member, err := h.repo.GetMember(r.Context(), organizationID, memberID)
	if err != nil {
		writeRepositoryError(w, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"member": member, "emailStatus": status})
}

var inviteRoleLabels = map[string]string{
	RoleOwner: "an owner", RoleAdmin: "an admin", RoleRecruiter: "a recruiter",
	RoleHiringManager: "a hiring manager",
}

var inviteRoleAbilities = map[string]string{
	RoleOwner:         "run the company account, the team and every role",
	RoleAdmin:         "manage the team, publish roles and work with every candidate",
	RoleRecruiter:     "publish roles, review candidates, schedule interviews and message them",
	RoleHiringManager: "review candidates, add notes for the team and join interviews",
}

// inviteText makes a stored name safe for a subject line and short enough to
// read: control characters go, runs of space collapse, long names are cut.
func inviteText(value string, limit int) string {
	value = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, value)
	value = strings.Join(strings.Fields(value), " ")
	if runes := []rune(value); len(runes) > limit {
		value = strings.TrimSpace(string(runes[:limit-1])) + "…"
	}
	return value
}

// invitationNotification is the invitation, or the "you were added" note when
// the address already had an account and joined on the spot.
func invitationNotification(target inviteEmailTarget, appBase string) mail.NotificationData {
	company := inviteText(target.OrganizationName, 80)
	if company == "" {
		company = "a company"
	}
	inviter := inviteText(target.InviterName, 60)
	role := inviteRoleLabels[target.Role]
	if role == "" {
		role = "a teammate"
	}
	abilities := inviteRoleAbilities[target.Role]
	link := ""
	if base := strings.TrimRight(strings.TrimSpace(appBase), "/"); base != "" {
		link = base + "/jobs/employer"
	}
	who := "Your teammate"
	if inviter != "" {
		who = inviter
	}
	data := mail.NotificationData{
		Label:  "Hiring team",
		Hero:   mail.HeroJobs,
		Reason: "You received this because someone at " + company + " added this address to their hiring team on LinearBits. If you did not expect it, you can ignore this email.",
	}
	data.Title = who + " invited you to " + company + "’s hiring team"
	data.Message = who + " invited you to join " + company + "’s hiring team on LinearBits as " + role + "."
	if abilities != "" {
		data.Message += "\n\nAs " + role + " you can " + abilities + "."
	}
	data.StepsHeading = "How to join"
	data.Steps = []mail.Step{
		{Title: "Open Hiring Studio", Body: "Use the button below."},
		{Title: "Sign in with " + target.Email, Body: "Or create a free LinearBits account with that address. The invitation is tied to it."},
		{Title: "Accept the invitation", Body: company + " is waiting in Hiring Studio. Accept it to join; there is no code to enter."},
	}
	if link != "" {
		data.ActionURL, data.ActionText = link, "Join the hiring team"
	}
	return data
}
