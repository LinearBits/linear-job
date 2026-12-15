import type { EmployerInviteResult } from '@jobs/platform/api/employerApi';

export interface InviteNotice {
  /** success rides the page status; warn stays in the Team panel until dismissed. */
  tone: 'success' | 'warn';
  text: string;
}

/**
 * What the team panel says after an invite or a Resend: whether the
 * invitation email went out and, when it did not, how the person still joins
 * (signing in with the invited address links the invitation).
 */
export function inviteNotice(
  { member, emailStatus }: EmployerInviteResult,
  roleLabel: string,
  mode: 'invite' | 'resend',
): InviteNotice {
  const email = member.email || 'them';
  if (member.status === 'active') {
    const name = member.displayName || member.email || 'They';
    return {
      tone: 'success',
      text:
        emailStatus === 'sent'
          ? `${name} joined as ${roleLabel}. We emailed them a link to Hiring Studio.`
          : `${name} joined as ${roleLabel}.`,
    };
  }
  const howToJoin = `They join as ${roleLabel} by signing in to LinearBits with ${email}.`;
  switch (emailStatus) {
    case 'sent':
      return {
        tone: 'success',
        text:
          mode === 'resend'
            ? `Invitation emailed to ${email} again.`
            : `Invitation emailed to ${email}. ${howToJoin}`,
      };
    case 'recent':
      return {
        tone: 'success',
        text: `Invitation for ${email} updated. We emailed it a few minutes ago, so we did not send another copy.`,
      };
    case 'limited':
      return {
        tone: 'warn',
        text: `Invitation saved, but today’s invitation emails are used up. ${howToJoin}`,
      };
    case 'failed':
      return {
        tone: 'warn',
        text: `Invitation saved, but the email to ${email} did not send. Try Resend in a minute. ${howToJoin}`,
      };
    case 'unavailable':
      return {
        tone: 'warn',
        text: `Invitation saved, but email is not set up on this server, so nothing was sent. ${howToJoin}`,
      };
    default:
      return { tone: 'success', text: `Invitation saved. ${howToJoin}` };
  }
}
