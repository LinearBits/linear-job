/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import { JobsFilterBar, type JobsFilterBarProps } from './JobsFilterBar';
import { EMPTY_JOBS_FILTER, type JobsFilterState } from './jobsFilterConstants';

const FACETS: NonNullable<JobsPage['facets']> = {
  sources: [],
  departments: [],
  workModes: ['remote', 'hybrid'],
  employmentTypes: ['full_time', 'contract'],
  seniorities: ['senior', 'junior'],
  salaryCurrencies: ['USD'],
  benefits: [],
  industries: [],
  companySizes: [],
  applicationChannels: [],
  counts: { workModes: { remote: 40, hybrid: 3 }, seniorities: { senior: 12, junior: 4 } },
};

function bar(props: Partial<JobsFilterBarProps> = {}) {
  const onFilter = vi.fn<(next: JobsFilterState) => void>();
  render(
    <JobsFilterBar
      filter={EMPTY_JOBS_FILTER}
      facets={FACETS}
      roleCounts={{ backend: 12, ai: 3 }}
      boardTotal={15}
      total={15}
      loading={false}
      showMatchFloor={false}
      hasActiveResume={false}
      activeCount={0}
      density="grid"
      splitPreview={false}
      onFilter={onFilter}
      onClearAll={vi.fn()}
      onOpenAllFilters={vi.fn()}
      onDensity={vi.fn()}
      onToggleSplitPreview={vi.fn()}
      {...props}
    />,
  );
  return { onFilter };
}

afterEach(cleanup);

describe('JobsFilterBar', () => {
  it('filters for posted hourly rates when applying the hourly preset', async () => {
    const { onFilter } = bar();
    fireEvent.click(screen.getByRole('button', { name: 'Quick searches' }));
    fireEvent.click(screen.getByRole('button', { name: /^Hourly contracts/ }));
    await waitFor(() =>
      expect(onFilter).toHaveBeenCalledWith(
        expect.objectContaining({
          employmentTypes: ['contract', 'temporary'],
          payUnit: 'hour',
          payPeriod: 'hour',
        }),
      ),
    );
  });

  it('applies a quick search without losing the current query', async () => {
    const { onFilter } = bar({ filter: { ...EMPTY_JOBS_FILTER, query: 'Rust' } });
    const trigger = screen.getByRole('button', { name: 'Quick searches' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: /^Remote full-time/ }));
    await waitFor(() =>
      expect(onFilter).toHaveBeenCalledWith(
        expect.objectContaining({ query: 'Rust', workMode: 'remote', employmentType: 'full_time' }),
      ),
    );
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows a set filter as its value on the pill, with a clear button', () => {
    const { onFilter } = bar({
      filter: { ...EMPTY_JOBS_FILTER, workMode: 'hybrid', postedWithinDays: '3' },
      activeCount: 2,
    });

    expect(screen.getByRole('button', { name: 'Work mode: Hybrid' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Posted: 3 days' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear work mode filter' }));
    expect(onFilter).toHaveBeenCalledWith(
      expect.objectContaining({ workMode: '', remoteOnly: false, postedWithinDays: '3' }),
    );
  });

  it('folds the old Remote toggle into Work mode and closes after a pick', () => {
    const { onFilter } = bar({ filter: { ...EMPTY_JOBS_FILTER, remoteOnly: true } });

    fireEvent.click(screen.getByRole('button', { name: 'Work mode: Remote' }));
    const modes = screen.getByRole('group', { name: 'Filter by work mode' });
    expect(
      within(modes)
        .getByRole('button', { name: /^Remote/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(within(modes).getByRole('button', { name: /^Hybrid/ }));
    expect(onFilter).toHaveBeenCalledWith(
      expect.objectContaining({ workMode: 'hybrid', remoteOnly: false }),
    );
    expect(screen.queryByRole('group', { name: 'Filter by work mode' })).toBeNull();
  });

  it('sets a pay floor and a custom range from the Pay dropdown', () => {
    const { onFilter } = bar();

    fireEvent.click(screen.getByRole('button', { name: 'Pay' }));
    fireEvent.click(screen.getByRole('button', { name: '$150K+' }));
    expect(onFilter).toHaveBeenLastCalledWith(
      expect.objectContaining({ salaryMin: 150_000, salaryMax: null }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pay' }));
    const max = screen.getByLabelText('Pay up to');
    fireEvent.change(max, { target: { value: '220000' } });
    fireEvent.keyDown(max, { key: 'Enter' });
    expect(onFilter).toHaveBeenLastCalledWith(expect.objectContaining({ salaryMax: 220_000 }));
  });

  it('keeps a typed pay range low-to-high when the max is below the min', () => {
    const { onFilter } = bar({
      filter: { ...EMPTY_JOBS_FILTER, salaryMin: 200_000 },
      activeCount: 1,
    });

    fireEvent.click(screen.getByRole('button', { name: /^Pay/ }));
    const max = screen.getByLabelText('Pay up to');
    fireEvent.change(max, { target: { value: '120000' } });
    fireEvent.keyDown(max, { key: 'Enter' });
    expect(onFilter).toHaveBeenLastCalledWith(
      expect.objectContaining({ salaryMin: 120_000, salaryMax: 200_000 }),
    );
  });

  it('keeps distance and match sorts unavailable until they can work', () => {
    const { onFilter } = bar();

    fireEvent.click(screen.getByRole('button', { name: 'Sort jobs: Freshest first' }));
    expect(
      (screen.getByRole('button', { name: /^Nearest first/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: /^Best match/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Highest salary' }));
    expect(onFilter).toHaveBeenCalledWith(expect.objectContaining({ sort: 'salary' }));
  });

  it('closes a dropdown on Escape without reaching board shortcuts', () => {
    const boardEscape = vi.fn();
    window.addEventListener('keydown', boardEscape);
    try {
      bar();
      const trigger = screen.getByRole('button', { name: 'More filters' });
      fireEvent.click(trigger);
      expect(screen.getByRole('dialog', { name: 'More filters' })).toBeTruthy();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      expect(screen.queryByRole('dialog', { name: 'More filters' })).toBeNull();
      expect(boardEscape).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', boardEscape);
    }
  });

  it('shows the current sort on the Sort control', () => {
    bar({ filter: { ...EMPTY_JOBS_FILTER, sort: 'salary' } });
    const sort = screen.getByRole('button', { name: 'Sort jobs: Highest salary' });
    expect(sort.textContent).toContain('Top pay');
  });

  it('offers only work modes that have postings', () => {
    bar();
    fireEvent.click(screen.getByRole('button', { name: 'Work mode' }));
    const modes = screen.getByRole('group', { name: 'Filter by work mode' });
    expect(within(modes).queryByRole('button', { name: /^On-site/ })).toBeNull();
    expect(within(modes).getByRole('button', { name: /^Hybrid/ })).toBeTruthy();
  });

  it('offers every work mode when the search is remote-only', () => {
    bar({ filter: { ...EMPTY_JOBS_FILTER, remoteOnly: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Work mode: Remote' }));
    const modes = screen.getByRole('group', { name: 'Filter by work mode' });
    // The facet is narrowed to remote roles here, so it must not hide the others.
    expect(within(modes).getByRole('button', { name: 'On-site' })).toBeTruthy();
    expect(within(modes).getByRole('button', { name: 'Hybrid' })).toBeTruthy();
  });

  it('leaves arrow keys to the pay fields and closes on Tab past the last field', () => {
    bar();
    fireEvent.click(screen.getByRole('button', { name: 'Pay' }));
    const from = screen.getByLabelText('Pay from');
    from.focus();
    fireEvent.keyDown(from, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(from);

    const currency = screen.getByLabelText('Pay currency');
    currency.focus();
    fireEvent.keyDown(currency, { key: 'Tab' });
    expect(screen.queryByRole('dialog', { name: 'Pay' })).toBeNull();
  });

  it('reads role counts as roles', () => {
    bar();
    fireEvent.click(screen.getByRole('button', { name: 'Role' }));
    expect(screen.getByRole('button', { name: /12 roles/ })).toBeTruthy();
  });

  it('walks the bar with arrow keys, as a toolbar', () => {
    bar();
    const toolbar = screen.getByRole('toolbar', { name: 'Job filters' });
    const role = screen.getByRole('button', { name: 'Role' });
    role.focus();
    fireEvent.keyDown(role, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Work mode' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(role);
    fireEvent.keyDown(role, { key: 'ArrowLeft' });
    expect(toolbar.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(role);
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(role);
  });

  it('moves focus to More filters when Clear all removes itself', () => {
    const onClearAll = vi.fn();
    bar({ filter: { ...EMPTY_JOBS_FILTER, seniority: 'senior' }, activeCount: 1, onClearAll });
    const clear = screen.getByRole('button', { name: 'Clear all' });
    clear.focus();
    fireEvent.click(clear);
    expect(onClearAll).toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^More filters/ }));
  });

  it('keeps four pills on the bar and folds the rest into More filters with a count', () => {
    const { onFilter } = bar({
      filter: { ...EMPTY_JOBS_FILTER, workMode: 'remote', ghostRisk: 'fresh', seniority: 'senior' },
      activeCount: 3,
    });
    const toolbar = screen.getByRole('toolbar', { name: 'Job filters' });
    for (const name of ['Role', 'Work mode: Remote', 'Posted', 'Pay']) {
      expect(within(toolbar).getByRole('button', { name })).toBeTruthy();
    }
    expect(within(toolbar).queryByRole('button', { name: /^Level/ })).toBeNull();
    expect(within(toolbar).queryByRole('button', { name: /^Quality/ })).toBeNull();

    // Work mode shows on its own pill, so only the two folded filters count.
    const more = within(toolbar).getByRole('button', { name: 'More filters, 2 set' });
    expect(more.textContent).toContain('More filters · 2');
    fireEvent.click(more);
    const panel = screen.getByRole('dialog', { name: 'More filters' });
    fireEvent.click(
      within(within(panel).getByRole('group', { name: 'Filter by seniority' })).getByRole(
        'button',
        { name: /^Junior/ },
      ),
    );
    expect(onFilter).toHaveBeenLastCalledWith(expect.objectContaining({ seniority: 'junior' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Clear more filters' }));
    expect(onFilter).toHaveBeenLastCalledWith(
      expect.objectContaining({ workMode: 'remote', ghostRisk: 'any', seniority: '' }),
    );
  });

  it('opens the All filters sheet from More filters', async () => {
    const onOpenAllFilters = vi.fn();
    bar({ onOpenAllFilters });
    fireEvent.click(screen.getByRole('button', { name: 'More filters' }));
    fireEvent.click(screen.getByRole('button', { name: /^All filters/ }));
    await waitFor(() => expect(onOpenAllFilters).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog', { name: 'More filters' })).toBeNull();
  });

  it('lists hidden companies under More filters with Unhide', () => {
    const onUnhideCompany = vi.fn();
    const onUnhideAllCompanies = vi.fn();
    bar({ hiddenCompanies: ['acme', 'globex'], onUnhideCompany, onUnhideAllCompanies });
    fireEvent.click(screen.getByRole('button', { name: 'More filters' }));
    const list = screen.getByRole('list', { name: 'Hidden companies' });
    expect(screen.getByText('Hidden companies (2)')).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: 'Unhide globex' }));
    expect(onUnhideCompany).toHaveBeenCalledWith('globex');
    fireEvent.click(within(list).getByRole('button', { name: 'Unhide all' }));
    expect(onUnhideAllCompanies).toHaveBeenCalledOnce();
  });

  it('offers to bring back hidden roles next to the count', () => {
    const onRestoreHidden = vi.fn();
    bar({ hiddenCount: 3, onRestoreHidden });
    fireEvent.click(screen.getByRole('button', { name: 'Show 3 hidden' }));
    expect(onRestoreHidden).toHaveBeenCalled();
  });
});
