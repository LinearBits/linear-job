// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { PipelineTable, sortApplications } from './PipelineTable';
import { isStaleApplication } from './trackerSignals';

function makeApp(overrides: Partial<Application> = {}): Application {
  return {
    id: 'app-1',
    jobId: 'job-1',
    status: 'applied',
    notes: 'Referred by friend',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Staff Systems Engineer',
    jobCompany: 'Acme Corp',
    job: null,
    appliedAt: '2026-10-01T00:00:00Z',
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
    ...overrides,
  };
}

const fit = (score: number) => ({
  score,
  verdict: 'Good match',
  matchedSkills: ['react', 'go'],
  missingSkills: ['kafka'],
});

describe('PipelineTable', () => {
  it('shows the résumé match and sorts unscored roles last either way', () => {
    const apps = [
      makeApp({ id: 'none' }),
      makeApp({ id: 'low', fit: fit(40) }),
      makeApp({ id: 'high', fit: fit(82) }),
    ];
    const ids = (dir: 'asc' | 'desc') =>
      sortApplications(apps, { key: 'match', dir }).map((app) => app.id);
    expect(ids('desc')).toEqual(['high', 'low', 'none']);
    expect(ids('asc')).toEqual(['low', 'high', 'none']);
  });

  it('flags applied and interviewing rows untouched for at least 14 days as stale', () => {
    const now = Date.parse('2026-11-12T00:00:00Z');
    expect(
      isStaleApplication(makeApp({ status: 'applied', updatedAt: '2026-10-20T00:00:00Z' }), now),
    ).toBe(true);
    expect(
      isStaleApplication(
        makeApp({ status: 'applied', pipelineActivityAt: '2026-11-05T00:00:00Z' }),
        now,
      ),
    ).toBe(false);
    expect(
      isStaleApplication(
        makeApp({ status: 'interviewing', updatedAt: '2026-11-11T00:00:00Z' }),
        now,
      ),
    ).toBe(true);
    expect(
      isStaleApplication(
        makeApp({ status: 'interviewing', pipelineActivityAt: '2026-11-05T00:00:00Z' }),
        now,
      ),
    ).toBe(false);
    expect(
      isStaleApplication(makeApp({ status: 'offer', updatedAt: '2026-10-01T00:00:00Z' }), now),
    ).toBe(false);
  });

  it('supports bulk selection, inline stage updates, and Shift+ArrowRight stage keyboard shortcuts', () => {
    const apps = [
      makeApp({ id: 'app-1', jobTitle: 'Alpha Role', jobCompany: 'AlphaCo', status: 'saved' }),
      makeApp({ id: 'app-2', jobTitle: 'Beta Role', jobCompany: 'BetaCo', status: 'applied' }),
    ];
    const onToggleSelect = vi.fn();
    const onToggleAll = vi.fn();
    const onOpen = vi.fn();
    const onMoveToStage = vi.fn();
    const onMoveStatus = vi.fn();

    render(
      <PipelineTable
        applications={apps}
        selectedId={null}
        selectedIds={new Set(['app-1'])}
        canMove
        onToggleSelect={onToggleSelect}
        onToggleAll={onToggleAll}
        onOpen={onOpen}
        onMoveToStage={onMoveToStage}
        onMoveStatus={onMoveStatus}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all visible applications' }));
    expect(onToggleAll).toHaveBeenCalledWith(true);

    fireEvent.change(screen.getByRole('combobox', { name: 'Stage for Alpha Role at AlphaCo' }), {
      target: { value: 'applied' },
    });
    expect(onMoveStatus).toHaveBeenCalledWith(apps[0], 'applied');

    const moveTrigger = screen.getByRole('button', { name: /Alpha Role at AlphaCo/ });
    fireEvent.keyDown(moveTrigger, { key: 'ArrowRight', shiftKey: true });
    expect(onMoveToStage).toHaveBeenCalledWith(
      apps[0],
      expect.objectContaining({ id: 'in_progress', target: 'in_progress' }),
    );
  });

  it('reports its sort to a controlling parent and marks booked interviews', () => {
    const onSortChange = vi.fn();
    const booked = makeApp({
      id: 'app-2',
      jobTitle: 'Beta Role',
      updatedAt: '2026-10-01T00:00:00Z',
    });
    render(
      <PipelineTable
        applications={[makeApp(), booked]}
        interviews={
          new Map([
            [
              'app-2',
              {
                id: 'iv',
                threadId: 't',
                applicationId: 'app-2',
                status: 'scheduled' as const,
                title: 'Screen',
                counterpart: '',
                summary: '',
                confidence: 100,
                startsAt: '2099-01-05T15:00:00Z',
                createdAt: '2026-10-02T00:00:00Z',
                updatedAt: '2026-10-02T00:00:00Z',
              },
            ],
          ])
        }
        sort={{ key: 'title', dir: 'asc' }}
        onSortChange={onSortChange}
        selectedId={null}
        selectedIds={new Set()}
        canMove={false}
        onToggleSelect={vi.fn()}
        onToggleAll={vi.fn()}
        onOpen={vi.fn()}
        onMoveToStage={vi.fn()}
        onMoveStatus={vi.fn()}
      />,
    );

    expect(screen.getByRole('columnheader', { name: /Role/ }).getAttribute('aria-sort')).toBe(
      'ascending',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Company' }));
    expect(onSortChange).toHaveBeenCalledWith({ key: 'company', dir: 'asc' });
    fireEvent.click(screen.getByRole('button', { name: 'Role' }));
    expect(onSortChange).toHaveBeenLastCalledWith({ key: 'title', dir: 'desc' });

    const rows = screen.getAllByRole('row');
    expect(rows[1]!.textContent).toContain('Beta Role');
    expect(rows[1]!.textContent).toContain('Interview');
    expect(rows[1]!.textContent).not.toContain('Stale');
    expect(rows[2]!.textContent).toContain('Stale');
  });

  it('shows a mail badge under Signals that opens the inbox, not the row', () => {
    const onOpen = vi.fn();
    render(
      <MemoryRouter>
        <PipelineTable
          applications={[
            makeApp({ id: 'app-1', jobTitle: 'Alpha Role', jobCompany: 'AlphaCo' }),
            makeApp({ id: 'app-2', jobTitle: 'Beta Role', jobCompany: 'BetaCo' }),
          ]}
          mail={
            new Map([
              [
                'app-1',
                {
                  applicationId: 'app-1',
                  threads: 2,
                  unread: 1,
                  lastMessageAt: new Date().toISOString(),
                  lastDirection: 'inbound' as const,
                  latestThreadId: 'thread-7',
                },
              ],
            ])
          }
          selectedId={null}
          selectedIds={new Set()}
          canMove={false}
          onToggleSelect={vi.fn()}
          onToggleAll={vi.fn()}
          onOpen={onOpen}
          onMoveToStage={vi.fn()}
          onMoveStatus={vi.fn()}
        />
      </MemoryRouter>,
    );

    const badge = screen.getByRole('link', {
      name: '1 unread message about Alpha Role at AlphaCo',
    });
    expect(badge.getAttribute('href')).toBe('/jobs/pipeline/inbox?thread=thread-7');
    fireEvent.click(badge);
    expect(onOpen).not.toHaveBeenCalled();
    const beta = screen.getAllByRole('row').find((row) => row.textContent?.includes('Beta Role'));
    expect(within(beta!).queryByRole('link')).toBeNull();
  });

  it('sorts the stage column in pipeline order, newest first within a stage', () => {
    const apps = [
      makeApp({ id: 'saved', status: 'saved' }),
      makeApp({ id: 'offer', status: 'offer' }),
      makeApp({ id: 'applied-old', status: 'applied', updatedAt: '2026-10-01T00:00:00Z' }),
      makeApp({ id: 'applied-new', status: 'applied', updatedAt: '2026-10-09T00:00:00Z' }),
      makeApp({ id: 'withdrawn', status: 'withdrawn' }),
    ];
    expect(sortApplications(apps, { key: 'stage', dir: 'asc' }).map((app) => app.id)).toEqual([
      'saved',
      'applied-new',
      'applied-old',
      'offer',
      'withdrawn',
    ]);
    expect(sortApplications(apps, { key: 'stage', dir: 'desc' })[0]!.id).toBe('withdrawn');
  });

  it('marks select-all as mixed while only some rows are selected', () => {
    render(
      <MemoryRouter>
        <PipelineTable
          applications={[makeApp({ id: 'app-1' }), makeApp({ id: 'app-2', jobTitle: 'Beta' })]}
          selectedId={null}
          selectedIds={new Set(['app-1'])}
          canMove
          onToggleSelect={vi.fn()}
          onToggleAll={vi.fn()}
          onOpen={vi.fn()}
          onMoveToStage={vi.fn()}
          onMoveStatus={vi.fn()}
        />
      </MemoryRouter>,
    );
    const all = screen.getByRole('checkbox', { name: 'Select all visible applications' });
    expect((all as HTMLInputElement).indeterminate).toBe(true);
  });

  it('wraps each select box in a label that is its tap area on touch screens', () => {
    const onToggleSelect = vi.fn();
    const onOpen = vi.fn();
    render(
      <MemoryRouter>
        <PipelineTable
          applications={[makeApp({ id: 'app-1', jobTitle: 'Alpha Role', jobCompany: 'AlphaCo' })]}
          selectedId={null}
          selectedIds={new Set()}
          canMove
          onToggleSelect={onToggleSelect}
          onToggleAll={vi.fn()}
          onOpen={onOpen}
          onMoveToStage={vi.fn()}
          onMoveStatus={vi.fn()}
        />
      </MemoryRouter>,
    );
    const box = screen.getByRole('checkbox', { name: 'Select Alpha Role at AlphaCo' });
    const hit = box.closest('label');
    expect(hit?.className).toContain('jobs-row-check');
    expect(
      screen
        .getByRole('checkbox', { name: 'Select all visible applications' })
        .closest('label.jobs-row-check'),
    ).toBeTruthy();
    // A tap that lands on the padding around the box selects the row, never opens it.
    fireEvent.click(hit!);
    expect(onToggleSelect).toHaveBeenCalledWith('app-1');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('drops columns by the list’s own width and leaves page scrolling to phones', () => {
    render(
      <MemoryRouter>
        <PipelineTable
          applications={[makeApp()]}
          selectedId={null}
          selectedIds={new Set()}
          canMove
          onToggleSelect={vi.fn()}
          onToggleAll={vi.fn()}
          onOpen={vi.fn()}
          onMoveToStage={vi.fn()}
          onMoveStatus={vi.fn()}
        />
      </MemoryRouter>,
    );
    const region = screen.getByRole('region', { name: 'Scrollable applications table' });
    expect(region.parentElement!.className).toContain('@container/tracker');
    // A capped inner list swallows the drag that should move a phone's page.
    expect(region.className.split(' ')).not.toContain('max-h-[65dvh]');
    expect(region.className).not.toContain('overscroll-contain');

    const hiddenBelow = (name: string) =>
      /@max-\[(\d+)rem\]\/tracker:hidden/.exec(
        screen.getByRole('columnheader', { name }).className,
      )?.[1] ?? null;
    expect(
      ['Role', 'Match', 'Company', 'Stage', 'Signals', 'Updated', 'Actions'].map(hiddenBelow),
    ).toEqual([null, '34', '46', null, '34', '46', null]);
    expect(region.innerHTML).not.toMatch(/max-(?:sm|xl):hidden/);
  });

  it('marks rows whose posting closed or can no longer be confirmed', () => {
    const job = (status: 'active' | 'gone' | 'unverified') =>
      ({ title: `${status} role`, companyName: 'Acme', status }) as Application['job'];
    render(
      <MemoryRouter>
        <PipelineTable
          applications={[
            makeApp({ id: 'a', job: job('gone') }),
            makeApp({ id: 'b', job: job('unverified') }),
            makeApp({ id: 'c', job: job('active') }),
          ]}
          selectedId={null}
          selectedIds={new Set()}
          canMove
          onToggleSelect={vi.fn()}
          onToggleAll={vi.fn()}
          onOpen={vi.fn()}
          onMoveToStage={vi.fn()}
          onMoveStatus={vi.fn()}
        />
      </MemoryRouter>,
    );
    const rowOf = (title: string) =>
      screen.getByRole('checkbox', { name: `Select ${title} at Acme` }).closest('tr')!;
    expect(within(rowOf('gone role')).getByText('Posting closed')).toBeTruthy();
    expect(within(rowOf('unverified role')).getByText('Unverified posting')).toBeTruthy();
    expect(
      within(rowOf('active role')).queryByText(/Posting closed|Unverified posting/),
    ).toBeNull();
  });
});
