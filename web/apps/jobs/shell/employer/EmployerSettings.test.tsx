/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({
  listMembers: vi.fn(),
  invite: vi.fn(),
  resend: vi.fn(),
  preferences: vi.fn(),
}));

vi.mock('@jobs/platform/api/employerApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/employerApi')>()),
  listEmployerMembers: api.listMembers,
  inviteEmployerMember: api.invite,
  resendEmployerInvite: api.resend,
  getEmployerNotificationPreferences: api.preferences,
}));

vi.mock('@jobs/platform/api/employerErpLinkApi', () => ({
  getEmployerErpLink: vi.fn(async () => ({
    ok: true,
    data: { available: false, link: null, canManage: false, emailVerified: false, companies: [] },
  })),
  putEmployerErpLink: vi.fn(),
  deleteEmployerErpLink: vi.fn(),
  syncEmployerErpLink: vi.fn(),
}));

import { EmployerApiError, type EmployerMembership } from '@jobs/platform/api/employerApi';
import { EmployerSettings } from './EmployerSettings';

const organization = {
  id: 'org-1',
  name: 'Acme',
  domain: 'acme.test',
  verificationStatus: 'verified' as const,
  currentUserRole: 'owner' as const,
};

const owner: EmployerMembership = {
  id: 'm-owner',
  organizationId: 'org-1',
  displayName: 'Grace Hopper',
  email: 'grace@acme.test',
  role: 'owner',
  status: 'active',
};

const pending: EmployerMembership = {
  id: 'm-pending',
  organizationId: 'org-1',
  email: 'ada@acme.test',
  role: 'recruiter',
  status: 'pending',
  createdAt: '2026-11-18T10:00:00Z',
};

function renderSettings() {
  render(<EmployerSettings organization={organization} onOrganizationUpdated={vi.fn()} />);
}

describe('EmployerSettings team invitations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listMembers.mockResolvedValue([owner, pending]);
    api.preferences.mockResolvedValue([]);
  });
  afterEach(cleanup);

  it('hides unknown notification choices until a retry loads real settings', async () => {
    api.preferences.mockRejectedValueOnce(new EmployerApiError('Request failed (404)', 404));
    renderSettings();
    expect(await screen.findByText('Couldn’t load your notification settings.')).toBeTruthy();
    expect(screen.queryByText(/Request failed|404/)).toBeNull();
    expect(screen.queryByLabelText('New applications email cadence')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save notifications' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry notifications' }));
    expect(
      (await screen.findByLabelText<HTMLInputElement>('New applications by email')).checked,
    ).toBe(true);
    expect(screen.queryByText('Couldn’t load your notification settings.')).toBeNull();
    expect(api.preferences).toHaveBeenCalledTimes(2);
  });

  it('says the invitation was emailed', async () => {
    api.invite.mockResolvedValue({
      member: { ...pending, id: 'm-new', email: 'lin@acme.test' },
      emailStatus: 'sent',
    });
    renderSettings();
    fireEvent.change(await screen.findByLabelText(/Work email/), {
      target: { value: 'Lin@Acme.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));

    expect(
      await screen.findByText(
        'Invitation emailed to lin@acme.test. They join as Recruiter by signing in to LinearBits with lin@acme.test.',
      ),
    ).toBeTruthy();
    expect(api.invite).toHaveBeenCalledWith('org-1', { email: 'lin@acme.test', role: 'recruiter' });
  });

  it('keeps a warning in the Team panel when nothing was emailed', async () => {
    api.invite.mockResolvedValue({
      member: { ...pending, id: 'm-new', email: 'lin@acme.test' },
      emailStatus: 'unavailable',
    });
    renderSettings();
    fireEvent.change(await screen.findByLabelText(/Work email/), {
      target: { value: 'lin@acme.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/email is not set up on this server/)).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/email is not set up on this server/)).toBeNull();
  });

  it('resends a pending invitation and shows when it can be resent again', async () => {
    api.resend.mockResolvedValueOnce({
      member: { ...pending, createdAt: '2026-11-18T11:00:00Z' },
      emailStatus: 'sent',
    });
    api.resend.mockRejectedValueOnce(
      new EmployerApiError(
        'We emailed this invitation just now. You can resend it in 10 minutes.',
        429,
      ),
    );
    renderSettings();
    const resend = await screen.findByRole('button', {
      name: 'Resend invitation to ada@acme.test',
    });
    // Only pending invitations offer Resend.
    expect(screen.getAllByRole('button', { name: /^Resend invitation/ })).toHaveLength(1);

    fireEvent.click(resend);
    expect(await screen.findByText('Invitation emailed to ada@acme.test again.')).toBeTruthy();
    expect(api.resend).toHaveBeenCalledWith('org-1', 'm-pending');

    fireEvent.click(screen.getByRole('button', { name: 'Resend invitation to ada@acme.test' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('alert')).getByText(/You can resend it in 10 minutes/),
      ).toBeTruthy(),
    );
  });
});
