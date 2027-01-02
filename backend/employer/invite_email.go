package employer

import (
	"context"
	"errors"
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
	if !requireUUID(w, r, memberID, "This invitation no longer exists.") {
		return
	}
	organizationID := r.PathValue("orgId")
	status, err := h.emailInvitation(r.Context(), organizationID, memberID, p.ID, true)
	var limit *inviteEmailLimitError
	switch {
	case errors.As(err, &limit):
		w.Header().Set("Retry-After", strconv.Itoa(max(1, int(math.Ceil(limit.retryAfter.Seconds())))))
		httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", limit.message)
		return
	case errors.Is(err, ErrNotPendingInvite):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "They already joined your hiring team.")
		return
	case errors.Is(err, ErrNotFound):
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "This invitation no longer exists.")
		return
	case err != nil:
		writeRepositoryError(w, r, err)
		return
	}
	member, err := h.repo.GetMember(r.Context(), organizationID, memberID)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"member": sanitizeInvitedMembership(member), "emailStatus": status})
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
