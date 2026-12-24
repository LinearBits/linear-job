/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState, type ReactNode } from 'react';
import { BrowserRouter, Link, useLocation } from 'react-router-dom';
import { installBackForwardGate } from '@/lib/navigation/backForwardGate';
import { AppConfirmDialogHost } from '@/shell/chrome/AppConfirmDialogHost';
import { PanelContext } from './panelContext';
import { useGuardedClose } from './useGuardedClose';
import {
  hasUnsavedEdits,
  leaveJustConfirmed,
  grantExit,
  leaveUnsaved,
  useReportUnsavedEdits,
  useUnsavedNavigationGuard,
} from './useUnsavedEdits';
import { useUnsavedGuard } from './useUnsavedGuard';

function Editor({ dirty }: { dirty: boolean }) {
  useReportUnsavedEdits(dirty);
  return null;
}

function GuardedPanel({
  dirty = false,
  onClose = () => {},
  children,
}: {
  dirty?: boolean;
  onClose?: () => void;
  children?: ReactNode;
}) {
  const panel = useGuardedClose(onClose, { dirty, discardBody: 'The panel is not saved.' });
  return (
    <PanelContext.Provider value={panel}>
      <button type="button" tabIndex={0} onClick={() => void panel.close()}>
        Close panel
      </button>
      {children}
    </PanelContext.Provider>
  );
}

function PanelForm({ dirty }: { dirty: boolean }) {
  useUnsavedGuard(dirty);
  return null;
}

/** Without the dialog host the question falls back to `window.confirm`. */
function stubConfirm(answer: boolean) {
  const confirm = vi.fn(() => answer);
  vi.stubGlobal('confirm', confirm);
  return confirm;
}

const settle = () => act(async () => {});

// The confirm dialog loads on first use, which can outlast a query's wait.
beforeAll(() => import('@linearbits/sdk/ui'));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('unsaved edits guard', () => {
  it('leaves at once while nothing is unsaved, and asks while an editor is dirty', async () => {
    const confirm = stubConfirm(false);
    const leave = vi.fn();
    const { rerender, unmount } = render(<Editor dirty={false} />);
    leaveUnsaved(leave);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();

    rerender(<Editor dirty />);
    expect(hasUnsavedEdits()).toBe(true);
    const stay = vi.fn();
    leaveUnsaved(leave, stay);
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(stay).toHaveBeenCalledTimes(1);
    expect(leave).toHaveBeenCalledTimes(1);

    unmount();
    expect(hasUnsavedEdits()).toBe(false);
  });

  it('refuses a second way out while the question is open', async () => {
    render(
      <>
        <Editor dirty />
        <AppConfirmDialogHost />
      </>,
    );
    const first = vi.fn();
    const second = vi.fn();
    const stay = vi.fn();
    act(() => {
      leaveUnsaved(first);
      leaveUnsaved(second, stay);
    });
    expect(stay).toHaveBeenCalledTimes(1);
    const question = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    fireEvent.click(within(question).getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(first).toHaveBeenCalledTimes(1));
    expect(second).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

const followed = vi.fn();

/** A Jobs view under the module's router guard, with links out and the address shown. */
function GuardedView({ dirty, menu = false }: { dirty: boolean; menu?: boolean }) {
  useUnsavedNavigationGuard();
  useReportUnsavedEdits(dirty);
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(menu);
  return (
    <>
      <p data-testid="at">{pathname}</p>
      <Link to="/jobs/b" onClick={followed}>
        <svg data-testid="icon" /> Header link
      </Link>
      <a href="#notes">Jump to notes</a>
      <a
        href="/jobs/new-tab"
        target="_blank"
        rel="noreferrer"
        onClick={(event) => event.preventDefault()}
      >
        New tab
      </a>
      {menuOpen ? <Link to="/jobs/menu">Menu link</Link> : null}
      <button type="button" tabIndex={0} onClick={() => setMenuOpen(false)}>
        Close menu
      </button>
    </>
  );
}

const at = () => screen.getByTestId('at').textContent;

/** What the browser does on Back: the address moves to the previous entry, then popstate. */
function pressBack(toPath: string, toIndex: number) {
  act(() => {
    const state = (window.history.state as Record<string, unknown> | null) ?? {};
    window.history.replaceState({ ...state, idx: toIndex }, '', toPath);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  });
}

function renderGuarded(dirty = true, menu = false, host = false) {
  return render(
    <BrowserRouter>
      <GuardedView dirty={dirty} menu={menu} />
      {host ? <AppConfirmDialogHost /> : null}
    </BrowserRouter>,
  );
}

describe('unsaved navigation guard (router level)', () => {
  let removeGate = () => {};
  beforeEach(() => {
    removeGate = installBackForwardGate();
    followed.mockClear();
    window.history.replaceState(null, '', '/jobs');
  });
  afterEach(() => removeGate());

  it('asks once before a link leaves the view, stays on no, and follows it on yes', async () => {
    const confirm = stubConfirm(false);
    renderGuarded();
    fireEvent.click(screen.getByRole('link', { name: 'Header link' }));
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(at()).toBe('/jobs');
    expect(followed).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    // The click lands on the icon inside the link, as it often does.
    fireEvent.click(screen.getByTestId('icon'));
    await waitFor(() => expect(at()).toBe('/jobs/b'));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(followed).toHaveBeenCalledTimes(1);
    expect(leaveJustConfirmed()).toBe(true);
  });

  it('lets modified clicks, jumps within the page and new tabs through', async () => {
    const confirm = stubConfirm(false);
    renderGuarded();
    const link = screen.getByRole('link', { name: 'Header link' });
    for (const modifier of [
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { button: 1 },
    ]) {
      fireEvent.click(link, modifier);
    }
    fireEvent.click(screen.getByRole('link', { name: 'Jump to notes' }));
    fireEvent.click(screen.getByRole('link', { name: 'New tab' }));
    await settle();
    expect(followed).toHaveBeenCalledTimes(4);
    expect(confirm).not.toHaveBeenCalled();
    expect(at()).toBe('/jobs');
  });

  it('asks in the app dialog and still follows a link whose menu closed meanwhile', async () => {
    renderGuarded(true, true, true);
    fireEvent.click(screen.getByRole('link', { name: 'Menu link' }));
    let question = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    fireEvent.click(within(question).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(at()).toBe('/jobs');

    fireEvent.click(screen.getByRole('link', { name: 'Menu link' }));
    question = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    fireEvent.click(screen.getByText('Close menu'));
    expect(screen.queryByText('Menu link')).toBeNull();
    fireEvent.click(within(question).getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(at()).toBe('/jobs/menu'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('never asks while nothing is unsaved', () => {
    const confirm = stubConfirm(false);
    renderGuarded(false);
    fireEvent.click(screen.getByRole('link', { name: 'Header link' }));
    expect(at()).toBe('/jobs/b');
    pressBack('/jobs', 0);
    expect(at()).toBe('/jobs');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('holds browser Back on the view when the user keeps the edits, and follows it on yes', async () => {
    const confirm = stubConfirm(true);
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    renderGuarded();
    fireEvent.click(screen.getByRole('link', { name: 'Header link' }));
    await waitFor(() => expect(at()).toBe('/jobs/b'));
    confirm.mockClear();

    confirm.mockReturnValue(false);
    pressBack('/jobs', 0);
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    // The router never saw the traversal, and the address steps forward again.
    expect(at()).toBe('/jobs/b');
    expect(go).toHaveBeenCalledWith(1);

    // The browser's step forward lands back on /jobs/b; the router stays put.
    pressBack('/jobs/b', 1);
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(at()).toBe('/jobs/b');

    confirm.mockReturnValue(true);
    pressBack('/jobs', 0);
    await waitFor(() => expect(at()).toBe('/jobs'));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('follows a step back that a panel already asked about, without a second question', async () => {
    const confirm = stubConfirm(true);
    window.history.replaceState({ idx: 1 }, '', '/jobs/b');
    renderGuarded();

    grantExit();
    pressBack('/jobs', 0);
    await waitFor(() => expect(at()).toBe('/jobs'));
    expect(confirm).not.toHaveBeenCalled();

    // The pass covers one exit only.
    leaveUnsaved(vi.fn());
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['unmounts', <GuardedPanel dirty />, null],
    ['stays mounted', <GuardedPanel dirty />, <GuardedPanel />],
    [
      'stays mounted without its form',
      <GuardedPanel>
        <PanelForm dirty />
      </GuardedPanel>,
      <GuardedPanel />,
    ],
  ])(
    'asks again when a panel closed without using its pass and %s',
    async (_name, open, closed) => {
      const confirm = stubConfirm(true);
      const { rerender } = render(open);
      fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
      await settle();
      expect(confirm).toHaveBeenCalledTimes(1);

      rerender(
        <>
          {closed}
          <Editor dirty />
        </>,
      );
      leaveUnsaved(vi.fn());
      expect(confirm).toHaveBeenCalledTimes(2);
    },
  );

  it('holds Back in place while a panel asks, without a second question', async () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    window.history.replaceState({ idx: 1 }, '', '/jobs/b');
    const onClose = vi.fn();
    render(
      <BrowserRouter>
        <GuardedView dirty={false} />
        <GuardedPanel dirty onClose={onClose} />
        <AppConfirmDialogHost />
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    const question = await screen.findByRole('alertdialog', { name: 'Discard changes?' });

    pressBack('/jobs', 0);
    expect(go).toHaveBeenCalledExactlyOnceWith(1);
    pressBack('/jobs/b', 1);
    expect(at()).toBe('/jobs/b');

    expect(question.textContent).toContain('The panel is not saved.');
    fireEvent.click(within(question).getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(at()).toBe('/jobs/b');
  });

  it('asks once for several Back presses and steps back the whole way on no', async () => {
    stubConfirm(true);
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    window.history.replaceState({ idx: 2 }, '', '/jobs/c');
    renderGuarded(true, false, true);

    pressBack('/jobs/b', 1);
    pressBack('/jobs', 0);
    const question = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
    expect(at()).toBe('/jobs/c');

    fireEvent.click(within(question).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(2));
    expect(at()).toBe('/jobs/c');
  });
});
