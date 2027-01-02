/**
 * @vitest-environment happy-dom
 */
import {
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRuntime, createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';

const features = vi.hoisted(() => ({
  createJobOffer: vi.fn(),
  updateJobOffer: vi.fn(),
  deleteJobOffer: vi.fn(),
  listJobOffers: vi.fn(),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => features);
const requestConfirm = vi.hoisted(() => vi.fn());
vi.mock('@/lib/chrome/confirmDialogStore', () => ({ requestConfirm }));
const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => auth.signedIn }));

import { resetJobsAccountScopeForTests, setJobsAccountScope } from '@jobs/store/jobsAccountScope';
import { OfferComparison } from './OfferComparison';
import { mergeServerOffers, offerTotals } from './offerDraft';
import { parseAmount } from './offerAmount';

const STORAGE_KEY = 'linearbits:jobs:offer-compare:v1';

function type(label: string, value: string) {
  fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
}

function totalCells(rowName: RegExp) {
  const row = screen.getByRole('rowheader', { name: rowName }).closest('tr')!;
  return within(row).getAllByRole('cell');
}

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);
const render = (ui: ReactElement) => rtlRender(ui, { wrapper });

describe('OfferComparison', () => {
  beforeEach(() => {
    runtime = createTestRuntime();
    resetJobsAccountScopeForTests(runtime);
    localStorage.clear();
    vi.clearAllMocks();
    auth.signedIn = true;
    features.listJobOffers.mockResolvedValue([]);
    requestConfirm.mockResolvedValue(true);
  });
  afterEach(() => {
    cleanup();
    resetJobsAccountScopeForTests(runtime);
  });

  it('reads typed amounts the way people write them', () => {
    expect(parseAmount('$180,000')).toBe(180_000);
    expect(parseAmount('180k')).toBe(180_000);
    expect(parseAmount('')).toBe(0);
    expect(parseAmount('abc')).toBe(0);
    expect(parseAmount('120-150k')).toBe(120_000);
    expect(parseAmount('120,000-150k')).toBe(120_000);
    expect(parseAmount('$120 – $150k')).toBe(120_000);
    expect(parseAmount('-120000')).toBe(0);
    expect(parseAmount('120abc')).toBe(0);
    expect(parseAmount('1.2.3')).toBe(0);
    expect(parseAmount('€85.000')).toBe(85_000);
    expect(parseAmount('85 000 €')).toBe(85_000);
    expect(parseAmount('1.2M')).toBe(1_200_000);
    expect(parseAmount('1,5k')).toBe(1_500);
    expect(parseAmount('12.5')).toBe(12.5);
    expect(parseAmount('$180,000.50')).toBe(180_000.5);
    expect(parseAmount('15%')).toBe(15);
    expect(
      offerTotals({
        id: 'a',
        name: 'A',
        base: '100000',
        bonusPct: '15',
        equity: '20000',
        signOn: '10000',
        benefits: '5000',
      }),
    ).toEqual({ bonus: 15_000, annualized: 140_000, firstYear: 150_000 });
  });

  it('totals each offer and marks the highest first-year and annualized pay', () => {
    render(<OfferComparison currency="USD" />);
    type('Offer 1 name', 'Acme');
    type('Offer 2 name', 'Globex');
    type('Acme base salary', '150000');
    type('Acme target bonus (% of base)', '10');
    type('Acme equity per year', '20000');
    type('Acme sign-on bonus', '10000');
    type('Acme benefits value', '5000');
    type('Globex base salary', '170k');
    type('Globex equity per year', '10000');
    type('Globex sign-on bonus', '30000');

    expect(screen.getByText('≈ $15,000')).toBeTruthy();
    const [acmeFirst, globexFirst] = totalCells(/First-year total/);
    expect(acmeFirst!.textContent).toBe('$200,000$10,000 less');
    expect(within(globexFirst!).getByText('Highest')).toBeTruthy();
    expect(within(globexFirst!).getByText('$210,000')).toBeTruthy();

    const [acmeYear, globexYear] = totalCells(/Annualized total/);
    expect(within(acmeYear!).getByText('$190,000')).toBeTruthy();
    expect(within(acmeYear!).getByText('Highest')).toBeTruthy();
    expect(globexYear!.textContent).toBe('$180,000$10,000 less');
  });

  it('marks nothing until two offers have pay to compare', () => {
    render(<OfferComparison currency="USD" />);
    type('Offer 1 base salary', '120000');
    expect(screen.queryByText('Highest')).toBeNull();
  });

  it('compares up to three offers and removes back down to two', () => {
    render(<OfferComparison currency="EUR" />);
    const add = screen.getByRole('button', { name: 'Add offer' });
    fireEvent.click(add);
    expect(screen.getByRole('textbox', { name: 'Offer 3 name' })).toBeTruthy();
    expect(add).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Offer 2' }));
    expect(screen.getAllByRole('textbox', { name: /^Offer \d name$/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('keeps offers on this device and clears them on request', () => {
    const first = render(<OfferComparison currency="USD" />);
    type('Offer 1 name', 'Initech');
    type('Initech base salary', '99000');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')[0]).toMatchObject({
      name: 'Initech',
      base: '99000',
    });
    first.unmount();

    render(<OfferComparison currency="USD" />);
    expect(screen.getByRole('textbox', { name: 'Offer 1 name' })).toHaveProperty(
      'value',
      'Initech',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('textbox', { name: 'Offer 1 name' })).toHaveProperty('value', '');
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Undo clear' }));
    expect(screen.getByRole('textbox', { name: 'Offer 1 name' })).toHaveProperty(
      'value',
      'Initech',
    );
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
  });

  it('syncs once per click and names the percentile as an ordinal', async () => {
    let finish: (value: { ok: true }) => void = () => {};
    features.createJobOffer.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(<OfferComparison currency="USD" />);
    type('Offer 1 name', 'Acme');
    type('Acme base salary', '160000');
    const sync = screen.getByRole('button', { name: 'Sync & benchmark' });
    fireEvent.click(sync);
    fireEvent.click(screen.getByRole('button', { name: 'Syncing…' }));
    expect(features.createJobOffer).toHaveBeenCalledTimes(1);
    finish({ ok: true });
    expect(
      await screen.findByText(/Top offer sits at the \d+(?:st|nd|rd|th) market percentile/),
    ).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sync & benchmark' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
  });

  it('keeps offers on the device when syncing fails', async () => {
    features.createJobOffer.mockRejectedValue(new Error('offline'));
    render(<OfferComparison currency="USD" />);
    type('Offer 1 name', 'Acme');
    fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
    expect(
      await screen.findByText(
        'Couldn’t reach your account. Your offers are still saved on this device.',
      ),
    ).toBeTruthy();
  });

  it('keeps each account’s offers to itself on a shared browser', () => {
    const signIn = (userId: string) =>
      setJobsAccountScope(
        {
          configured: true,
          loading: false,
          userId,
          isAnonymous: false,
          impersonating: false,
        },
        runtime,
      );
    signIn('user-a');
    const first = render(<OfferComparison currency="USD" />);
    type('Offer 1 name', 'Initech');
    type('Initech base salary', '99000');
    first.unmount();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    signIn('user-b');
    const second = render(<OfferComparison currency="USD" />);
    expect(screen.getByRole('textbox', { name: 'Offer 1 name' })).toHaveProperty('value', '');
    second.unmount();

    signIn('user-a');
    render(<OfferComparison currency="USD" />);
    expect(screen.getByRole('textbox', { name: 'Offer 1 name' })).toHaveProperty(
      'value',
      'Initech',
    );
  });

  it('starts fresh when the saved offers are unreadable', () => {
    localStorage.setItem(STORAGE_KEY, '{not json');
    render(<OfferComparison currency="USD" />);
    expect(screen.getAllByRole('textbox', { name: /^Offer \d name$/ })).toHaveLength(2);
  });

  it('stacks the guest sheet caption above the undo toolbar at phone widths', () => {
    render(<OfferComparison currency="USD" bare />);
    fireEvent.click(screen.getByRole('button', { name: /Try sample/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    const undo = screen.getByRole('button', { name: 'Undo clear' });
    const caption = screen.getByText(/First-year and annualized total pay/);
    // The DOM test environment has no layout engine. Check the mobile-first
    // layout and its wider breakpoint on the actual sheet header.
    const header = caption.parentElement!;
    expect(header.contains(undo)).toBe(true);
    expect(header.classList.contains('flex-col')).toBe(true);
    expect(header.classList.contains('sm:flex-row')).toBe(true);
    fireEvent.click(undo);
    expect(screen.getByRole('textbox', { name: 'Offer 1 name' })).toHaveProperty(
      'value',
      'Offer A',
    );
  });

  it('loads sample offers and duplicates an offer column', () => {
    render(<OfferComparison currency="USD" />);
    fireEvent.click(screen.getByRole('button', { name: /Try sample/i }));
    expect(screen.getByRole('textbox', { name: 'Offer 1 name' })).toHaveProperty(
      'value',
      'Offer A',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Offer A' }));
    expect(screen.getByRole('textbox', { name: 'Offer 3 name' })).toHaveProperty(
      'value',
      'Offer A (copy)',
    );
  });

  describe('saving to the account', () => {
    const record = (over: Record<string, unknown> = {}) => ({
      id: 'srv-1',
      companyName: 'Acme',
      roleTitle: 'Acme',
      currency: 'USD',
      baseSalary: 150_000,
      annualBonusPct: 10,
      signOnBonus: 5_000,
      equityTotal: 80_000,
      equityVestYears: 4,
      annualEquity: 20_000,
      benefitsAnnual: 0,
      ...over,
    });

    it('merges saved offers into empty columns and links same-named ones', () => {
      const local = [
        { id: 'a', name: 'Globex', base: '1', bonusPct: '', equity: '', signOn: '', benefits: '' },
        { id: 'b', name: '', base: '', bonusPct: '', equity: '', signOn: '', benefits: '' },
      ];
      const merged = mergeServerOffers(
        local,
        [
          record(),
          record({ id: 'srv-2', companyName: 'globex' }),
          record({ id: 'srv-3', currency: 'EUR' }),
        ] as never,
        'usd',
      );
      expect(merged).toHaveLength(2);
      expect(merged[0]).toMatchObject({ id: 'a', name: 'Globex', base: '1', serverId: 'srv-2' });
      expect(merged[1]).toMatchObject({
        serverId: 'srv-1',
        name: 'Acme',
        base: '150000',
        bonusPct: '10',
        equity: '20000',
        signOn: '5000',
        benefits: '',
      });
      // Already linked: merging again changes nothing.
      expect(mergeServerOffers(merged, [record()] as never, 'USD')).toEqual(merged);
    });

    it('preserves the original grant after a reload and uses its term for annual edits', async () => {
      const grant = { equityTotal: 100_001, equityVestYears: 3 };
      const saved = record({ ...grant, annualEquity: 33_334 });
      features.listJobOffers.mockResolvedValueOnce([saved]);
      features.updateJobOffer.mockResolvedValue({ ok: true, data: { offer: saved } });
      const first = render(<OfferComparison currency="USD" />);
      await screen.findByLabelText('Acme base salary');
      first.unmount();
      features.listJobOffers.mockResolvedValue(null);
      render(<OfferComparison currency="USD" />);
      type('Acme base salary', '155000');
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      await screen.findByText('Saved 1 offer to your account.');
      expect(features.updateJobOffer).toHaveBeenCalledWith(
        'srv-1',
        expect.objectContaining({ ...grant, baseSalary: 155_000 }),
      );
      type('Acme equity per year', '35000');
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      await waitFor(() =>
        expect(features.updateJobOffer).toHaveBeenLastCalledWith(
          'srv-1',
          expect.objectContaining({ equityTotal: 105_000, equityVestYears: 3 }),
        ),
      );
    });

    it('loads saved offers, updates them on save and creates only new ones', async () => {
      features.listJobOffers.mockResolvedValue([record()]);
      features.updateJobOffer.mockResolvedValue({ ok: true, data: { offer: record() } });
      features.createJobOffer.mockResolvedValue({
        ok: true,
        data: { offer: record({ id: 'srv-new', companyName: 'Globex' }) },
      });
      render(<OfferComparison currency="USD" />);
      await waitFor(() =>
        expect(screen.getByRole('textbox', { name: 'Offer 1 name' })).toHaveProperty(
          'value',
          'Acme',
        ),
      );
      expect(screen.getByText(/Sync saves them to your account\./, { exact: false })).toBeTruthy();
      type('Acme base salary', '155000');
      type('Offer 2 name', 'Globex');
      type('Globex base salary', '160000');

      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      expect(await screen.findByText('Saved 2 offers to your account.')).toBeTruthy();
      expect(features.updateJobOffer).toHaveBeenCalledWith(
        'srv-1',
        expect.objectContaining({ companyName: 'Acme', baseSalary: 155_000, equityTotal: 80_000 }),
      );
      expect(features.createJobOffer).toHaveBeenCalledTimes(1);
      expect(features.createJobOffer).toHaveBeenCalledWith(
        expect.objectContaining({
          companyName: 'Globex',
          roleTitle: 'Globex',
          baseSalary: 160_000,
        }),
      );
      await waitFor(() =>
        expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')[1]).toMatchObject({
          name: 'Globex',
          serverId: 'srv-new',
        }),
      );

      // Re-clicking Sync without edits does not re-submit clean offers; editing only Globex updates only srv-new.
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      expect(await screen.findByText('All saved offers are already up to date.')).toBeTruthy();
      expect(features.updateJobOffer).toHaveBeenCalledTimes(1);

      type('Globex base salary', '165000');
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      await waitFor(() => expect(features.updateJobOffer).toHaveBeenCalledTimes(2));
      expect(features.updateJobOffer).toHaveBeenLastCalledWith(
        'srv-new',
        expect.objectContaining({ baseSalary: 165_000 }),
      );
      expect(features.createJobOffer).toHaveBeenCalledTimes(1);
    });

    it('keeps each offer in its own currency across unrelated edits unless changed explicitly and avoids false cross-currency winners', async () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify([
          { id: 'a', serverId: 'srv-1', currency: 'USD', name: 'Acme', base: '100000' },
          { id: 'b', serverId: 'srv-2', currency: 'EUR', name: 'Globex', base: '135000' },
        ]),
      );
      features.listJobOffers.mockResolvedValue([
        record({
          id: 'srv-1',
          companyName: 'Acme',
          currency: 'USD',
          baseSalary: 100_000,
          annualBonusPct: 0,
          signOnBonus: 0,
          equityTotal: 0,
          annualEquity: 0,
        }),
        record({
          id: 'srv-2',
          companyName: 'Globex',
          currency: 'EUR',
          baseSalary: 135_000,
          annualBonusPct: 0,
          signOnBonus: 0,
          equityTotal: 0,
          annualEquity: 0,
        }),
      ]);
      features.updateJobOffer.mockImplementation(
        async (id: string, body: Record<string, unknown>) => ({
          ok: true,
          data: { offer: record({ id, ...body, annualEquity: 0 }) },
        }),
      );
      features.createJobOffer.mockResolvedValue({
        ok: true,
        data: {
          offer: record({
            id: 'srv-3',
            companyName: 'Initech',
            currency: 'EUR',
            baseSalary: 0,
            annualBonusPct: 0,
            signOnBonus: 0,
            annualEquity: 0,
            equityTotal: 0,
          }),
        },
      });

      render(<OfferComparison currency="EUR" />);
      await waitFor(() => expect(features.listJobOffers).toHaveBeenCalled());
      await screen.findByDisplayValue('Acme');

      // Mixed currencies format each column with its own unit and suppress false cross-currency ranking/Highest badge.
      const annualRow = screen.getByRole('rowheader', { name: /Annualized total/ });
      expect(within(annualRow).getByText(/mixed currencies/i)).toBeTruthy();
      expect(screen.queryByText('Highest')).toBeNull();
      expect(totalCells(/Annualized total/)[0]!.textContent).toContain('$');
      expect(totalCells(/Annualized total/)[1]!.textContent).toContain('€');

      // Editing only Acme's name keeps its USD unit; explicitly changing Globex's currency or editing preserves original USD for Acme.
      type('Offer 1 name', 'Acme Renamed');
      fireEvent.change(screen.getByRole('combobox', { name: 'Globex currency' }), {
        target: { value: 'GBP' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add offer' }));
      type('Offer 3 name', 'Initech');
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));

      expect(await screen.findByText('Saved 3 offers to your account.')).toBeTruthy();
      expect(features.updateJobOffer).toHaveBeenCalledWith(
        'srv-1',
        expect.objectContaining({ companyName: 'Acme Renamed', currency: 'USD' }),
      );
      expect(features.updateJobOffer).toHaveBeenCalledWith(
        'srv-2',
        expect.objectContaining({ currency: 'GBP' }),
      );
      expect(features.createJobOffer).toHaveBeenCalledWith(
        expect.objectContaining({ companyName: 'Initech', currency: 'EUR' }),
      );
    });

    it('refreshes untouched linked drafts from server, skips clean columns on save, and surfaces conflicts on concurrent edits', async () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify([
          { id: 'a', serverId: 'srv-1', currency: 'USD', name: 'Acme', base: '100000' },
          { id: 'b', name: '', base: '' },
        ]),
      );
      features.listJobOffers.mockResolvedValue([
        record({
          id: 'srv-1',
          companyName: 'Acme',
          baseSalary: 180_000,
          annualBonusPct: 0,
          signOnBonus: 0,
          annualEquity: 0,
          equityTotal: 0,
        }),
      ]);
      features.createJobOffer.mockResolvedValue({
        ok: true,
        data: { offer: record({ id: 'srv-2', companyName: 'Globex', baseSalary: 150_000 }) },
      });
      features.updateJobOffer.mockResolvedValue({
        ok: true,
        data: { offer: record({ id: 'srv-1', companyName: 'Acme', baseSalary: 195_000 }) },
      });

      const first = render(<OfferComparison currency="USD" />);
      await waitFor(() =>
        expect(screen.getByRole('textbox', { name: 'Acme base salary' })).toHaveProperty(
          'value',
          '180000',
        ),
      );
      // Saving an unrelated second column must not re-submit srv-1.
      type('Offer 2 name', 'Globex');
      type('Globex base salary', '150000');
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      expect(await screen.findByText('Saved 1 offer to your account.')).toBeTruthy();
      expect(features.updateJobOffer).not.toHaveBeenCalled();
      first.unmount();

      // Simulate user editing Acme locally while server copy changed from 180k to 210k.
      cleanup();
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify([
          {
            id: 'a',
            serverId: 'srv-1',
            currency: 'USD',
            name: 'Acme',
            base: '195000',
            dirty: true,
            serverSnapshot: {
              name: 'Acme',
              base: '180000',
              bonusPct: '',
              equity: '',
              signOn: '',
              benefits: '',
              currency: 'USD',
            },
          },
          { id: 'b', name: '', base: '' },
        ]),
      );
      features.listJobOffers.mockResolvedValue([
        record({
          id: 'srv-1',
          companyName: 'Acme',
          baseSalary: 210_000,
          annualBonusPct: 0,
          signOnBonus: 0,
          annualEquity: 0,
          equityTotal: 0,
        }),
      ]);
      render(<OfferComparison currency="USD" />);
      expect(await screen.findByText(/Acme changed on your account/i)).toBeTruthy();
      expect(screen.getByRole('textbox', { name: 'Acme base salary' })).toHaveProperty(
        'value',
        '195000',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Keep my edits (Acme)' }));
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      await waitFor(() =>
        expect(features.updateJobOffer).toHaveBeenCalledWith(
          'srv-1',
          expect.objectContaining({ baseSalary: 195_000 }),
        ),
      );
    });

    it('re-creates an offer that was deleted from the account elsewhere', async () => {
      features.listJobOffers.mockResolvedValue([record()]);
      features.updateJobOffer.mockResolvedValue({ ok: false, status: 404, error: 'not found' });
      features.createJobOffer.mockResolvedValue({
        ok: true,
        data: { offer: record({ id: 'srv-2' }) },
      });
      render(<OfferComparison currency="USD" />);
      await screen.findByDisplayValue('Acme');
      type('Acme base salary', '155000');
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      expect(await screen.findByText('Saved 1 offer to your account.')).toBeTruthy();
      expect(features.createJobOffer).toHaveBeenCalledTimes(1);
    });

    it('reports offers the server rejects', async () => {
      features.createJobOffer.mockResolvedValue({
        ok: false,
        status: 400,
        error: 'invalid baseSalary',
      });
      render(<OfferComparison currency="USD" />);
      type('Offer 1 name', 'Acme');
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      expect(
        await screen.findByText(
          '1 couldn’t be saved (invalid baseSalary). They’re still on this device.',
        ),
      ).toBeTruthy();
    });

    it('deletes a removed saved offer from the account and restores it on failure', async () => {
      features.listJobOffers.mockResolvedValue([
        record(),
        record({ id: 'srv-2', companyName: 'Globex' }),
        record({ id: 'srv-3', companyName: 'Initech' }),
      ]);
      features.deleteJobOffer.mockResolvedValueOnce({ ok: true, data: { deleted: true } });
      render(<OfferComparison currency="USD" />);
      await screen.findByDisplayValue('Initech');

      fireEvent.click(screen.getByRole('button', { name: 'Remove Initech' }));
      await waitFor(() => expect(features.deleteJobOffer).toHaveBeenCalledWith('srv-3'));
      expect(screen.queryByDisplayValue('Initech')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Add offer' }));
      features.deleteJobOffer.mockResolvedValueOnce({ ok: false, status: 500, error: 'boom' });
      fireEvent.click(screen.getByRole('button', { name: 'Remove Globex' }));
      expect(
        await screen.findByText('Couldn’t remove Globex from your account. Try again.'),
      ).toBeTruthy();
      expect(screen.getByDisplayValue('Globex')).toBeTruthy();
    });

    it('does not bring a removed offer back on the next visit', async () => {
      runtime = createAppRuntime();
      features.listJobOffers.mockResolvedValueOnce([
        record(),
        record({ id: 'srv-2', companyName: 'Globex' }),
      ]);
      features.deleteJobOffer.mockResolvedValueOnce({ ok: true, data: { deleted: true } });
      const first = render(<OfferComparison currency="USD" />);
      await screen.findByDisplayValue('Globex');
      fireEvent.click(screen.getByRole('button', { name: 'Remove Globex' }));
      await waitFor(() => expect(screen.queryByDisplayValue('Globex')).toBeNull());
      first.unmount();
      await new Promise((resolve) => setTimeout(resolve, 5));

      features.listJobOffers.mockResolvedValueOnce([record()]);
      render(<OfferComparison currency="USD" />);
      await waitFor(() => expect(features.listJobOffers).toHaveBeenCalledTimes(2));
      expect(screen.queryByDisplayValue('Globex')).toBeNull();
    });

    it('clears saved offers from the account once confirmed, and keeps one it could not delete', async () => {
      features.listJobOffers.mockResolvedValue([
        record(),
        record({ id: 'srv-2', companyName: 'Globex' }),
      ]);
      render(<OfferComparison currency="USD" />);
      await screen.findByDisplayValue('Globex');

      requestConfirm.mockResolvedValueOnce(false);
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      await waitFor(() => expect(requestConfirm).toHaveBeenCalledTimes(1));
      expect(features.deleteJobOffer).not.toHaveBeenCalled();
      expect(screen.getByDisplayValue('Globex')).toBeTruthy();

      features.deleteJobOffer.mockImplementation(async (id: string) =>
        id === 'srv-2'
          ? { ok: false, status: 500, error: 'boom' }
          : { ok: true, data: { deleted: true } },
      );
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(
        await screen.findByText('Couldn’t delete Globex from your account. Try again.'),
      ).toBeTruthy();
      expect(features.deleteJobOffer.mock.calls.map(([id]) => id)).toEqual(['srv-1', 'srv-2']);
      expect(screen.getByDisplayValue('Globex')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Undo clear' })).toBeNull();
    });

    it('keeps guests on the device: no account calls, truthful caption', async () => {
      auth.signedIn = false;
      render(<OfferComparison currency="USD" />);
      expect(screen.getByText(/Saved on this device only\./)).toBeTruthy();
      type('Offer 1 name', 'Acme');
      fireEvent.click(screen.getByRole('button', { name: 'Sync & benchmark' }));
      expect(
        await screen.findByText(
          'Sign in to save offers to your account. They stay on this device for now.',
        ),
      ).toBeTruthy();
      expect(features.listJobOffers).not.toHaveBeenCalled();
      expect(features.createJobOffer).not.toHaveBeenCalled();
    });
  });
});
