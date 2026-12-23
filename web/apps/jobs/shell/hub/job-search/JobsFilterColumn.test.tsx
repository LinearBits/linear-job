/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';

const { listCountryFacetsMock } = vi.hoisted(() => ({
  listCountryFacetsMock: vi.fn(),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => ({
  listCountryFacets: listCountryFacetsMock,
}));

import { FilterColumn } from './JobsFilterColumn';
import { EMPTY_JOBS_FILTER, type JobsFilterState } from './jobsFilterConstants';

let runtime = createTestRuntime();

beforeEach(() => {
  runtime = createTestRuntime();
});

afterEach(cleanup);

const FACETS: NonNullable<JobsPage['facets']> = {
  sources: [],
  departments: [],
  workModes: [],
  employmentTypes: [],
  seniorities: [],
  salaryCurrencies: ['USD'],
  benefits: [],
  industries: [],
  companySizes: [],
  applicationChannels: [],
};

function sheet(filter: JobsFilterState = EMPTY_JOBS_FILTER) {
  const onFilter = vi.fn<(next: JobsFilterState) => void>();
  const view = render(
    <RuntimeProvider runtime={runtime}>
      <FilterColumn
        filter={filter}
        sources={[]}
        departments={[]}
        departmentCounts={{}}
        facets={FACETS}
        showMatchFloor={false}
        activeCount={0}
        total={12}
        filtered={false}
        guestSave={false}
        onClose={vi.fn()}
        onClear={vi.fn()}
        onFilter={onFilter}
      />
    </RuntimeProvider>,
  );
  return { ...view, onFilter };
}

describe('FilterColumn', () => {
  it('loads the country list once, not on every open of the sheet', async () => {
    listCountryFacetsMock.mockResolvedValue([{ country: 'Canada', count: 40 }]);
    const first = sheet();
    expect(await screen.findByRole('option', { name: 'Canada (40)' })).toBeTruthy();
    first.unmount();

    sheet();
    expect(await screen.findByRole('option', { name: 'Canada (40)' })).toBeTruthy();
    await waitFor(() => expect(listCountryFacetsMock).toHaveBeenCalledTimes(1));
  });

  it('ignores a negative salary bound and clears on blank', () => {
    listCountryFacetsMock.mockResolvedValue([]);
    const { onFilter } = sheet({ ...EMPTY_JOBS_FILTER, salaryMin: 90_000 });
    const min = screen.getByLabelText('Minimum salary');

    fireEvent.change(min, { target: { value: '-5' } });
    expect(onFilter).toHaveBeenLastCalledWith(expect.objectContaining({ salaryMin: 90_000 }));
    fireEvent.change(min, { target: { value: '' } });
    expect(onFilter).toHaveBeenLastCalledWith(expect.objectContaining({ salaryMin: null }));
  });
});
