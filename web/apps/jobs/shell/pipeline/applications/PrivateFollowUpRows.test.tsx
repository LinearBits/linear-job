/** @vitest-environment happy-dom */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { privateItems, type PrivateItem } from '@jobs/shell/privateWorkspace/privateFollowUps';
import { FollowUpQueueDialog } from './FollowUpQueueDialog';

const api = vi.hoisted(() => ({
  listFollowUpQueue: vi.fn(),
  actOnFollowUp: vi.fn(),
  usePrivateFollowUps: vi.fn(),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => api);
vi.mock('@jobs/shell/privateWorkspace/usePrivateFollowUps', () => api);
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));

const items = privateItems(
  [
    { row: 6, cells: { A: 'Another role', D: 'Waiting', E: '2026-12-16' } },
    { row: 7, cells: { A: 'Future', D: 'New', E: '2026-12-20' } },
    {
      row: 8,
      cells: { A: 'Earlier', D: 'Applied', E: '' },
      history: [{ kind: 'done', on: '2026-12-14' }],
    },
    {
      row: 9,
      cells: {
        A: 'Private team',
        B: 'Engineer',
        D: 'Interview',
        E: '2026-12-10',
        F: 'Private contact',
        G: 'Check schedule',
      },
      history: [{ kind: 'outreach', on: '2026-12-05' }],
    },
    { row: 10, cells: { A: 'Closed role', D: 'Closed', E: '2026-12-15' } },
    { row: 11, cells: { A: 'Verify role', D: 'Verify', E: '2026-12-16' } },
  ],
  '2026-12-16',
);

const workspace = {
  status: 'ready',
  items,
  busy: false,
  error: '',
  retry: vi.fn(),
  act: vi.fn(),
};
const privateList = () => within(screen.getByRole('region', { name: 'Private reminders' }));
const filter = (name: RegExp) => screen.getByRole('radio', { name });
const firstRow = () => within(privateList().getByText('Engineer · Private team').closest('li')!);
const dialog = <FollowUpQueueDialog open onClose={vi.fn()} />;

beforeEach(() => {
  api.listFollowUpQueue.mockResolvedValue([]);
  api.usePrivateFollowUps.mockReturnValue(workspace);
  workspace.act.mockResolvedValue(true);
});

afterEach(cleanup);

describe('private reminders in the follow-up queue', () => {
  it('combines due counts and stage filters without exposing upcoming, completed or closed records', async () => {
    api.listFollowUpQueue.mockResolvedValue([
      {
        applicationId: 'a1',
        jobTitle: 'Shared role',
        company: 'Example',
        priority: 2,
        cadenceKind: 'applied_checkin_7d',
        reason: 'Check in',
        daysWaiting: 7,
      },
    ]);
    render(dialog);
    expect(await screen.findByText('Shared role · Example')).toBeTruthy();
    expect(filter(/^All 4$/)).toBeTruthy();
    expect(filter(/^Due \/ Urgent 3$/)).toBeTruthy();
    expect(filter(/^Applied 2$/)).toBeTruthy();
    expect(filter(/^Private 5$/).closest('.ph-no-capture')).toBeTruthy();
    expect(privateList().getAllByRole('listitem')[0]?.textContent).toContain('Overdue');
    expect(
      firstRow()
        .getByText('Check schedule')
        .closest('[data-route-replay="blocked"][data-analytics-sensitive="true"]'),
    ).toBeTruthy();
    expect(firstRow().getByText(/Private contact/)).toBeTruthy();
    expect(firstRow().getByText(/Outreach logged · 2026-12-05/)).toBeTruthy();
    expect(screen.queryByText('Future')).toBeNull();
    expect(screen.queryByText('Earlier')).toBeNull();
    fireEvent.click(screen.getByText(/Hide private reminders/));
    expect(privateList().queryByRole('listitem')).toBeNull();
    expect(screen.getByText('Shared role · Example')).toBeTruthy();
    fireEvent.click(screen.getByText(/Show private reminders/));
    fireEvent.click(filter(/Interviews/));
    expect(privateList().getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('Shared role · Example')).toBeNull();
    fireEvent.click(filter(/Applied/));
    expect(privateList().getByText('Another role')).toBeTruthy();
    fireEvent.click(filter(/Saved leads/));
    expect(privateList().getByText('Verify role')).toBeTruthy();
    fireEvent.keyDown(filter(/Saved leads/), { key: 'End' });
    expect(document.activeElement).toBe(filter(/Private/));
    expect(screen.queryByText('Shared role · Example')).toBeNull();
    expect(privateList().getByText('Future')).toBeTruthy();
    expect(privateList().getByText('Earlier')).toBeTruthy();
    expect(privateList().queryByText('Closed role')).toBeNull();
    const control = screen.getByLabelText('Filter private reminders');
    fireEvent.change(control, { target: { value: 'upcoming' } });
    expect(privateList().getAllByRole('listitem')).toHaveLength(1);
    expect(privateList().getByText('Future')).toBeTruthy();
    fireEvent.change(control, { target: { value: 'done' } });
    expect(privateList().getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(privateList().getByText('Schedule'));
    fireEvent.change(screen.getByLabelText('Review date'), { target: { value: '2026-12-22' } });
    fireEvent.click(screen.getByText('Save reminder'));
    await waitFor(() =>
      expect(workspace.act).toHaveBeenCalledWith(8, {
        kind: 'schedule',
        due: '2026-12-22',
        nextStep: '',
      }),
    );
    expect(api.actOnFollowUp).not.toHaveBeenCalled();
  });

  it('shows progress on the active row and blocks duplicate actions', async () => {
    workspace.act.mockResolvedValueOnce(false);
    const ui = render(dialog);
    fireEvent.click(firstRow().getByRole('button', { name: 'Snooze 3d' }));
    api.usePrivateFollowUps.mockReturnValue({ ...workspace, busy: true });
    ui.rerender(<FollowUpQueueDialog open onClose={vi.fn()} />);
    expect(await firstRow().findByRole('status')).toBeTruthy();
    fireEvent.click(firstRow().getByRole('button', { name: 'Done' }));
    expect(workspace.act).toHaveBeenCalledExactlyOnceWith(9, { kind: 'snooze' });
  });

  it.each([
    ['Snooze 3d', 'snooze'],
    ['Done', 'done'],
    ['Log outreach', 'outreach'],
  ])('sends %s only to the private store', async (label, kind) => {
    render(dialog);
    expect(await screen.findByRole('radio', { name: /^All 3$/ })).toBeTruthy();
    expect(screen.queryByText(/caught up/)).toBeNull();
    expect(privateList().queryByRole('link')).toBeNull();
    expect(privateList().queryByRole('button', { name: /Draft|Copy|Polish/ })).toBeNull();
    fireEvent.click(firstRow().getByRole('button', { name: label }));
    expect(workspace.act).toHaveBeenCalledExactlyOnceWith(9, { kind });
    await screen.findByRole('status');
    expect(api.actOnFollowUp).not.toHaveBeenCalled();
  });

  it('keeps input after a failed update and supports reload, cancellation and confirmed closure', async () => {
    workspace.act.mockResolvedValueOnce(false);
    const ui = render(dialog);
    const trigger = firstRow().getByRole('button', { name: 'Edit reminder' });
    fireEvent.click(trigger);
    expect(document.activeElement).toEqual(screen.getByLabelText('Review date'));
    fireEvent.change(screen.getByLabelText('Review date'), { target: { value: '2026-12-27' } });
    fireEvent.change(screen.getByLabelText('Next step'), { target: { value: 'Secret note' } });
    fireEvent.click(screen.getByText('Save reminder'));
    await waitFor(() =>
      expect(workspace.act).toHaveBeenCalledExactlyOnceWith(9, {
        kind: 'schedule',
        due: '2026-12-27',
        nextStep: 'Secret note',
      }),
    );
    api.usePrivateFollowUps.mockReturnValue({ ...workspace, error: 'Changed in another session.' });
    ui.rerender(<FollowUpQueueDialog open onClose={vi.fn()} />);
    expect(screen.getByDisplayValue('Secret note')).toBeTruthy();
    fireEvent.click(firstRow().getByText('Reload private reminders'));
    expect(workspace.retry).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByLabelText('Next step'), { key: 'Escape' });
    expect(screen.queryByDisplayValue('Secret note')).toBeNull();
    expect(document.activeElement).toEqual(trigger);
    fireEvent.click(trigger);
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(screen.getByText('Close application'));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(workspace.act).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Close application'));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(workspace.act).toHaveBeenLastCalledWith(9, { kind: 'close' }));
    expect(api.actOnFollowUp).not.toHaveBeenCalled();
  });

  it.each([{ due: '2026-12-15' }, { nextStep: 'Updated elsewhere' }])(
    'prevents an open draft from silently replacing a refreshed reminder %o',
    async (change) => {
      const ui = render(dialog);
      fireEvent.click(firstRow().getByText('Edit reminder'));
      fireEvent.change(screen.getByLabelText('Next step'), { target: { value: 'New draft' } });
      api.usePrivateFollowUps.mockReturnValue({
        ...workspace,
        items: items.map((item) => (item.row === 9 ? { ...item, ...change } : item)),
      });
      ui.rerender(<FollowUpQueueDialog open onClose={vi.fn()} />);
      expect(await firstRow().findByRole('alert')).toBeTruthy();
      expect(screen.getByDisplayValue('New draft')).toBeTruthy();
      expect(screen.getByText('Save reminder').hasAttribute('disabled')).toBe(true);
      fireEvent.submit(screen.getByRole('form'));
      expect(workspace.act).not.toHaveBeenCalled();
    },
  );

  it('removes stale data, counts and drafts immediately on revocation, including during a failed load', async () => {
    const ui = render(dialog);
    function update(status: string, items: PrivateItem[]) {
      api.usePrivateFollowUps.mockReturnValue({ ...workspace, status, items });
      ui.rerender(<FollowUpQueueDialog open onClose={vi.fn()} />);
    }
    fireEvent.click(filter(/Private/));
    fireEvent.click(firstRow().getByText('Edit reminder'));
    fireEvent.change(screen.getByLabelText('Next step'), { target: { value: 'Secret note' } });
    update('hidden', items);
    expect(await screen.findByText(/caught up/)).toBeTruthy();
    expect(filter(/^All 0$/)).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /Private/ })).toBeNull();
    expect(screen.queryByText(/Private team/)).toBeNull();
    expect(screen.queryByDisplayValue('Secret note')).toBeNull();
    update('loading', items);
    expect(screen.queryByText(/caught up|Private team/)).toBeNull();
    update('error', items);
    expect(screen.queryByText(/caught up|Private team/)).toBeNull();
    fireEvent.click(screen.getByText('Retry'));
    expect(workspace.retry).toHaveBeenCalledOnce();
    update('ready', items);
    expect(firstRow().getByText('Check schedule')).toBeTruthy();
    expect(screen.queryByDisplayValue('Secret note')).toBeNull();
  });

  it('shows overdue day counts and reopened history notices accurately', async () => {
    const withReopened: PrivateItem[] = [
      ...items,
      {
        row: 12,
        company: 'Acme Co',
        title: 'Staff Engineer',
        stage: 'Waiting',
        due: '2026-12-17',
        timing: 'upcoming',
        priority: '',
        contact: '',
        nextStep: 'Follow up',
        history: [{ kind: 'reopen', on: '2026-12-15', due: '2026-12-17' }],
      },
    ];
    api.usePrivateFollowUps.mockReturnValue({ ...workspace, items: withReopened });
    render(dialog);
    await waitFor(() => expect(firstRow().getByText(/Overdue \(6d\)/)).toBeTruthy());
    fireEvent.click(filter(/^Private 6$/));
    expect(screen.getByText(/Reopened · 2026-12-15/)).toBeTruthy();
  });
});
