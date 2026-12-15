/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActiveFilterChips } from './ActiveFilterChips';
import { EMPTY_JOBS_FILTER } from './jobsFilterConstants';

afterEach(() => {
  cleanup();
});

describe('ActiveFilterChips nearby chip', () => {
  // `isNearMeActive` also matches on plain text, so the chip must not promise a
  // radius search when no origin is being sent with the request.
  it('claims a radius only while a nearby origin is set', () => {
    const withOrigin = {
      ...EMPTY_JOBS_FILTER,
      location: 'Chicago, IL',
      nearLat: 41.88,
      nearLng: -87.63,
      radiusMi: 50 as const,
    };
    const { rerender } = render(
      <ActiveFilterChips
        filter={withOrigin}
        onFilter={vi.fn()}
        onClearAll={vi.fn()}
        nearMeActive
        nearMeLabel="Chicago, IL"
      />,
    );

    expect(screen.getByLabelText('Remove filter Near Chicago, IL · 50 mi')).toBeTruthy();

    rerender(
      <ActiveFilterChips
        filter={{ ...withOrigin, nearLat: null, nearLng: null }}
        onFilter={vi.fn()}
        onClearAll={vi.fn()}
        nearMeActive
        nearMeLabel="Chicago, IL"
      />,
    );

    expect(screen.getByLabelText('Remove filter Near Chicago, IL')).toBeTruthy();
    expect(screen.queryByText(/50 mi/)).toBeNull();
  });
});

describe('ActiveFilterChips labels', () => {
  it('formats salary bounds as money and humanizes seniority slugs', () => {
    render(
      <ActiveFilterChips
        filter={{
          ...EMPTY_JOBS_FILTER,
          salaryMin: 120_000,
          salaryMax: null,
          salaryCurrency: 'USD',
          seniority: 'staff_plus',
        }}
        onFilter={vi.fn()}
        onClearAll={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Remove filter Salary from $120K')).toBeTruthy();
    expect(screen.getByLabelText('Remove filter Staff plus')).toBeTruthy();
  });
});

describe('ActiveFilterChips formatting', () => {
  it('moves focus to a neighboring removal control and returns from the last filter', () => {
    const onReturnFocus = vi.fn();
    const onFilter = vi.fn();
    const filter = { ...EMPTY_JOBS_FILTER, query: 'Go', country: 'Germany' };
    const { rerender } = render(
      <ActiveFilterChips
        filter={filter}
        onFilter={onFilter}
        onClearAll={vi.fn()}
        onReturnFocus={onReturnFocus}
      />,
    );
    fireEvent.click(screen.getByLabelText('Remove filter “Go”'));
    const country = screen.getByLabelText('Remove filter Germany');
    expect(document.activeElement).toBe(country);
    expect(onFilter).toHaveBeenCalledWith({ ...filter, query: '' });
    rerender(
      <ActiveFilterChips
        filter={{ ...filter, query: '' }}
        onFilter={onFilter}
        onClearAll={vi.fn()}
        onReturnFocus={onReturnFocus}
      />,
    );
    fireEvent.click(country);
    expect(onReturnFocus).toHaveBeenCalledTimes(1);
  });

  it('reads a pay floor without a currency in dollars, like the Pay pill', () => {
    render(
      <ActiveFilterChips
        filter={{ ...EMPTY_JOBS_FILTER, salaryMin: 150_000 }}
        onFilter={vi.fn()}
        onClearAll={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Remove filter Salary from $150K')).toBeTruthy();
  });

  it('names a company size range in employees', () => {
    render(
      <ActiveFilterChips
        filter={{ ...EMPTY_JOBS_FILTER, companySize: '51-200' }}
        onFilter={vi.fn()}
        onClearAll={vi.fn()}
      />,
    );
    expect(screen.getByText('Company size · 51–200 employees')).toBeTruthy();
  });
});
