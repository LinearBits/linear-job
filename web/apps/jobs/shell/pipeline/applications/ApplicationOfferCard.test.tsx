/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const getApplicationOffer = vi.hoisted(() => vi.fn());
const updateJobOffer = vi.hoisted(() => vi.fn());
const deleteJobOffer = vi.hoisted(() => vi.fn());
const requestConfirm = vi.hoisted(() => vi.fn());
vi.mock('@/lib/chrome/confirmDialogStore', () => ({ requestConfirm }));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => ({
  getApplicationOffer,
  createJobOffer: vi.fn(),
  updateJobOffer,
  deleteJobOffer,
  buildNegotiationPlan: vi.fn(),
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));

import { ApplicationOfferCard } from './ApplicationOfferCard';

const OFFER = {
  id: 'offer-1',
  companyName: 'Acme',
  roleTitle: 'SWE',
  currency: 'EUR',
  baseSalary: 150_000,
  annualBonusPct: 10,
  signOnBonus: 0,
  equityTotal: 80_000,
  equityVestYears: 4,
  recurringTotalComp: 185_000,
  year1TotalComp: 185_000,
};

describe('ApplicationOfferCard', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('edits the logged numbers in the offer currency', async () => {
    getApplicationOffer.mockResolvedValueOnce(OFFER);
    updateJobOffer.mockResolvedValueOnce({
      ok: true,
      data: { offer: { ...OFFER, baseSalary: 160_000 } },
    });
    render(
      <ApplicationOfferCard applicationId="app-1" companyName="Acme" roleTitle="SWE" canWrite />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit offer numbers' }));
    const base = screen.getByLabelText('Base (EUR)');
    expect(base).toHaveProperty('value', '150000');
    fireEvent.change(base, { target: { value: '160000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(updateJobOffer).toHaveBeenCalledWith('offer-1', {
        baseSalary: 160_000,
        annualBonusPct: 10,
        signOnBonus: 0,
        equityTotal: 80_000,
      }),
    );
    expect(await screen.findByText('€160,000')).toBeTruthy();
  });

  it('starts a new offer with no invented bonus, and fills only the blanks an offer leaves out', async () => {
    getApplicationOffer.mockResolvedValueOnce(null);
    render(
      <ApplicationOfferCard applicationId="app-1" companyName="Acme" roleTitle="SWE" canWrite />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Log offer numbers' }));
    const value = (label: RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
    expect(value(/^Bonus/)).toBe('');

    fireEvent.change(screen.getByLabelText(/equity/), { target: { value: '40000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salary only' }));
    expect(value(/^Bonus/)).toBe('0');
    expect(value(/equity/)).toBe('40000');
    expect(value(/^Base/)).toBe('');
  });

  it('deletes the logged numbers only after a yes, and lets you log again', async () => {
    getApplicationOffer.mockResolvedValueOnce(OFFER);
    deleteJobOffer.mockResolvedValue({ ok: true, data: { deleted: true } });
    render(
      <ApplicationOfferCard applicationId="app-1" companyName="Acme" roleTitle="SWE" canWrite />,
    );
    requestConfirm.mockResolvedValueOnce(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete offer numbers' }));
    await waitFor(() => expect(requestConfirm).toHaveBeenCalledTimes(1));
    expect(deleteJobOffer).not.toHaveBeenCalled();

    requestConfirm.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete offer numbers' }));
    expect(await screen.findByRole('button', { name: /Log offer numbers/ })).toBeTruthy();
    expect(deleteJobOffer).toHaveBeenCalledWith('offer-1');
  });

  it('shows no edit or delete to someone who can only look', async () => {
    getApplicationOffer.mockResolvedValueOnce(OFFER);
    render(
      <ApplicationOfferCard
        applicationId="app-1"
        companyName="Acme"
        roleTitle="SWE"
        canWrite={false}
      />,
    );
    expect(await screen.findByText('Offer numbers')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /offer numbers$/ })).toBeNull();
  });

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

  it('clears an offer expiry date by sending expiresAt: null', async () => {
    const expiring = { ...OFFER, expiresAt: '2027-01-15T23:59:59Z' };
    getApplicationOffer.mockResolvedValueOnce(expiring);
    updateJobOffer.mockResolvedValueOnce({
      ok: true,
      data: { offer: { ...OFFER, expiresAt: null } },
    });
    render(
      <ApplicationOfferCard applicationId="app-1" companyName="Acme" roleTitle="SWE" canWrite />,
    );
    expect(await screen.findByText('2027-01-15')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit offer numbers' }));
    expect((screen.getByLabelText('Expires') as HTMLInputElement).value).toBe('2027-01-15');
    fireEvent.click(screen.getByRole('button', { name: 'Clear date' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(updateJobOffer).toHaveBeenCalledWith('offer-1', {
        baseSalary: 150_000,
        annualBonusPct: 10,
        signOnBonus: 0,
        equityTotal: 80_000,
        expiresAt: null,
      }),
    );
  });
});
