/**
 * @vitest-environment happy-dom
 */
import { render as rtlRender, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import type { CompanyProfile } from '@jobs/lib/types/jobTypes';

const getCompanyProfile = vi.hoisted(() => vi.fn());

vi.mock('./companyProfileApi', () => ({
  getCompanyProfile: (...args: unknown[]) => getCompanyProfile(...args),
}));

import { CompanyPopoverBody, employeeLabel } from './CompanyPopover';

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>
    <MemoryRouter>{children}</MemoryRouter>
  </RuntimeProvider>
);
const render = (ui: ReactElement) => rtlRender(ui, { wrapper });
import {
  clearCompanyProfileCache,
  loadCompanyProfile,
  MAX_COMPANY_PROFILE_CACHE_ENTRIES,
  peekCompanyProfile,
} from './companyProfileCache';

const partial: CompanyProfile = {
  id: 'canon-1',
  boardId: 'board-1',
  slug: 'acme',
  name: 'Acme',
  logoUrl: '',
  websiteUrl: '',
  careersUrl: '',
  linkedinUrl: '',
  shortDescription: '',
  industry: '',
  employeeRange: '',
  hqCity: '',
  hqRegion: '',
  hqCountry: '',
  domain: '',
  enrichmentStatus: 'pending',
  activeJobCount: 3,
  resolved: false,
};

const enriched: CompanyProfile = {
  ...partial,
  shortDescription: 'Builds widgets for engineers.',
  industry: 'Software',
  employeeRange: '51-200',
  hqCity: 'Austin',
  hqCountry: 'United States',
  websiteUrl: 'https://acme.example',
  linkedinUrl: 'https://www.linkedin.com/company/acme',
  enrichmentStatus: 'enriched',
  activeJobCount: 7,
  resolved: true,
};

describe('employeeLabel', () => {
  it('names a bare head-count range as employees', () => {
    expect(employeeLabel('51-200')).toBe('51–200 employees');
    expect(employeeLabel('10000+')).toBe('10,000+ employees');
    expect(employeeLabel('Self-employed')).toBe('Self-employed');
    expect(employeeLabel('')).toBe('');
  });
});

describe('CompanyPopoverBody', () => {
  beforeEach(() => {
    runtime = createTestRuntime();
    clearCompanyProfileCache(runtime);
    getCompanyProfile.mockReset();
  });

  it('shows fallback name and loading while the profile fetches', async () => {
    let resolve!: (v: { ok: true; data: CompanyProfile }) => void;
    getCompanyProfile.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );

    render(<CompanyPopoverBody boardId="board-1" fallbackName="Acme Inc" fallbackSlug="acme" />);

    expect(screen.getByText('Acme Inc')).toBeTruthy();
    expect(screen.getByText(/Loading company info/i)).toBeTruthy();
    // A pending fetch must not claim the company has no openings.
    expect(screen.queryByText(/open roles?/i)).toBeNull();

    resolve({ ok: true, data: partial });
    await waitFor(() => {
      expect(screen.getByText(/3 open roles/i)).toBeTruthy();
    });
  });

  it('renders enriched fields and links', async () => {
    getCompanyProfile.mockResolvedValue({ ok: true, data: enriched });

    render(
      <CompanyPopoverBody boardId="board-1" fallbackName="Acme" onFilterByCompany={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByText('Builds widgets for engineers.')).toBeTruthy();
    });
    expect(screen.getByText(/Software · 51–200 employees · Austin, United States/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Website/i }).getAttribute('href')).toBe(
      'https://acme.example',
    );
    expect(screen.getByRole('link', { name: /LinkedIn/i })).toBeTruthy();
    expect(screen.getByText(/7 open roles/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /View roles/i })).toBeTruthy();
  });

  it('says the profile failed instead of inventing a zero count', async () => {
    getCompanyProfile.mockResolvedValue({ ok: false, error: 'network' });

    render(<CompanyPopoverBody boardId="board-1" fallbackName="Acme Inc" fallbackSlug="acme" />);

    await waitFor(() => {
      expect(screen.getByText(/Couldn’t load company info/i)).toBeTruthy();
    });
    expect(screen.queryByText(/0 open roles/i)).toBeNull();
    expect(screen.queryByText(/Loading company info/i)).toBeNull();
  });

  it('settles a rejected profile request as an error, not an endless load', async () => {
    getCompanyProfile.mockRejectedValue(new Error('offline'));

    render(<CompanyPopoverBody boardId="board-1" fallbackName="Acme Inc" fallbackSlug="acme" />);

    await waitFor(() => {
      expect(screen.getByText(/Couldn’t load company info/i)).toBeTruthy();
    });
    expect(screen.queryByText(/Loading company info/i)).toBeNull();
  });

  it('only links enrichment URLs that are plain web addresses', async () => {
    getCompanyProfile.mockResolvedValue({
      ok: true,
      data: { ...enriched, linkedinUrl: 'javascript:alert(1)', careersUrl: 'ftp://acme' },
    });

    render(<CompanyPopoverBody boardId="board-1" fallbackName="Acme" />);

    const website = await screen.findByRole('link', { name: /Website/ });
    expect(website.textContent).toContain('opens in a new tab');
    expect(screen.queryByRole('link', { name: /LinkedIn/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Careers/ })).toBeNull();
  });

  it('loadCompanyProfile fetches once per board id while warm', async () => {
    getCompanyProfile.mockResolvedValue({ ok: true, data: enriched });
    await Promise.all([
      loadCompanyProfile(runtime, 'board-1'),
      loadCompanyProfile(runtime, 'board-1'),
    ]);
    expect(getCompanyProfile).toHaveBeenCalledTimes(1);
    await loadCompanyProfile(runtime, 'board-1');
    expect(getCompanyProfile).toHaveBeenCalledTimes(1);
  });

  it('keeps the profile on screen while a still-enriching one refreshes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getCompanyProfile.mockResolvedValueOnce({
      ok: true,
      data: { ...enriched, enrichmentStatus: 'pending' },
    });
    render(<CompanyPopoverBody boardId="board-1" fallbackName="Acme" />);
    expect(await screen.findByText('Builds widgets for engineers.')).toBeTruthy();

    getCompanyProfile.mockReturnValue(new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(13_000);
    expect(getCompanyProfile).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Builds widgets for engineers.')).toBeTruthy();
    expect(screen.queryByText('Loading company info…')).toBeNull();
    vi.useRealTimers();
  });

  it('keeps the last profile when a refresh fails', async () => {
    vi.useFakeTimers();
    getCompanyProfile.mockResolvedValueOnce({ ok: true, data: partial });
    await loadCompanyProfile(runtime, 'board-1');
    await vi.advanceTimersByTimeAsync(13_000);
    getCompanyProfile.mockRejectedValueOnce(new Error('offline'));
    expect(await loadCompanyProfile(runtime, 'board-1')).toEqual(partial);
    vi.useRealTimers();
  });

  it('refetches unresolved profiles after the pending TTL', async () => {
    vi.useFakeTimers();
    getCompanyProfile.mockResolvedValue({ ok: true, data: partial });
    await loadCompanyProfile(runtime, 'board-1');
    expect(getCompanyProfile).toHaveBeenCalledTimes(1);

    getCompanyProfile.mockResolvedValue({ ok: true, data: enriched });
    await loadCompanyProfile(runtime, 'board-1');
    expect(getCompanyProfile).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(13_000);
    await loadCompanyProfile(runtime, 'board-1');
    expect(getCompanyProfile).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('bounds companyProfileCache to 200 entries with LRU eviction (F070)', async () => {
    getCompanyProfile.mockImplementation(async (id: string) => ({
      ok: true,
      data: { ...enriched, id, name: `Co ${id}` },
    }));
    for (let i = 0; i < MAX_COMPANY_PROFILE_CACHE_ENTRIES; i++) {
      await loadCompanyProfile(runtime, `b-${i}`);
    }
    // Touch b-0 so b-1 becomes the least recently used entry.
    expect(peekCompanyProfile(runtime, 'b-0')?.status).toBe('ready');

    await loadCompanyProfile(runtime, 'b-overflow');
    expect(peekCompanyProfile(runtime, 'b-0')?.status).toBe('ready');
    expect(peekCompanyProfile(runtime, 'b-1')).toBeUndefined();
    expect(peekCompanyProfile(runtime, 'b-overflow')?.status).toBe('ready');
  });

  it('pauses 4s enrichment polling while hidden and stops after 15 attempts (F070)', async () => {
    vi.useFakeTimers();
    const origVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    let vis: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => vis,
    });
    try {
      getCompanyProfile.mockResolvedValue({ ok: true, data: partial });
      const { unmount } = render(<CompanyPopoverBody boardId="board-poll" fallbackName="Acme" />);
      await vi.advanceTimersByTimeAsync(0);
      expect(getCompanyProfile).toHaveBeenCalledTimes(1);

      // Hide tab: no polls fire even across 30s.
      vis = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(getCompanyProfile).toHaveBeenCalledTimes(1);

      // Show tab: polls resume but stop after 15 attempts (60s -> no more calls past 120s).
      vis = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(70_000);
      const callsAtCap = getCompanyProfile.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(getCompanyProfile.mock.calls.length).toBe(callsAtCap);
      unmount();
    } finally {
      if (origVisibility) Object.defineProperty(document, 'visibilityState', origVisibility);
      else delete (document as unknown as Record<string, unknown>).visibilityState;
      vi.useRealTimers();
    }
  });
});
