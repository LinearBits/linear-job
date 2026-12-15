/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserRouter, Link, useLocation } from 'react-router-dom';
import {
  confirmLeaveUnsaved,
  guardUnsavedLinkClick,
  leaveJustConfirmed,
  useReportUnsavedEdits,
  useUnsavedNavigationGuard,
} from './useUnsavedEdits';

function Editor({ dirty }: { dirty: boolean }) {
  useReportUnsavedEdits(dirty);
  return null;
}

function stubConfirm(answer: boolean) {
  const confirm = vi.fn(() => answer);
  vi.stubGlobal('confirm', confirm);
  return confirm;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('unsaved edits guard', () => {
  it('only asks while a mounted editor is dirty', () => {
    const confirm = stubConfirm(false);
    const { rerender, unmount } = render(<Editor dirty={false} />);
    expect(confirmLeaveUnsaved()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();

    rerender(<Editor dirty />);
    expect(confirmLeaveUnsaved()).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);

    unmount();
    expect(confirmLeaveUnsaved()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('cancels a plain link click the user declines, and lets modified clicks through', () => {
    stubConfirm(false);
    const onClick = vi.fn((event: React.MouseEvent<HTMLAnchorElement>) => {
      guardUnsavedLinkClick(event);
      const preventedByGuard = event.defaultPrevented;
      event.preventDefault();
      return preventedByGuard;
    });
    render(
      <>
        <Editor dirty />
        <a href="/elsewhere" onClick={onClick}>
          Leave
        </a>
      </>,
    );
    const link = screen.getByRole('link', { name: 'Leave' });
    fireEvent.click(link);
    expect(onClick).toHaveLastReturnedWith(true);
    fireEvent.click(link, { metaKey: true });
    expect(onClick).toHaveLastReturnedWith(false);
  });
});

/** A Jobs view under the module's router guard, with links out and the address shown. */
function GuardedView({ dirty }: { dirty: boolean }) {
  useUnsavedNavigationGuard();
  useReportUnsavedEdits(dirty);
  const { pathname } = useLocation();
  return (
    <>
      <p data-testid="at">{pathname}</p>
      <Link to="/b">Header link</Link>
      <Link to="/c" onClick={guardUnsavedLinkClick}>
        Guarded link
      </Link>
      <a href="#notes">Jump to notes</a>
      <a
        href="/elsewhere"
        target="_blank"
        rel="noreferrer"
        onClick={(event) => event.preventDefault()}
      >
        New tab
      </a>
    </>
  );
}

/** What the browser does on Back: the address moves to the previous entry, then popstate. */
function pressBack(toPath: string, toIndex: number) {
  act(() => {
    const state = (window.history.state as Record<string, unknown> | null) ?? {};
    window.history.replaceState({ ...state, idx: toIndex }, '', toPath);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  });
}

describe('unsaved navigation guard (router level)', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('asks once before any link leaves the view, and stays when the user keeps the edits', () => {
    const confirm = stubConfirm(false);
    render(
      <BrowserRouter>
        <GuardedView dirty />
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Header link' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('at').textContent).toBe('/');

    // A jump within the page or a new tab loses nothing.
    fireEvent.click(screen.getByRole('link', { name: 'Jump to notes' }));
    fireEvent.click(screen.getByRole('link', { name: 'New tab' }));
    expect(confirm).toHaveBeenCalledTimes(1);

    // A link with its own guard is not asked about twice.
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('link', { name: 'Guarded link' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('at').textContent).toBe('/c');
    expect(leaveJustConfirmed()).toBe(true);
  });

  it('never asks while nothing is unsaved', () => {
    const confirm = stubConfirm(false);
    render(
      <BrowserRouter>
        <GuardedView dirty={false} />
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Header link' }));
    expect(screen.getByTestId('at').textContent).toBe('/b');
    pressBack('/', 0);
    expect(screen.getByTestId('at').textContent).toBe('/');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('holds browser Back on the view when the user keeps the edits, and follows it on yes', () => {
    const confirm = stubConfirm(true);
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    render(
      <BrowserRouter>
        <GuardedView dirty />
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Header link' }));
    expect(screen.getByTestId('at').textContent).toBe('/b');
    confirm.mockClear();

    confirm.mockReturnValue(false);
    pressBack('/', 0);
    expect(confirm).toHaveBeenCalledTimes(1);
    // The router never saw the traversal, and the address steps forward again.
    expect(screen.getByTestId('at').textContent).toBe('/b');
    expect(go).toHaveBeenCalledWith(1);

    // The browser's step forward lands back on /b; the router stays put.
    pressBack('/b', 1);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('at').textContent).toBe('/b');

    confirm.mockReturnValue(true);
    pressBack('/', 0);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('at').textContent).toBe('/');
  });
});
