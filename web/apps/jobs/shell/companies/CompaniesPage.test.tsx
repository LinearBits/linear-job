/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CompaniesPage } from './CompaniesPage';

import { setJobsAccountScope, resetJobsAccountScopeForTests } from '@jobs/store/jobsAccountScope';
import { readWatchlist, toggleWatchlist } from '@jobs/store/radarWatchlist';

function renderRadar() {
  return render(
    <MemoryRouter>
      <CompaniesPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  resetJobsAccountScopeForTests();
});

describe('CompaniesPage (Zero-Crawl Company Radar)', () => {
  it('hides a member’s private pins in support sessions and disables edits', async () => {
    const auth = {
      configured: true,
      loading: false,
      isAnonymous: false,
      userId: 'member',
      impersonating: false,
    };
    setJobsAccountScope(auth);
    toggleWatchlist([], 'anthropic');
    setJobsAccountScope({ ...auth, impersonating: true });
    renderRadar();
    const [pin] = await screen.findAllByRole('button', { name: /^Pin .* to watchlist/ });
    expect((pin as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: /My Watchlist \(0\/30\)/ })).toBeTruthy();
    expect(readWatchlist()).toEqual(['anthropic']);
  });

  it('opens a filtered watchlist from Home and can recover from an empty filter', async () => {
    toggleWatchlist([], 'anthropic');
    render(
      <MemoryRouter initialEntries={['/jobs/companies?watchlist=1&q=unmatched']}>
        <CompaniesPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('No companies match this filter.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(await screen.findByRole('heading', { name: 'Anthropic' })).toBeTruthy();
    expect(screen.getByText(/Showing 1 of 1 employer/)).toBeTruthy();
  });

  it('isolates watchlists on shared browsers', () => {
    const identify = (userId: string) =>
      setJobsAccountScope({
        configured: true,
        loading: false,
        isAnonymous: false,
        impersonating: false,
        userId,
      });
    toggleWatchlist([], 'guest');
    identify('one');
    expect(readWatchlist()).toEqual([]);
    toggleWatchlist([], 'anthropic');
    identify('two');
    expect(readWatchlist()).toEqual([]);
    identify('one');
    expect(readWatchlist()).toEqual(['anthropic']);
    resetJobsAccountScopeForTests();
    expect(readWatchlist()).toEqual(['guest']);
  });

  it('combines hiring platforms and clears the active filters', async () => {
    renderRadar();
    const pick = (...names: RegExp[]) => {
      fireEvent.click(screen.getByRole('button', { name: /^Platform/ }));
      for (const name of names) fireEvent.click(screen.getByRole('checkbox', { name }));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    };
    await screen.findByRole('button', { name: 'Platform' });
    pick(/oracle/i);
    expect(await screen.findByText(/Showing 12 of 12 employers/)).toBeTruthy();
    pick(/greenhouse/i);
    expect(screen.queryByText(/of 12 employers/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('button', { name: 'Platform' })).toBeTruthy();
  });

  it('loads all 2,325 employers client-side, filters live, and pins to the local watchlist', async () => {
    renderRadar();
    expect(await screen.findByText(/2,325 tech employers/i)).toBeTruthy();

    const search = screen.getByRole('searchbox', { name: /Search companies/i });
    fireEvent.change(search, { target: { value: 'Anthropic' } });
    expect(await screen.findByRole('heading', { name: 'Anthropic' })).toBeTruthy();

    const boardLink = screen.getByRole('link', { name: /Open jobs/i });
    expect(boardLink.getAttribute('href')).toBe('https://job-boards.greenhouse.io/anthropic');

    fireEvent.click(screen.getByRole('button', { name: 'Pin Anthropic to watchlist' }));
    expect(screen.getByRole('button', { name: /My Watchlist \(1\/30\)/ })).toBeTruthy();

    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /My Watchlist \(1\/30\)/ }));
    expect(screen.getByRole('heading', { name: 'Anthropic' })).toBeTruthy();
    expect(screen.getByText(/Showing 1 of 1 employer/)).toBeTruthy();
  });

  it('preserves every character typed rapidly into the search input', async () => {
    renderRadar();
    const search = (await screen.findByRole('searchbox', {
      name: /Search companies/i,
    })) as HTMLInputElement;
    for (const prefix of ['S', 'St', 'Str', 'Stri', 'Strip', 'Stripe']) {
      fireEvent.change(search, { target: { value: prefix } });
    }
    expect(search.value).toBe('Stripe');
    expect(await screen.findByRole('heading', { name: 'Stripe' })).toBeTruthy();
  });
});
