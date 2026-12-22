/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { MarketHubPage } from './MarketHubPage';

function renderLab(entry = '/jobs/market') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/jobs/market/*" element={<MarketHubPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe('MarketHubPage (Zero-Crawl Offer & Comp Lab)', () => {
  it('computes Year-1 and recurring total comp client-side and switches to Reference Bands', () => {
    renderLab('/jobs/market');
    expect(screen.getByRole('link', { name: 'Tracked offers' }).getAttribute('href')).toBe(
      '/jobs/pipeline?stage=offer',
    );
    expect(screen.getByText('$291,000')).toBeTruthy();
    expect(screen.getByText('$266,000')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Base salary/i), { target: { value: '220000' } });
    expect(screen.getByText('$313,000')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Reference Bands' }));
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getAllByText('Backend Engineer').length).toBeGreaterThan(0);
  });
});
