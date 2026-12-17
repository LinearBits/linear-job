/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CompaniesPage } from './CompaniesPage';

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
});

describe('CompaniesPage (Zero-Crawl Company Radar)', () => {
  it('loads all 2,325 employers client-side, filters live, and pins to the local watchlist', async () => {
    renderRadar();
    expect(await screen.findByText(/2,325 tech employers/i)).toBeTruthy();

    const search = screen.getByRole('searchbox', { name: /Search companies/i });
    fireEvent.change(search, { target: { value: 'Anthropic' } });
    expect(await screen.findByRole('heading', { name: 'Anthropic' })).toBeTruthy();

    const boardLink = screen.getByRole('link', { name: /Open live board/i });
    expect(boardLink.getAttribute('href')).toBe('https://job-boards.greenhouse.io/anthropic');

    fireEvent.click(screen.getByRole('button', { name: 'Pin Anthropic to watchlist' }));
    expect(screen.getByRole('button', { name: /My Watchlist \(1\/30\)/ })).toBeTruthy();

    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /My Watchlist \(1\/30\)/ }));
    expect(screen.getByRole('heading', { name: 'Anthropic' })).toBeTruthy();
    expect(screen.getByText(/Showing 1 of 1 employers/)).toBeTruthy();
  });
});
