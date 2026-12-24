import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { onBackForward } from '@/lib/navigation/backForwardGate';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { confirmDiscard, isAskingToDiscard } from './confirmDiscard';

/**
 * Queries mounted editors for unsaved edits via a cancelable DOM event, and
 * tracks leave confirmations on the active AppRuntime. Zero module state.
 */
const QUERY_DIRTY_EVENT = 'linear-jobs:query-unsaved-edits';

interface UnsavedEditsState {
  leaveConfirmedAt: number;
  /** When one way out was agreed to and not yet taken; 0 when there is none. */
  exitGrantedAt: number;
}

const UNSAVED_EDITS_TOKEN = createRuntimeToken<UnsavedEditsState>('jobs/unsaved-edits');

function getState(runtime: AppRuntime): UnsavedEditsState {
  return runtime.get(UNSAVED_EDITS_TOKEN, (rt) => {
    const state: UnsavedEditsState = { leaveConfirmedAt: 0, exitGrantedAt: 0 };
    rt.onAccountReset(() => {
      state.leaveConfirmedAt = 0;
      state.exitGrantedAt = 0;
    });
    return state;
  });
}

/** True while a mounted editor holds unsaved edits. */
export function hasUnsavedEdits(): boolean {
  if (typeof window === 'undefined' || typeof Event !== 'function') return false;
  const event = new Event(QUERY_DIRTY_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * Registers unsaved edits while `dirty`, so an in-page view switch, any link
 * that leaves the view, and the browser's Back/Forward ask before unmounting
 * them (see {@link useUnsavedNavigationGuard}). `useUnsavedGuard` adds the
 * reload and tab-close prompt; most editors want that one.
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

/**
 * Runs `leave` now while nothing is unsaved, or once the user agrees to discard
 * the edits; `stay` runs when they keep them, and at once for a second way out
 * while a "Discard changes?" question is open.
 */
export function leaveUnsaved(
  leave: () => void,
  stay?: () => void,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  if (!hasUnsavedEdits() || takeGrantedExit(runtime)) {
    leave();
    return;
  }
  if (isAskingToDiscard(runtime)) {
    stay?.();
    return;
  }
  void confirmDiscard('You have unsaved changes. Leave this view and discard them?', runtime).then(
    (agreed) => {
      if (!agreed) {
        stay?.();
        return;
      }
      getState(runtime).leaveConfirmedAt = Date.now();
      grantExit(runtime);
      leave();
    },
  );
}

/**
 * Lets the next way out through without a question: the user just agreed to
 * discard, but the form stays mounted and dirty until the step back lands.
 * One exit uses it up; the result takes it back when the form has gone.
 */
export function grantExit(runtime: AppRuntime = currentAppRuntime()): () => void {
  const state = getState(runtime);
  state.exitGrantedAt = Date.now();
  return () => {
    state.exitGrantedAt = 0;
  };
}

function takeGrantedExit(runtime: AppRuntime): boolean {
  const state = getState(runtime);
  const granted = Date.now() - state.exitGrantedAt < 1000;
  state.exitGrantedAt = 0;
  return granted;
}

/**
 * True just after the user agreed to discard their edits, so a page unload
 * that follows the confirmed link does not ask a second time.
 */
export function leaveJustConfirmed(
  now = Date.now(),
  runtime: AppRuntime = currentAppRuntime(),
): boolean {
  return now - getState(runtime).leaveConfirmedAt < 2000;
}

/** Same address (path and query): a hash jump or a link to the open view loses nothing. */
function staysOnView(href: string): boolean {
  const target = new URL(href, window.location.href);
  return target.pathname + target.search === window.location.pathname + window.location.search;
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
 * a data router), so it guards the two ways a view unmounts under an editor.
 * The question is a dialog, so each way is stopped first and done again on yes:
 *
 * - **Links** — header, footer, drawer, menus or in-page: a capture-phase click
 *   listener stops any plain click that leaves the current address, and clicks
 *   the same element again when the user agrees.
 * - **Back/Forward** — the app's Back/Forward gate runs ahead of the router and
 *   hides the traversal from it. On yes the router is told about
 *   the address the browser is on; on no the address bar steps back to where
 *   the user stayed.
 *
 * Both ask the same question as {@link leaveUnsaved}, and do nothing while no
 * editor is dirty.
 */
export function useUnsavedNavigationGuard(): void {
  const runtime = useAppRuntime();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const location = useLocation();
  const lastIndex = useRef<number | null>(null);
  // With the page change itself, so a Back pressed right after it is still asked about.
  useLayoutEffect(() => {
    lastIndex.current = historyIndex();
    // The way out that was agreed to has been taken.
    getState(runtime).exitGrantedAt = 0;
  }, [location, runtime]);

  useEffect(() => {
    let replaying = false;
    const onClick = (event: globalThis.MouseEvent) => {
      if (replaying || !hasUnsavedEdits()) return;
      const anchor = followedLink(event);
      if (!anchor || staysOnView(anchor.href)) return;
      // Links inside JobsSettingsWorkspace are guarded by its own in-app ConfirmDialog.
      if (anchor.closest('[data-jobs-settings-workspace="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const target = event.target as Element;
      const { href } = anchor;
      const follow = () => {
        if (target.isConnected) {
          replaying = true;
          target.dispatchEvent(new globalThis.MouseEvent('click', event));
          replaying = false;
          return;
        }
        // The menu that held the link closed under the question.
        const url = new URL(href);
        if (/^\/jobs(\/|$)/.test(url.pathname)) {
          void navigateRef.current(url.pathname + url.search + url.hash);
        } else window.location.assign(href);
      };
      leaveUnsaved(follow, undefined, runtime);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [runtime]);

  useEffect(() => {
    let asking = false;
    let passing = false;
    let reverting = false;
    return onBackForward(() => {
      if (passing) return false;
      const next = historyIndex();
      const previous = lastIndex.current;
      if (reverting) {
        reverting = false;
        // The step back to where the user stayed: the router never left it.
        if (next === previous) return true;
      }
      if (!asking) {
        if (!hasUnsavedEdits() || previous === null || next === null || next === previous) {
          return false;
        }
        if (takeGrantedExit(runtime)) return false;
        asking = true;
        leaveUnsaved(
          () => {
            asking = false;
            passing = true;
            window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
            passing = false;
          },
          () => {
            asking = false;
            const now = historyIndex();
            if (now === null || now === previous) return;
            reverting = true;
            window.history.go(previous - now);
          },
          runtime,
        );
      }
      return true;
    });
  }, [runtime]);
}
