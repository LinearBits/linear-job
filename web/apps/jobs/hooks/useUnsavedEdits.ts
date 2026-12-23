import { useEffect, useRef, type MouseEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';

/**
 * Queries mounted editors for unsaved edits via a cancelable DOM event, and
 * tracks leave confirmations on the active AppRuntime. Zero module state.
 */
const QUERY_DIRTY_EVENT = 'linear-jobs:query-unsaved-edits';
const QUERY_LEAVE_CONFIRMED_EVENT = 'linear-jobs:query-unsaved-leave-confirmed';
const QUERY_CLICK_CONFIRMED_EVENT = 'linear-jobs:query-unsaved-click-confirmed';
const LEAVE_CONFIRMED_EVENT = 'linear-jobs:unsaved-leave-confirmed';

interface UnsavedEditsState {
  confirmedClicks: WeakSet<Event>;
  leaveConfirmedAt: number;
}

const UNSAVED_EDITS_TOKEN = createRuntimeToken<UnsavedEditsState>('jobs/unsaved-edits');

function getState(runtime: AppRuntime): UnsavedEditsState {
  return runtime.get(UNSAVED_EDITS_TOKEN, (rt) => {
    const state: UnsavedEditsState = {
      confirmedClicks: new WeakSet(),
      leaveConfirmedAt: 0,
    };
    rt.onAccountReset(() => {
      state.confirmedClicks = new WeakSet();
      state.leaveConfirmedAt = 0;
    });
    return state;
  });
}

function hasUnsavedEdits(): boolean {
  if (typeof window === 'undefined' || typeof Event !== 'function') return false;
  const event = new Event(QUERY_DIRTY_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * Registers unsaved edits while `dirty`, so an in-page view switch, any link
 * that leaves the view, and the browser's Back/Forward ask before unmounting
 * them (see {@link useUnsavedNavigationGuard}). A reload or tab close still
 * needs the editor's own `beforeunload` handler.
 */
export function useReportUnsavedEdits(dirty: boolean): void {
  useEffect(() => {
    if (!dirty || typeof window === 'undefined') return;
    const onQuery = (event: Event) => {
      event.preventDefault();
    };
    window.addEventListener(QUERY_DIRTY_EVENT, onQuery);
    return () => {
      window.removeEventListener(QUERY_DIRTY_EVENT, onQuery);
    };
  }, [dirty]);
}

/** True when nothing is unsaved, or the user agrees to discard it. */
export function confirmLeaveUnsaved(runtime: AppRuntime = currentAppRuntime()): boolean {
  if (!hasUnsavedEdits()) return true;
  const leave = window.confirm('You have unsaved changes. Leave this view and discard them?');
  if (leave) {
    const now = Date.now();
    if (runtime) getState(runtime).leaveConfirmedAt = now;
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent<number>(LEAVE_CONFIRMED_EVENT, { detail: now }));
    }
  }
  return leave;
}

/**
 * True just after the user agreed to discard their edits, so a page unload
 * that follows the confirmed link does not ask a second time.
 */
export function leaveJustConfirmed(
  now = Date.now(),
  runtime: AppRuntime = currentAppRuntime(),
): boolean {
  if (runtime) return now - getState(runtime).leaveConfirmedAt < 2000;
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return false;
  const event = new CustomEvent<number>(QUERY_LEAVE_CONFIRMED_EVENT, {
    cancelable: true,
    detail: now,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Same address (path and query): a hash jump or a link to the open view loses nothing. */
function staysOnView(href: string): boolean {
  const target = new URL(href, window.location.href);
  return target.pathname + target.search === window.location.pathname + window.location.search;
}

function wasClickConfirmed(nativeEvent: Event, runtime: AppRuntime = currentAppRuntime()): boolean {
  if (runtime) return getState(runtime).confirmedClicks.has(nativeEvent);
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return false;
  const event = new CustomEvent<Event>(QUERY_CLICK_CONFIRMED_EVENT, {
    cancelable: true,
    detail: nativeEvent,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * A link's `onClick` guard: a plain click that would leave the current address
 * asks first, and is cancelled when the user keeps their edits. Modified clicks
 * (a new tab) and links to the current address lose nothing and pass through.
 */
export function guardUnsavedLinkClick(
  event: MouseEvent<HTMLAnchorElement>,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  // The page-wide guard already asked about this click.
  if (wasClickConfirmed(event.nativeEvent, runtime)) return;
  const href = event.currentTarget.getAttribute('href');
  if (href && staysOnView(href)) return;
  if (!confirmLeaveUnsaved(runtime)) event.preventDefault();
}

/**
 * The anchor a click would follow inside this tab and on this site, or null
 * (a new tab, a download, another site, or not a link at all).
 */
function followedLink(event: globalThis.MouseEvent): HTMLAnchorElement | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target;
  const anchor = target instanceof Element ? target.closest('a[href]') : null;
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if ((anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return null;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin || !/^https?:$/.test(url.protocol)) return null;
  return anchor;
}

/** The history index `BrowserRouter` stores on each entry; null outside it. */
function historyIndex(): number | null {
  const idx: unknown = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === 'number' ? idx : null;
}

/**
 * The Jobs module's router-level unsaved-edits guard, mounted once by the
 * layout. Jobs runs a plain `BrowserRouter` (react-router's `useBlocker` needs
 * a data router), so it guards the two ways a view unmounts under an editor:
 *
 * - **Links** — header, footer, drawer, menus or in-page: a capture-phase click
 *   listener asks before any plain click that leaves the current address, and
 *   cancels the click when the user keeps their edits.
 * - **Back/Forward** — a capture-phase `popstate` listener runs ahead of the
 *   router's; when the user keeps their edits it hides the traversal from the
 *   router and steps the address bar back to where it was.
 *
 * Both ask with the same plain confirm as {@link confirmLeaveUnsaved}, and do
 * nothing while no editor is dirty.
 */
export function useUnsavedNavigationGuard(): void {
  const runtime = useAppRuntime();
  const state = getState(runtime);
  const location = useLocation();
  const lastIndex = useRef<number | null>(null);
  useEffect(() => {
    lastIndex.current = historyIndex();
  }, [location]);

  useEffect(() => {
    const onConfirmed = (event: Event) => {
      const ts = (event as CustomEvent<number>).detail;
      if (typeof ts === 'number') state.leaveConfirmedAt = ts;
    };
    const onQueryLeaveConfirmed = (event: Event) => {
      const now = (event as CustomEvent<number>).detail;
      if (typeof now === 'number' && now - state.leaveConfirmedAt < 2000) {
        event.preventDefault();
      }
    };
    const onQueryClickConfirmed = (event: Event) => {
      const nativeEvent = (event as CustomEvent<Event>).detail;
      if (nativeEvent && state.confirmedClicks.has(nativeEvent)) {
        event.preventDefault();
      }
    };
    window.addEventListener(LEAVE_CONFIRMED_EVENT, onConfirmed);
    window.addEventListener(QUERY_LEAVE_CONFIRMED_EVENT, onQueryLeaveConfirmed);
    window.addEventListener(QUERY_CLICK_CONFIRMED_EVENT, onQueryClickConfirmed);
    return () => {
      window.removeEventListener(LEAVE_CONFIRMED_EVENT, onConfirmed);
      window.removeEventListener(QUERY_LEAVE_CONFIRMED_EVENT, onQueryLeaveConfirmed);
      window.removeEventListener(QUERY_CLICK_CONFIRMED_EVENT, onQueryClickConfirmed);
    };
  }, [state]);

  useEffect(() => {
    const onClick = (event: globalThis.MouseEvent) => {
      if (!hasUnsavedEdits()) return;
      const anchor = followedLink(event);
      if (!anchor || staysOnView(anchor.href)) return;
      // Links inside JobsSettingsWorkspace are guarded by its own in-app ConfirmDialog.
      if (anchor.closest('[data-jobs-settings-workspace="true"]')) return;
      if (confirmLeaveUnsaved(runtime)) state.confirmedClicks.add(event);
      else event.preventDefault();
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [runtime, state]);

  useEffect(() => {
    let reverting = false;
    const onPopState = (event: PopStateEvent) => {
      const next = historyIndex();
      const previous = lastIndex.current;
      if (reverting) {
        reverting = false;
        // The step back to where the user stayed: the router never left it.
        if (next === previous) {
          event.stopImmediatePropagation();
          return;
        }
      }
      if (!hasUnsavedEdits() || previous === null || next === null || next === previous) {
        return;
      }
      if (confirmLeaveUnsaved(runtime)) return;
      event.stopImmediatePropagation();
      reverting = true;
      window.history.go(previous - next);
    };
    window.addEventListener('popstate', onPopState, true);
    return () => window.removeEventListener('popstate', onPopState, true);
  }, [runtime]);
}
