/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { ApplicationContactsPanel } from './ApplicationContactsPanel';

const api = vi.hoisted(() => ({
  listContacts: vi.fn(),
  listFollowUps: vi.fn(),
  createContact: vi.fn(),
  setApplicationContact: vi.fn(),
  createContactTouch: vi.fn(),
  updateContact: vi.fn(),
  deleteContact: vi.fn(),
}));

vi.mock('@jobs/shell/jobs/data/jobsApi', () => api);

/** A follow-up time the form accepts: the picker refuses one already past. */
const FUTURE_SLOT = `${new Date().getFullYear() + 1}-08-20T13:00`;

const contact = {
  id: 'contact-1',
  companyName: 'Example Labs',
  fullName: 'Sam Recruiter',
  role: 'Recruiter',
  email: 'sam@example.test',
  linkedinUrl: '',
  relationship: 'recruiter' as const,
  source: 'manual' as const,
  notes: '',
  createdAt: '2026-07-27T00:00:00Z',
  updatedAt: '2026-07-27T00:00:00Z',
};

describe('ApplicationContactsPanel', () => {
  beforeEach(() => {
    api.listFollowUps.mockReset().mockResolvedValue([]);
    api.listContacts.mockReset().mockResolvedValue([]);
    api.createContact.mockReset().mockResolvedValue({
      ok: true,
      data: {
        id: 'contact-1',
        companyName: 'Example Labs',
        fullName: 'Sam Recruiter',
        role: 'Recruiter',
        email: 'sam@example.test',
        linkedinUrl: '',
        relationship: 'recruiter',
        source: 'manual',
        notes: '',
        createdAt: '2026-07-27T00:00:00Z',
        updatedAt: '2026-07-27T00:00:00Z',
      },
    });
    api.setApplicationContact.mockReset().mockResolvedValue({ ok: true, data: null });
    api.createContactTouch.mockReset().mockResolvedValue({ ok: true, data: { id: 1 } });
    api.updateContact.mockReset();
    api.deleteContact.mockReset().mockResolvedValue({ ok: true, data: null });
  });

  it('edits a contact inline with the create fields', async () => {
    api.listContacts.mockResolvedValue([contact]);
    api.updateContact.mockResolvedValue({
      ok: true,
      data: {
        ...contact,
        fullName: 'Sam Rivera',
        role: 'Hiring manager',
        relationship: 'hiring_manager',
      },
    });
    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Sam Recruiter' }));
    const form = screen.getByRole('form', { name: 'Edit Sam Recruiter' });
    expect((screen.getByRole('textbox', { name: 'Contact email' }) as HTMLInputElement).value).toBe(
      'sam@example.test',
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Contact full name' }), {
      target: { value: 'Sam Rivera' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Contact role' }), {
      target: { value: 'Hiring manager' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Relationship' }), {
      target: { value: 'hiring_manager' },
    });
    fireEvent.submit(form);

    await waitFor(() =>
      expect(api.updateContact).toHaveBeenCalledWith('contact-1', {
        fullName: 'Sam Rivera',
        role: 'Hiring manager',
        email: 'sam@example.test',
        relationship: 'hiring_manager',
      }),
    );
    expect(await screen.findByText('Sam Rivera')).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Edit Sam Recruiter' })).toBeNull();
  });

  it('counts a changed relationship and a picked follow-up date as unsaved', async () => {
    api.listContacts.mockResolvedValue([contact]);
    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Sam Recruiter' }));
    const relationship = () => screen.getByRole('combobox', { name: 'Relationship' });
    expect(hasUnsavedEdits()).toBe(false);
    fireEvent.change(relationship(), { target: { value: 'hiring_manager' } });
    expect(hasUnsavedEdits()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Add contact' }));
    expect(hasUnsavedEdits()).toBe(false);
    fireEvent.change(relationship(), { target: { value: 'referral' } });
    expect(hasUnsavedEdits()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(hasUnsavedEdits()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Schedule follow-up with Sam Recruiter' }));
    expect(hasUnsavedEdits()).toBe(false);
    fireEvent.change(screen.getByLabelText('Follow-up date and time'), {
      target: { value: FUTURE_SLOT },
    });
    expect(hasUnsavedEdits()).toBe(true);
  });

  it('keeps the edit form open and shows the error when the update fails', async () => {
    api.listContacts.mockResolvedValue([contact]);
    api.updateContact.mockResolvedValue({
      ok: false,
      status: 400,
      error: 'fullName cannot be empty',
    });
    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Sam Recruiter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('fullName cannot be empty')).toBeTruthy();
    expect(screen.getByRole('form', { name: 'Edit Sam Recruiter' })).toBeTruthy();
  });

  it('deletes a contact everywhere only after confirming, unlike detach', async () => {
    api.listContacts.mockResolvedValue([contact]);
    const original = window.confirm;
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    window.confirm = confirm;
    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Sam Recruiter' }));
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/every application/));
    expect(api.deleteContact).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Sam Recruiter' }));
    await waitFor(() => expect(api.deleteContact).toHaveBeenCalledWith('contact-1'));
    await waitFor(() => expect(screen.queryByText('Sam Recruiter')).toBeNull());
    expect(api.setApplicationContact).not.toHaveBeenCalled();
    window.confirm = original;
  });

  it('says when contacts fail to load and retries', async () => {
    api.listContacts.mockRejectedValueOnce(new Error('offline'));
    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    expect(await screen.findByText(/Contacts could not be loaded/)).toBeTruthy();
    expect(screen.queryByText('Contact update failed')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/Add the recruiter/)).toBeTruthy();
  });

  it('keeps contact actions available if only the follow-up request fails', async () => {
    api.listContacts.mockResolvedValue([contact]);
    api.listFollowUps.mockRejectedValueOnce(new Error('Reminders unavailable'));
    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    expect(await screen.findByText('Sam Recruiter')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit Sam Recruiter' })).toBeTruthy();
    expect(screen.getByText(/Follow-ups could not be loaded/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText(/Follow-ups could not be loaded/)).toBeNull());
  });

  it('shows contacts read-only while an admin views the account', async () => {
    api.listContacts.mockResolvedValue([contact]);
    render(
      <ApplicationContactsPanel
        applicationId="application-1"
        companyName="Example Labs"
        canWrite={false}
      />,
    );

    expect(await screen.findByText('Sam Recruiter')).toBeTruthy();
    expect(screen.getByText('Read-only while viewing as this member.')).toBeTruthy();
    expect(screen.queryByText(/Sign in/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add contact' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Detach Sam Recruiter' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit Sam Recruiter' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Sam Recruiter' })).toBeNull();
  });

  it('creates and attaches a contact to the application', async () => {
    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    await screen.findByText(/Add the recruiter/);
    fireEvent.click(screen.getByRole('button', { name: 'Add contact' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Contact full name' }), {
      target: { value: 'Sam Recruiter' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Contact email' }), {
      target: { value: 'sam@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save contact' }));

    await waitFor(() =>
      expect(api.createContact).toHaveBeenCalledWith(
        expect.objectContaining({
          companyName: 'Example Labs',
          fullName: 'Sam Recruiter',
          email: 'sam@example.test',
        }),
      ),
    );
    expect(api.setApplicationContact).toHaveBeenCalledWith('application-1', 'contact-1');
    expect(await screen.findByText('Sam Recruiter')).toBeTruthy();
  });

  it('retries the attachment of a created contact without adding a duplicate', async () => {
    api.setApplicationContact.mockResolvedValueOnce({
      ok: false,
      status: 503,
      error: 'Could not attach contact',
    });
    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    await screen.findByText(/Add the recruiter/);
    fireEvent.click(screen.getByRole('button', { name: 'Add contact' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Contact full name' }), {
      target: { value: 'Sam Recruiter' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save contact' }));
    await screen.findByText('Could not attach contact');
    fireEvent.click(screen.getByRole('button', { name: 'Save contact' }));

    expect(await screen.findByText('Sam Recruiter')).toBeTruthy();
    expect(api.createContact).toHaveBeenCalledTimes(1);
    expect(api.setApplicationContact).toHaveBeenCalledTimes(2);
    expect(api.setApplicationContact).toHaveBeenLastCalledWith('application-1', 'contact-1');
  });

  // NOTE: GET /api/jobs/follow-ups is ListDueFollowUps server-side — it filters on
  // `follow_up_at <= now`, so only already-due reminders come back. A future-dated
  // row here would be a payload the real endpoint cannot produce; surfacing
  // not-yet-due reminders across a remount needs a backend change (linear-backend-go).
  it('reads due follow-ups back onto the contact row', async () => {
    api.listContacts.mockResolvedValue([contact]);
    api.listFollowUps.mockResolvedValue([
      {
        id: 4,
        contactId: 'contact-1',
        applicationId: 'application-1',
        channel: 'email',
        summary: 'Ask about the panel',
        followUpAt: '2026-07-28T15:30:00.000Z',
        contactName: 'Sam Recruiter',
        companyName: 'Example Labs',
      },
    ]);

    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    expect(await screen.findByText(/Follow up Jul 28/)).toBeTruthy();
  });

  it('shows the follow-up it just scheduled instead of silently closing the form', async () => {
    api.listContacts.mockResolvedValue([contact]);
    api.createContactTouch.mockResolvedValue({
      ok: true,
      data: { id: 9, contactId: 'contact-1', followUpAt: '2026-08-20T17:00:00.000Z' },
    });

    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Schedule follow-up with Sam Recruiter' }),
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Follow-up summary' }), {
      target: { value: 'Ask about the panel' },
    });
    fireEvent.change(screen.getByLabelText('Follow-up date and time'), {
      target: { value: FUTURE_SLOT },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule follow-up' }));

    await waitFor(() => expect(api.createContactTouch).toHaveBeenCalled());
    expect(await screen.findByText(/Follow up Aug/)).toBeTruthy();
  });
  it('keeps showing an earlier due follow-up after scheduling a later one', async () => {
    api.listContacts.mockResolvedValue([contact]);
    api.listFollowUps.mockResolvedValue([
      {
        id: 4,
        contactId: 'contact-1',
        applicationId: 'application-1',
        channel: 'email',
        summary: 'Ask about the panel',
        followUpAt: '2026-07-28T15:30:00.000Z',
        contactName: 'Sam Recruiter',
        companyName: 'Example Labs',
      },
    ]);
    api.createContactTouch.mockResolvedValue({
      ok: true,
      data: { id: 9, contactId: 'contact-1', followUpAt: '2026-08-20T17:00:00.000Z' },
    });

    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);
    expect(await screen.findByText(/Follow up Jul 28/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Schedule follow-up with Sam Recruiter' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Follow-up summary' }), {
      target: { value: 'Check in again' },
    });
    fireEvent.change(screen.getByLabelText('Follow-up date and time'), {
      target: { value: FUTURE_SLOT },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule follow-up' }));

    await waitFor(() => expect(api.createContactTouch).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: 'Follow-up summary' })).toBeNull(),
    );
    expect(screen.getByText(/Follow up Jul 28/)).toBeTruthy();
    expect(screen.queryByText(/Follow up Aug/)).toBeNull();
  });

  it('flags a due follow-up as overdue and refuses to schedule one in the past', async () => {
    api.listContacts.mockResolvedValue([contact]);
    api.listFollowUps.mockResolvedValue([
      {
        id: 4,
        contactId: 'contact-1',
        applicationId: 'application-1',
        channel: 'email',
        summary: 'Ask about the panel',
        followUpAt: '2026-07-28T15:30:00.000Z',
        contactName: 'Sam Recruiter',
        companyName: 'Example Labs',
      },
    ]);
    render(<ApplicationContactsPanel applicationId="application-1" companyName="Example Labs" />);
    expect(await screen.findByText(/overdue/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Schedule follow-up with Sam Recruiter' }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Follow-up summary' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Follow-up summary' }), {
      target: { value: 'Too late' },
    });
    fireEvent.change(screen.getByLabelText('Follow-up date and time'), {
      target: { value: '2020-01-01T09:00' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Follow up with Sam Recruiter' }));
    expect(await screen.findByText('Pick a follow-up time that is still ahead.')).toBeTruthy();
    expect(api.createContactTouch).not.toHaveBeenCalled();
  });
});
