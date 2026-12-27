/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Application, ApplicationCounts } from '@jobs/shell/jobs/data/jobsApi';
import type { ApplicationMailSummary } from '@jobs/shell/pipeline/inbox/mailActionsApi';

const wide = vi.hoisted(() => ({ value: true }));
vi.mock('@/lib/utils/useMediaQuery', () => ({ useMediaQuery: () => wide.value }));
vi.mock('@jobs/shell/hub/shared/hubUi', () => ({
  CompanyAvatar: ({ name }: { name: string }) => <span aria-hidden>{name.charAt(0)}</span>,
}));

import { PipelineBoard, stageCounts } from './PipelineBoard';

function app(id: string, status: Application['status'], title = `Role ${id}`): Application {
  return {
    id,
    jobId: `job-${id}`,
    status,
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: title,
    jobCompany: 'Acme',
    job: null,
    appliedAt: null,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
  };
}

const rows = [app('a', 'saved'), app('b', 'applied'), app('c', 'rejected'), app('d', 'withdrawn')];

describe('PipelineBoard', () => {
  beforeEach(() => {
    wide.value = true;
  });
  afterEach(() => cleanup());

  it.each([true, false])(
    'keeps Closed off the board by default and toggles them at wide=%s',
    (isWide) => {
      wide.value = isWide;
      render(
        <PipelineBoard
          applications={rows}
          counts={undefined}
          selectedId={null}
          canMove
          onOpen={() => {}}
          onMoveToStage={() => {}}
        />,
      );
      if (isWide) {
        const board = screen.getByRole('group', { name: 'Scrollable tracker stages' });
        expect(board.tabIndex).toBe(0);
        expect(board.style.gridTemplateColumns).toContain('14rem');
      }
      const role = isWide ? 'region' : 'tab';
      expect(screen.getByRole(role, { name: /^Saved/ })).toBeTruthy();
      expect(screen.queryByRole(role, { name: /^Closed/ })).toBeNull();
      expect(screen.getAllByRole(role)).toHaveLength(5);
      fireEvent.click(screen.getByRole('button', { name: /Show Closed/ }));
      expect(screen.getAllByRole(role)).toHaveLength(6);
      if (!isWide) fireEvent.click(screen.getByRole('tab', { name: /Closed/ }));
      fireEvent.click(screen.getByRole('button', { name: /Hide Closed/ }));
      expect(screen.getAllByRole(role)).toHaveLength(5);
      if (!isWide) fireEvent.click(screen.getByRole('tab', { name: /Applied/ }));
      expect(screen.getByRole('button', { name: /^Role b at Acme, Applied/ })).toBeTruthy();
    },
  );

  it('can hide stages when initially expanded without a controller', () => {
    render(
      <PipelineBoard
        showPeripheral
        applications={rows}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Hide Closed/ }));
    expect(screen.getAllByRole('region')).toHaveLength(5);
  });

  it('honors a changed stage filter on phones after selecting another tab', () => {
    wide.value = false;
    const props = {
      applications: rows,
      counts: undefined,
      selectedId: null,
      canMove: true,
      onOpen: () => {},
      onMoveToStage: () => {},
    };
    const { rerender } = render(<PipelineBoard {...props} showPeripheral />);
    fireEvent.click(screen.getByRole('tab', { name: /Applied/ }));
    rerender(<PipelineBoard {...props} showPeripheral preferredStage="closed" />);
    expect(screen.getByRole('tab', { name: /Closed/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: /^Role c at Acme/ })).toBeTruthy();
  });

  it('reveals a hidden destination when moving back with the keyboard', () => {
    const onMove = vi.fn();
    render(
      <PipelineBoard
        applications={rows}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={onMove}
      />,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: /^Role b at Acme/ }), {
      key: 'ArrowLeft',
      shiftKey: true,
    });
    expect(onMove).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b' }),
      expect.objectContaining({ id: 'in_progress' }),
    );
    expect(screen.getByRole('region', { name: 'In progress' })).toBeTruthy();
  });

  it('renders six stages with rejected and withdrawn together under Closed', () => {
    render(
      <PipelineBoard
        showPeripheral
        applications={rows}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={() => {}}
      />,
    );
    const closed = screen.getByRole('region', { name: 'Closed' });
    expect(within(closed).getAllByRole('listitem')).toHaveLength(2);
    expect(
      screen.getAllByRole('region').map((region) => region.getAttribute('aria-labelledby')),
    ).toHaveLength(6);
  });

  it('moves a card to the next stage with Shift+→ and opens it on click', () => {
    const onMove = vi.fn();
    const onOpen = vi.fn();
    render(
      <PipelineBoard
        showPeripheral
        applications={rows}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={onOpen}
        onMoveToStage={onMove}
      />,
    );
    const card = screen.getByRole('button', { name: /^Role a at Acme, Saved/ });
    fireEvent.keyDown(card, { key: 'ArrowRight', shiftKey: true });
    expect(onMove).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a' }),
      expect.objectContaining({ id: 'in_progress' }),
    );

    fireEvent.keyDown(card, { key: 'ArrowLeft', shiftKey: true });
    expect(onMove).toHaveBeenCalledTimes(1);

    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith('a');
  });

  it('keeps a card’s stage steps, posting link, and snooze in its ⋯ menu', async () => {
    const onMove = vi.fn();
    const onSnooze = vi.fn();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(
      <PipelineBoard
        showPeripheral
        applications={[{ ...app('a', 'saved'), sourceUrl: 'https://jobs.acme.example/1' }]}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={onMove}
        onSnooze={onSnooze}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'More actions: Role a, Acme' });
    fireEvent.click(trigger);
    let menu = await screen.findByRole('dialog', { name: 'More actions: Role a, Acme' });
    // Each step names the column it lands in.
    expect(within(menu).queryByRole('button', { name: /Move back to/ })).toBeNull();
    fireEvent.click(within(menu).getByRole('button', { name: /Move to In progress/ }));
    expect(onMove).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a' }),
      expect.objectContaining({ id: 'in_progress' }),
    );

    fireEvent.click(trigger);
    menu = await screen.findByRole('dialog', { name: 'More actions: Role a, Acme' });
    fireEvent.click(within(menu).getByRole('button', { name: /Open the posting/ }));
    expect(open).toHaveBeenCalledWith(
      'https://jobs.acme.example/1',
      '_blank',
      'noopener,noreferrer',
    );

    fireEvent.click(trigger);
    menu = await screen.findByRole('dialog', { name: 'More actions: Role a, Acme' });
    fireEvent.click(within(menu).getByRole('button', { name: 'Snooze 2 weeks' }));
    expect(onSnooze).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 14);
    open.mockRestore();
  });

  it('moves a dragged card into the column it is dropped on', () => {
    const onMove = vi.fn();
    render(
      <PipelineBoard
        showPeripheral
        applications={rows}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={onMove}
      />,
    );
    const card = screen.getByRole('button', { name: /^Role b at Acme, Applied/ }).closest('li')!;
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(card, { dataTransfer });
    const offer = screen.getByRole('region', { name: 'Offer' });
    fireEvent.dragOver(offer, { dataTransfer });
    fireEvent.drop(offer, { dataTransfer });

    expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'b');
    expect(onMove).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b' }),
      expect.objectContaining({ id: 'offer' }),
    );
  });

  it('does not move anything for a read-only viewer', () => {
    const onMove = vi.fn();
    render(
      <PipelineBoard
        showPeripheral
        applications={rows}
        counts={undefined}
        selectedId={null}
        canMove={false}
        onOpen={() => {}}
        onMoveToStage={onMove}
      />,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: /^Role a at Acme, Saved/ }), {
      key: 'ArrowRight',
      shiftKey: true,
    });
    expect(onMove).not.toHaveBeenCalled();
  });

  it('keeps focus in the filtered phone view when a keyboard move takes a card out of the list', async () => {
    wide.value = false;
    const props = {
      showPeripheral: true,
      preferredStage: 'saved' as const,
      counts: undefined,
      selectedId: null,
      canMove: true,
      onOpen: vi.fn(),
      onMoveToStage: vi.fn(),
    };
    const { rerender } = render(<PipelineBoard {...props} applications={[app('a', 'saved')]} />);
    const card = screen.getByRole('button', { name: /^Role a at Acme, Saved/ });
    card.focus();
    fireEvent.keyDown(card, { key: 'ArrowRight', shiftKey: true });
    expect(props.onMoveToStage).toHaveBeenCalledTimes(1);
    rerender(<PipelineBoard {...props} applications={[]} />);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Saved/ })),
    );
  });

  it('shows one stage at a time on phones, switched by tabs', () => {
    wide.value = false;
    render(
      <PipelineBoard
        showPeripheral
        applications={rows}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: /^Role a at Acme, Saved/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Closed/ }));
    expect(screen.queryByRole('button', { name: /^Role a at Acme, Saved/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Role c at Acme.*Rejected/ })).toBeTruthy();
  });

  it('lets the page scroll a phone’s stage list instead of a box inside it', () => {
    wide.value = false;
    render(
      <PipelineBoard
        applications={rows}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={() => {}}
      />,
    );
    const list = screen.getByRole('group', { name: 'Scroll Saved applications' });
    const always = list.className.split(' ').filter((name) => !name.includes(':'));
    expect(always.join(' ')).not.toMatch(/max-h-|overflow-|overscroll-/);
    expect(list.className).toContain('md:max-h-[65dvh]');
  });

  it('lets a phone reader pick another stage tab while a stage filter is on', () => {
    wide.value = false;
    render(
      <PipelineBoard
        showPeripheral
        preferredStage="saved"
        applications={rows}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={() => {}}
      />,
    );
    expect(screen.getByRole('tab', { name: /Saved/ }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: /Closed/ }));
    expect(screen.getByRole('tab', { name: /Closed/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: /^Role c at Acme/ })).toBeTruthy();
  });

  it('moves cards from the ⋯ menu on phones, where cards do not drag', async () => {
    wide.value = false;
    const onMove = vi.fn();
    render(
      <PipelineBoard
        applications={[app('b', 'applied')]}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={onMove}
      />,
    );
    const card = screen.getByRole('button', { name: /^Role b at Acme, Applied/ });
    expect(card.closest('li')?.getAttribute('draggable')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'More actions: Role b, Acme' }));
    const menu = await screen.findByRole('dialog', { name: 'More actions: Role b, Acme' });
    fireEvent.click(within(menu).getByRole('button', { name: /Move to Interviewing/ }));
    expect(onMove).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b' }),
      expect.objectContaining({ id: 'interviewing' }),
    );
  });

  it('opens the phone board on the first stage that holds cards', () => {
    wide.value = false;
    render(
      <PipelineBoard
        showPeripheral
        applications={[app('b', 'applied')]}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={() => {}}
      />,
    );
    expect(screen.getByRole('tab', { name: /Applied/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: /^Role b at Acme, Applied/ })).toBeTruthy();
  });

  it('announces a card’s flags along with its name', () => {
    render(
      <PipelineBoard
        showPeripheral
        applications={[app('b', 'applied')]}
        counts={undefined}
        selectedId={null}
        canMove
        onOpen={() => {}}
        onMoveToStage={() => {}}
      />,
    );
    expect(
      screen.getByRole('button', { name: /^Role b at Acme, Applied\..*Follow up/ }),
    ).toBeTruthy();
  });

  it('badges cards with mail, linking into the inbox without opening the card', () => {
    const onOpen = vi.fn();
    const mail = (patch: Partial<ApplicationMailSummary>): ApplicationMailSummary => ({
      applicationId: 'a',
      threads: 1,
      unread: 0,
      lastMessageAt: new Date().toISOString(),
      lastDirection: 'inbound',
      latestThreadId: 't1',
      ...patch,
    });
    render(
      <MemoryRouter>
        <PipelineBoard
          showPeripheral
          applications={[
            app('a', 'saved'),
            app('b', 'applied'),
            app('c', 'interviewing'),
            app('e', 'offer'),
          ]}
          mail={
            new Map([
              ['a', mail({ applicationId: 'a', unread: 2, threads: 2, latestThreadId: 't9' })],
              [
                'b',
                mail({
                  applicationId: 'b',
                  lastDirection: 'outbound',
                  lastMessageAt: new Date(Date.now() - 6 * 86_400_000).toISOString(),
                }),
              ],
              ['c', mail({ applicationId: 'c', threads: 3 })],
            ])
          }
          counts={undefined}
          selectedId={null}
          canMove
          onOpen={onOpen}
          onMoveToStage={() => {}}
        />
      </MemoryRouter>,
    );

    const unread = screen.getByRole('link', { name: '2 unread messages about Role a at Acme' });
    expect(unread.getAttribute('href')).toBe('/jobs/pipeline/inbox?thread=t9');
    fireEvent.click(unread);
    expect(onOpen).not.toHaveBeenCalled();

    const waiting = screen.getByRole('link', {
      name: 'Waiting 6d on a reply about Role b at Acme',
    });
    expect(waiting.getAttribute('href')).toBe('/jobs/pipeline/inbox?app=b');

    const quiet = screen.getByRole('link', { name: '3 email threads about Role c at Acme' });
    expect(quiet.getAttribute('href')).toBe('/jobs/pipeline/inbox?app=c');

    const offer = screen.getByRole('region', { name: 'Offer' });
    expect(within(offer).queryByRole('link')).toBeNull();
  });

  it('labels a column honestly when the server holds more than is loaded', () => {
    const counts: ApplicationCounts = {
      total: 9,
      saved: 4,
      applied: 1,
      interviewing: 0,
      offer: 0,
      rejected: 3,
      withdrawn: 1,
      appliedLast7: 0,
      appliedLast30: 0,
    };
    const totals = stageCounts(rows, counts);
    expect(totals.saved).toEqual({ shown: 1, total: 4 });
    expect(totals.closed).toEqual({ shown: 2, total: 4 });
  });
});
