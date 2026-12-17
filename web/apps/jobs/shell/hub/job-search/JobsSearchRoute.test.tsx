/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  signedIn: true,
  createManualApplication: vi.fn(),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => api.signedIn,
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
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

describe('JobsSearchRoute (Zero-Crawl Scout & Direct Intake)', () => {
  function openCapture() {
    render(
      <MemoryRouter initialEntries={['/jobs/search?company=Solaris&q=Engineer']}>
        <JobsSearchRoute />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/description or notes/i), {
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
    expect((screen.getByLabelText(/description or notes/i) as HTMLTextAreaElement).value).toBe(
      'Remote with benefits',
    );
    fireEvent.click(submit);
    expect(await screen.findByText(/Saved Engineer at Solaris/)).toBeTruthy();
  });

  it('rejects non-web links before a write', () => {
    const submit = openCapture();
    fireEvent.change(screen.getByLabelText(/Live ATS/), {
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
    fireEvent.change(screen.getByLabelText(/Live ATS \/ Job URL/i), {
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
