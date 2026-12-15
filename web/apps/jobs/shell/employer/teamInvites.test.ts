import { describe, expect, it } from 'vitest';
import type { EmployerInviteResult } from '@jobs/platform/api/employerApi';
import { inviteNotice } from './teamInvites';

const pending = (emailStatus: EmployerInviteResult['emailStatus']): EmployerInviteResult => ({
  member: {
    id: 'm1',
    organizationId: 'org-1',
    email: 'ada@acme.test',
    role: 'recruiter',
    status: 'pending',
  },
  emailStatus,
});

describe('inviteNotice', () => {
  it('says the invitation was emailed and how they join', () => {
    expect(inviteNotice(pending('sent'), 'Recruiter', 'invite')).toEqual({
      tone: 'success',
      text: 'Invitation emailed to ada@acme.test. They join as Recruiter by signing in to LinearBits with ada@acme.test.',
    });
    expect(inviteNotice(pending('sent'), 'Recruiter', 'resend').text).toBe(
      'Invitation emailed to ada@acme.test again.',
    );
  });

  it('warns, with the way in, whenever nothing was emailed', () => {
    for (const status of ['unavailable', 'failed', 'limited'] as const) {
      const notice = inviteNotice(pending(status), 'Recruiter', 'invite');
      expect(notice.tone).toBe('warn');
      expect(notice.text).toContain('signing in to LinearBits with ada@acme.test');
    }
    expect(inviteNotice(pending('failed'), 'Recruiter', 'invite').text).toContain('Try Resend');
    expect(inviteNotice(pending('unavailable'), 'Recruiter', 'invite').text).toContain(
      'email is not set up on this server',
    );
  });

  it('does not claim a second email inside the resend window', () => {
    expect(inviteNotice(pending('recent'), 'Recruiter', 'invite').text).toContain(
      'did not send another copy',
    );
  });

  it('says an existing account joined at once', () => {
    const joined: EmployerInviteResult = {
      member: { ...pending('sent').member, status: 'active', displayName: 'Ada Lovelace' },
      emailStatus: 'sent',
    };
    expect(inviteNotice(joined, 'Admin', 'invite').text).toBe(
      'Ada Lovelace joined as Admin. We emailed them a link to Hiring Studio.',
    );
    expect(inviteNotice({ ...joined, emailStatus: 'unavailable' }, 'Admin', 'invite').text).toBe(
      'Ada Lovelace joined as Admin.',
    );
  });
});
