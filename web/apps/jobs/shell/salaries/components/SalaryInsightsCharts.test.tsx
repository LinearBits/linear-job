/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { SalaryComparisonRow, SalaryInsightsResponse } from '../salaryInsightsApi';
import {
  ComparisonRows,
  DistributionChart,
  TitleExplorer,
  formatChange,
  formatRange,
} from './SalaryInsightsCharts';

const row = (overrides: Partial<SalaryComparisonRow>): SalaryComparisonRow => ({
  key: 'k',
  label: 'Title',
  sampleSize: 40,
  companyCount: 12,
  p25: 120_000,
  median: 150_000,
  p75: 180_000,
  confidence: 'high',
  ...overrides,
});

const data = (titles: SalaryComparisonRow[]): SalaryInsightsResponse => ({
  generatedAt: '2026-11-18T00:00:00Z',
  country: '',
  currency: 'USD',
  windowDays: 180,
  total: 100,
  disclosed: 60,
  coverage: 60,
  p10: 90_000,
  p25: 120_000,
  median: 150_000,
  p75: 180_000,
  p90: 220_000,
  titles,
  distribution: [],
  history: [],
  workModes: [],
  seniority: [],
});

describe('salary chart formatting', () => {
  it('never lets a one-sided band read like a point value', () => {
    expect(formatRange(120_000, 150_000, 'USD')).toBe('$120K – $150K');
    expect(formatRange(120_000, null, 'USD')).toBe('$120K+');
    expect(formatRange(null, 150_000, 'USD')).toBe('up to $150K');
    expect(formatRange(null, undefined, 'USD')).toBe('—');
  });

  it('prints a flat change as 0.0%, never -0.0%', () => {
    expect(formatChange(2.44)).toBe('+2.4%');
    expect(formatChange(-1.06)).toBe('-1.1%');
    expect(formatChange(-0.04)).toBe('0.0%');
    expect(formatChange(Number.NaN)).toBe('0.0%');
  });

  it('gives each distribution bar a text alternative, in the singular when it is one', () => {
    render(
      <DistributionChart
        currency="USD"
        bins={[
          { lower: 0, upper: 100_000, count: 1 },
          { lower: 100_000, upper: 200_000, count: 3 },
        ]}
      />,
    );
    expect(screen.getByText('<$100K: 1 posting, 25%')).toBeTruthy();
    expect(screen.getByText('$100K–$200K: 3 postings, 75%')).toBeTruthy();
  });

  it('labels distribution bars with bounds that fit, open-ended at both tails', () => {
    render(
      <DistributionChart
        currency="USD"
        bins={[
          { lower: 10_000, upper: 119_000, count: 2 },
          { lower: 119_000, upper: 143_000, count: 3 },
          { lower: 143_000, upper: 400_000, count: 5 },
        ]}
      />,
    );
    expect(screen.getByText('<$119K')).toBeTruthy();
    expect(screen.getByText('$119K')).toBeTruthy();
    expect(screen.getByText('$143K+')).toBeTruthy();
    expect(screen.getByText(/Yearly pay/)).toBeTruthy();
  });

  it('puts better-supported titles first and drops an all-empty 90-day column', () => {
    render(
      <MemoryRouter>
        <TitleExplorer
          data={data([])}
          titles={[
            row({
              key: 'a',
              label: 'Five-range title',
              sampleSize: 5,
              confidence: 'low',
              median: 300_000,
            }),
            row({ key: 'b', label: 'Well-supported title', confidence: 'high', median: 160_000 }),
          ]}
          search=""
          role={null}
          onClear={() => {}}
          onClearSearch={() => {}}
        />
      </MemoryRouter>,
    );
    const table = screen.getByRole('table');
    const titles = within(table)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent);
    expect(titles).toEqual(['Well-supported title', 'Five-range title']);
    expect(within(table).queryByRole('columnheader', { name: '90 days' })).toBeNull();
  });

  it('says how many titles a search matched and how many it shows', () => {
    const titles = [row({ key: 'rust engineer', label: 'Rust Engineer', confidence: 'high' })];
    render(
      <MemoryRouter>
        <TitleExplorer
          data={{ ...data(titles), titleQuery: 'rust', titleMatches: 73 }}
          titles={titles}
          search="rust"
          role={null}
          onClear={() => {}}
          onClearSearch={() => {}}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole('status').textContent).toBe(
      '73 titles match; showing the 1 with the most ranges. Add a word to narrow it.',
    );
  });

  it('says it is still searching instead of reporting no match', () => {
    render(
      <MemoryRouter>
        <TitleExplorer
          data={data([])}
          titles={[]}
          search="kotlin"
          searching
          role={null}
          onClear={() => {}}
          onClearSearch={() => {}}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole('status').textContent).toBe('Searching every title in this market…');
    expect(screen.queryByText(/No titles match/)).toBeNull();
  });

  it('names a search with no match and clears only the search', () => {
    const onClear = vi.fn();
    const onClearSearch = vi.fn();
    render(
      <MemoryRouter>
        <TitleExplorer
          data={{ ...data([]), titleQuery: 'cobol', titleMatches: 0 }}
          titles={[]}
          search="cobol"
          role="backend"
          onClear={onClear}
          onClearSearch={onClearSearch}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText('No titles match “cobol”')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onClearSearch).toHaveBeenCalledTimes(1);
    expect(onClear).not.toHaveBeenCalled();
  });

  it('reads comparison evidence in words and badges only weaker groups', () => {
    render(
      <ComparisonRows
        data={data([])}
        rows={[
          row({ key: 'remote', label: 'Remote', sampleSize: 1_418, confidence: 'high' }),
          row({ key: 'hybrid', label: 'Hybrid', sampleSize: 12, confidence: 'medium' }),
        ]}
      />,
    );
    expect(screen.getByText('1,418 ranges')).toBeTruthy();
    expect(screen.queryByText(/n=/)).toBeNull();
    expect(screen.queryByText('High confidence')).toBeNull();
    expect(screen.getByText('Medium confidence')).toBeTruthy();
  });
});
