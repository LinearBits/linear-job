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
import { JobsSearchRoute } from './JobsSearchRoute';

beforeEach(() => {
  vi.clearAllMocks();
  api.signedIn = true;
  api.createManualApplication.mockResolvedValue({
    ok: true,
    data: { id: 'app-1', jobTitle: 'Staff Go Engineer', jobCompany: 'Stripe' },
  });
});

afterEach(cleanup);

vi.mock('./LinkedJobDrawer', () => ({
  LinkedJobDrawer: ({ jobId, onClose }: { jobId: string; onClose: () => void }) => (
    <div role="dialog" aria-label={`Posting ${jobId}`}>
      <button type="button" onClick={onClose}>
        Close posting
      </button>
    </div>
  ),
}));

describe('JobsSearchRoute (Zero-Crawl Scout & Direct Intake)', () => {
  it('opens the posting a link names and returns to the page when it closes', async () => {
    render(
      <MemoryRouter initialEntries={['/jobs/search?job=job-9']}>
        <JobsSearchRoute />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('dialog', { name: 'Posting job-9' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close posting' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('heading', { name: 'Find jobs' })).toBeTruthy();
  });

  it('opens one search on every job board', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/search']}>
        <JobsSearchRoute />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Role or skill'), { target: { value: 'C++ & Go' } });
    fireEvent.change(screen.getByLabelText('City or remote'), { target: { value: 'Austin, TX' } });
    const href = (name: string) =>
      new URL(screen.getByRole('link', { name }).getAttribute('href') ?? '');
    expect(href('LinkedIn').searchParams.get('keywords')).toBe('C++ & Go');
    expect(href('LinkedIn').searchParams.get('location')).toBe('Austin, TX');
    expect(href('Indeed').searchParams.get('q')).toBe('C++ & Go');
    expect(href('Indeed').searchParams.get('l')).toBe('Austin, TX');
  });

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
    render(
      <MemoryRouter initialEntries={['/jobs/search?company=Solaris&q=Engineer']}>
        <JobsSearchRoute />
      </MemoryRouter>,
    );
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
      fireEvent.change(screen.getByLabelText(/Role title/i), { target: { value: 'Researcher' } });
      fireEvent.click(submit);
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
    fireEvent.change(screen.getByLabelText(/Job link/), {
      target: { value: 'ftp://files.example.org/jobs' },
    });
    fireEvent.click(submit);
    expect(screen.getByRole('alert').textContent).toMatch(/http or https/);
    expect(api.createManualApplication).not.toHaveBeenCalled();
  });

  it('captures a pasted role URL directly into Pipeline and offers AI Apply', async () => {
    render(
      <MemoryRouter initialEntries={['/jobs/search?company=Stripe']}>
        <JobsSearchRoute />
      </MemoryRouter>,
    );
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
});
