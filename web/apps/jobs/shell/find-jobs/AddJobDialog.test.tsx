/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  signedIn: true,
  createManualApplication: vi.fn(),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => api.signedIn,
}));
vi.mock('@jobs/shell/pipeline/applications/manualApplicationsApi', () => ({
  createManualApplication: api.createManualApplication,
}));

import {
  listGuestApplications,
  deleteGuestApplication,
} from '@jobs/store/guestPersistence/applicationsStore';
import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { AddJobDialog, type JobDraft } from './AddJobDialog';

beforeEach(() => {
  vi.clearAllMocks();
  api.signedIn = true;
  api.createManualApplication.mockResolvedValue({
    ok: true,
    data: { id: 'app-1', jobTitle: 'Staff Go Engineer', jobCompany: 'Stripe' },
  });
});

afterEach(cleanup);

function draw(draft: JobDraft) {
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <AddJobDialog draft={draft} onClose={onClose} />
    </MemoryRouter>,
  );
  return onClose;
}

describe('AddJobDialog', () => {
  it('sends a pasted description as the posting text, so the role gets a match', async () => {
    fireEvent.click(openCapture());
    await waitFor(() =>
      expect(api.createManualApplication).toHaveBeenCalledWith(
        expect.objectContaining({ description: 'Remote with benefits' }),
      ),
    );
    expect(api.createManualApplication.mock.calls[0]?.[0]).not.toHaveProperty('notes');
  });

  function openCapture() {
    draw({ company: 'Solaris', title: 'Engineer' });
    fireEvent.click(screen.getByRole('button', { name: /Next: Description & Match/ }));
    fireEvent.change(screen.getByLabelText(/Job description/i), {
      target: { value: 'Remote with benefits' },
    });
    return screen.getByRole('button', { name: 'Save to Pipeline' });
  }

  it('preserves notes on distinct, link-free guest roles and links to the right card', () => {
    api.signedIn = false;
    const submit = openCapture();
    try {
      fireEvent.click(submit);
      const [row] = listGuestApplications();
      expect(row).toMatchObject({
        notes: 'Remote with benefits',
        manualEntry: true,
        jobTitle: 'Engineer',
      });
      expect(row?.sourceUrl).toBeUndefined();
      expect(screen.getByRole('link', { name: 'Open Pipeline' }).getAttribute('href')).toContain(
        '?app=' + row?.id,
      );
      fireEvent.click(screen.getByRole('tab', { name: /Role & Link/ }));
      fireEvent.change(screen.getByLabelText(/Role title/i), { target: { value: 'Researcher' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save to Pipeline' }));
      expect(listGuestApplications().length).toBe(2);
      expect(api.createManualApplication).not.toHaveBeenCalled();
    } finally {
      for (const row of listGuestApplications()) deleteGuestApplication(row.id);
    }
  });

  it('keeps the draft on a duplicate posting and on transport failure', async () => {
    const submit = openCapture();
    api.createManualApplication
      .mockResolvedValueOnce({ ok: false, status: 409 })
      .mockRejectedValueOnce(new Error('Offline'));
    fireEvent.click(submit);
    expect((await screen.findByRole('alert')).textContent).toMatch(/already in Pipeline/);
    fireEvent.click(submit);
    expect(await screen.findByText(/Couldn’t confirm/)).toBeTruthy();
    expect((screen.getByLabelText(/Job description/i) as HTMLTextAreaElement).value).toBe(
      'Remote with benefits',
    );
    fireEvent.click(submit);
    expect(await screen.findByText(/Saved Engineer at Solaris/)).toBeTruthy();
  });

  it('shows the saved job instead of adding a second one, unless it is a different opening', async () => {
    api.createManualApplication.mockResolvedValueOnce({
      ok: false,
      status: 409,
      error: 'this job is already in your pipeline',
      tracked: {
        canAddSeparately: true,
        application: {
          id: 'app-7',
          status: 'applied',
          sourceUrl: 'https://www.linkedin.com/jobs/view/7',
        },
      },
    });
    fireEvent.click(openCapture());
    const notice = within(await screen.findByRole('alert'));
    expect(notice.getByText('Already in your pipeline: Applied, from LinkedIn.')).toBeTruthy();
    expect(notice.getByRole('link', { name: 'Open it' }).getAttribute('href')).toBe(
      '/jobs/pipeline?app=app-7',
    );
    fireEvent.click(notice.getByRole('button', { name: /different opening/ }));
    expect(await screen.findByText(/Saved Engineer at Solaris/)).toBeTruthy();
    expect(api.createManualApplication).toHaveBeenLastCalledWith(
      expect.objectContaining({ separate: true }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('rejects non-web links before a write', () => {
    const submit = openCapture();
    fireEvent.click(screen.getByRole('tab', { name: /Role & Link/ }));
    fireEvent.change(screen.getByLabelText(/Job link/), {
      target: { value: 'ftp://files.example.org/jobs' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save to Pipeline' }));
    expect(screen.getByRole('alert').textContent).toMatch(/http or https/);
    expect(api.createManualApplication).not.toHaveBeenCalled();
  });

  it('captures a pasted role URL directly into Pipeline and offers AI Apply', async () => {
    draw({ company: 'Stripe' });
    expect((screen.getByLabelText(/^Company/i) as HTMLInputElement).value).toBe('Stripe');

    fireEvent.change(screen.getByLabelText(/Role title/i), {
      target: { value: 'Staff Go Engineer' },
    });
    fireEvent.change(screen.getByLabelText(/Job link/i), {
      target: { value: 'https://stripe.com/jobs/listing/staff-go' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save to Pipeline' }));

    await waitFor(() =>
      expect(api.createManualApplication).toHaveBeenCalledWith(
        expect.objectContaining({
          company: 'Stripe',
          title: 'Staff Go Engineer',
          url: 'https://stripe.com/jobs/listing/staff-go',
          status: 'saved',
        }),
      ),
    );
    expect(await screen.findByText(/Saved Staff Go Engineer at Stripe/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review in AI Apply' }).getAttribute('href')).toBe(
      '/jobs/apply/ai?view=saved',
    );
  });

  it.each([
    ['https://jobs.ashbyhq.com/open-ai/1', 'Open Ai'],
    ['https://acme.wd1.myworkdayjobs.com/en-US/careers/job/1', 'Acme'],
    ['https://example.com/jobs/1', ''],
  ])('names the employer from %s', (url, company) => {
    draw({ url });
    expect((screen.getByLabelText(/^Company/i) as HTMLInputElement).value).toBe(company);
  });

  it('counts a new company as unsaved, and nothing right after a save', async () => {
    draw({ title: 'Engineer', company: 'Solaris' });
    const company = screen.getByLabelText('Company *');
    expect(hasUnsavedEdits()).toBe(false);
    fireEvent.change(company, { target: { value: 'Stripe' } });
    expect(hasUnsavedEdits()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Save to Pipeline' }));
    await screen.findByText(/Saved Engineer at Stripe/);
    expect(hasUnsavedEdits()).toBe(false);
    fireEvent.change(company, { target: { value: 'Acme' } });
    expect(hasUnsavedEdits()).toBe(true);
  });

  it('closes from its own button', () => {
    const onClose = draw({});
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
