// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppConfirmDialogHost } from '@/shell/chrome/AppConfirmDialogHost';
import { hasUnsavedEdits, leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { PipelineDialog, PipelineDialogCancel } from './PipelineDialog';
import { SideSheet, SideSheetCancel } from './SideSheet';

// The confirm dialog loads on first use, which can outlast a query's wait.
beforeAll(() => import('@linearbits/sdk/ui'));
afterEach(cleanup);

it('associates the company and location with a job sheet that has a logo', () => {
  render(
    <SideSheet
      title="Staff Engineer"
      subtitle="Acme · Remote"
      leading={<span aria-hidden>A</span>}
      onClose={vi.fn()}
    >
      Role details
    </SideSheet>,
  );
  const sheet = screen.getByRole('dialog', { name: 'Staff Engineer' });
  expect(document.getElementById(sheet.getAttribute('aria-describedby')!)?.textContent).toBe(
    'Acme · Remote',
  );
});

const reload = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
const question = () => screen.findByRole('alertdialog', { name: 'Discard changes?' });
const settle = () => act(async () => {});

const PANELS = [
  ['SideSheet', SideSheet, SideSheetCancel],
  ['PipelineDialog', PipelineDialog, PipelineDialogCancel],
] as const;

describe.each(PANELS)('%s that holds a form', (_name, Panel, Cancel) => {
  function open(props: { dirty?: boolean; busy?: boolean; discardBody?: string } = {}) {
    const onClose = vi.fn();
    render(
      <>
        <Panel title="Edit contact" onClose={onClose} {...props}>
          <input aria-label="Name" />
          <Cancel />
        </Panel>
        <AppConfirmDialogHost />
      </>,
    );
    const panel = screen.getByRole('dialog', { name: 'Edit contact' });
    return { onClose, panel };
  }

  const WAYS: [string, (panel: HTMLElement) => void][] = [
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    [
      'the backdrop',
      () =>
        fireEvent.click(
          document.querySelector(
            '.jobs-dialog-backdrop, [data-slot="sectioned-dialog-overlay"] > button[aria-label="Close dialog"]',
          )!,
        ),
    ],
    [
      'the close icon',
      (panel) => fireEvent.click(within(panel).getByRole('button', { name: 'Close' })),
    ],
    ['Cancel', (panel) => fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }))],
  ];

  it.each(WAYS)('closes at once with %s while nothing changed', async (_way, leave) => {
    const { onClose, panel } = open();
    leave(panel);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each(WAYS)('asks once before %s drops the edits', async (way, leave) => {
    const { onClose, panel } = open({ dirty: true, discardBody: 'This contact is not saved.' });
    leave(panel);
    // A second Escape answers the question instead.
    if (way !== 'Escape') leave(panel);
    const first = await question();
    expect(first.textContent).toContain('This contact is not saved.');
    fireEvent.click(within(first).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();

    leave(panel);
    fireEvent.click(within(await question()).getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each(WAYS)('stays open for %s while a save runs', async (_way, leave) => {
    const { onClose, panel } = open({ dirty: true, busy: true });
    leave(panel);
    await settle();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(panel).getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(
      true,
    );
  });

  it('guards links and a reload only while there are edits', () => {
    open();
    expect(hasUnsavedEdits()).toBe(false);
    expect(reload()).toBe(false);
    cleanup();
    open({ dirty: true });
    expect(hasUnsavedEdits()).toBe(true);
    expect(reload()).toBe(true);
  });

  it('asks for a form inside that guards itself, and runs onCancel in place of closing', async () => {
    function InnerForm({ dirty }: { dirty: boolean }) {
      useUnsavedGuard(dirty);
      return null;
    }
    const onClose = vi.fn();
    const onCancel = vi.fn();
    const view = (dirty: boolean) => (
      <>
        <Panel title="Edit contact" onClose={onClose}>
          <InnerForm dirty={dirty} />
          <Cancel onCancel={onCancel}>Stop editing</Cancel>
        </Panel>
        <AppConfirmDialogHost />
      </>
    );
    const { rerender } = render(view(true));
    fireEvent.click(screen.getByRole('button', { name: 'Stop editing' }));
    fireEvent.click(within(await question()).getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1));

    rerender(view(false));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});

it('asks once when closing a dirty sheet also leaves the page', async () => {
  const left = vi.fn();
  render(
    <>
      <SideSheet title="Edit contact" dirty onClose={() => leaveUnsaved(left)}>
        <SideSheetCancel />
      </SideSheet>
      <AppConfirmDialogHost />
    </>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(within(await question()).getByRole('button', { name: /Discard/ }));
  await waitFor(() => expect(left).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('alertdialog')).toBeNull();
});
