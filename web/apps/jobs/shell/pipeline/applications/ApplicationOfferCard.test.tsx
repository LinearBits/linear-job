/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const getApplicationOffer = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/jobs/data/featuresApi', () => ({
  getApplicationOffer,
  createJobOffer: vi.fn(),
  buildNegotiationPlan: vi.fn(),
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));

import { ApplicationOfferCard } from './ApplicationOfferCard';

describe('ApplicationOfferCard', () => {
  it('offers Retry, not a second offer, when the offer could not be read', async () => {
    getApplicationOffer
      .mockRejectedValueOnce(new Error('Server error'))
      .mockResolvedValueOnce(null);
    render(
      <ApplicationOfferCard applicationId="app-1" companyName="Acme" roleTitle="SWE" canWrite />,
    );
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Could not load/));
    expect(screen.queryByRole('button', { name: /Log offer numbers/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Log offer numbers/ })).toBeTruthy(),
    );
    expect(getApplicationOffer).toHaveBeenCalledTimes(2);
  });
});
