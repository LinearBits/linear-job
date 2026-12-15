/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SingleFacetList } from './JobsBoard';

afterEach(() => {
  cleanup();
});

describe('SingleFacetList facet counts', () => {
  it('renders a count badge next to each department option', () => {
    render(
      <SingleFacetList
        value=""
        options={['Customer Engineering', 'Data', 'Engineering', 'Infrastructure', 'Security']}
        counts={{
          'Customer Engineering': 1,
          Data: 1,
          Engineering: 4,
          Infrastructure: 1,
          Security: 2,
        }}
        onChange={vi.fn()}
        ariaLabel="Filter by department"
      />,
    );

    expect(screen.getByText('Engineering')).toBeTruthy();
    expect(screen.getByLabelText('4 matching jobs')).toBeTruthy();
    expect(screen.getByLabelText('2 matching jobs')).toBeTruthy();
  });

  it('does not present a missing selected count as zero', () => {
    render(
      <SingleFacetList
        value="Data"
        options={['Data', 'Engineering']}
        counts={{ Engineering: 3 }}
        onChange={vi.fn()}
        ariaLabel="Filter by department"
      />,
    );

    expect(screen.queryByLabelText('0 matching jobs')).toBeNull();
    expect(screen.queryByLabelText('3 matching jobs')).toBeTruthy();
  });

  it('keeps a known zero count visible when the option is selected', () => {
    render(
      <SingleFacetList
        value="Data"
        options={['Data', 'Engineering']}
        counts={{ Data: 0, Engineering: 3 }}
        onChange={vi.fn()}
        ariaLabel="Filter by department"
      />,
    );

    expect(screen.getByLabelText('0 matching jobs')).toBeTruthy();
  });
});
