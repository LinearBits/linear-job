/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomeDiscover } from './HomeDiscover';
import type { HomeDiscoverData } from './useHomeDiscover';

const company = { n: 'Acme & Co', s: 'acme', p: 'greenhouse', t: 'acme' };
function draw(changes: Partial<HomeDiscoverData> = {}) {
  const data: HomeDiscoverData = {
    total: 1,
    featured: [company],
    watching: [],
    companies: [company],
    error: '',
    retry: vi.fn(),
    ...changes,
  };
  render(
    <MemoryRouter>
      <HomeDiscover data={data} />
    </MemoryRouter>,
  );
  return data;
}
afterEach(cleanup);
describe('Home companies', () => {
  it('links straight to an employer and prefills the display name on capture', () => {
    draw({ watching: [company] });
    const board = screen.getByRole('link', { name: 'Open Acme & Co careers page' });
    expect(board.getAttribute('href')).toBe('https://job-boards.greenhouse.io/acme');
    expect(board.getAttribute('rel')).toContain('noopener');
    expect(
      screen.getByRole('link', { name: 'Save a role at Acme & Co' }).getAttribute('href'),
    ).toBe('/jobs/search?company=acme&add=1');
    expect(screen.getByRole('link', { name: 'Acme & Co' }).getAttribute('href')).toBe(
      '/jobs/search?company=acme',
    );
    expect(screen.getByLabelText('Pinned')).toBeTruthy();
    expect(screen.queryByText(/open roles/i)).toBeNull();
  });
  it('keeps capture available without inventing a careers URL', () => {
    draw({ featured: [{ ...company, t: '' }] });
    expect(screen.queryByRole('link', { name: /careers page/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Save a role at Acme & Co' })).toBeTruthy();
  });
  it('leaves a directory link when every suggestion is hidden', () => {
    draw({ featured: [] });
    expect(screen.getByRole('link', { name: 'Browse the directory' }).getAttribute('href')).toBe(
      '/jobs/search',
    );
  });
  it('provides a working retry when the directory fails', () => {
    const data = draw({ error: 'Directory unavailable' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(data.retry).toHaveBeenCalledOnce();
  });
  it('announces loading until the directory resolves', () => {
    draw({ total: undefined });
    expect(screen.getByRole('list', { name: 'Loading companies' }).getAttribute('aria-busy')).toBe(
      'true',
    );
  });
});
