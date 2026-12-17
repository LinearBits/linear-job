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
    expect(screen.getByRole('link', { name: 'Queue in AI Apply' }).getAttribute('href')).toBe(
      '/jobs/apply/ai',
    );
  });
});
