import { useEffect, useRef, type MouseEvent } from 'react';
import { useLocation } from 'react-router-dom';

/** Mounted editors holding unsaved edits. */
const dirtySources = new Set<symbol>();

/** Clicks whose leave the user already agreed to, so a second guard does not ask again. */
const confirmedClicks = new WeakSet<Event>();

/** When the user last agreed to discard edits (ms since epoch). */
let leaveConfirmedAt = 0;

/**
 * Registers unsaved edits while `dirty`, so an in-page view switch, any link
 * that leaves the view, and the browser's Back/Forward ask before unmounting
 * them (see {@link useUnsavedNavigationGuard}). A reload or tab close still
 * needs the editor's own `beforeunload` handler.
 */
export function useReportUnsavedEdits(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const source = Symbol('unsaved-edits');
    dirtySources.add(source);
    return () => {
      dirtySources.delete(source);
    };
  }, [dirty]);
}

/** True when nothing is unsaved, or the user agrees to discard it. */
export function confirmLeaveUnsaved(): boolean {
  if (dirtySources.size === 0) return true;
  const leave = window.confirm('You have unsaved changes. Leave this view and discard them?');
  if (leave) leaveConfirmedAt = Date.now();
  return leave;
}

/**
 * True just after the user agreed to discard their edits, so a page unload
 * that follows the confirmed link does not ask a second time.
 */
export function leaveJustConfirmed(now = Date.now()): boolean {
  return now - leaveConfirmedAt < 2000;
}

/** Same address (path and query): a hash jump or a link to the open view loses nothing. */
function staysOnView(href: string): boolean {
  const target = new URL(href, window.location.href);
  return target.pathname + target.search === window.location.pathname + window.location.search;
}

/**
 * A link's `onClick` guard: a plain click that would leave the current address
 * asks first, and is cancelled when the user keeps their edits. Modified clicks
 * (a new tab) and links to the current address lose nothing and pass through.
 */
export function guardUnsavedLinkClick(event: MouseEvent<HTMLAnchorElement>): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  // The page-wide guard already asked about this click.
  if (confirmedClicks.has(event.nativeEvent)) return;
  const href = event.currentTarget.getAttribute('href');
  if (href && staysOnView(href)) return;
  if (!confirmLeaveUnsaved()) event.preventDefault();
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
  const location = useLocation();
  const lastIndex = useRef<number | null>(null);
  useEffect(() => {
    lastIndex.current = historyIndex();
  }, [location]);

  useEffect(() => {
    const onClick = (event: globalThis.MouseEvent) => {
      if (dirtySources.size === 0) return;
      const anchor = followedLink(event);
      if (!anchor || staysOnView(anchor.href)) return;
      // Links inside JobsSettingsWorkspace are guarded by its own in-app ConfirmDialog.
      if (anchor.closest('[data-jobs-settings-workspace="true"]')) return;
      if (confirmLeaveUnsaved()) confirmedClicks.add(event);
      else event.preventDefault();
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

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
      if (dirtySources.size === 0 || previous === null || next === null || next === previous) {
        return;
      }
      if (confirmLeaveUnsaved()) return;
      event.stopImmediatePropagation();
      reverting = true;
      window.history.go(previous - next);
    };
    window.addEventListener('popstate', onPopState, true);
    return () => window.removeEventListener('popstate', onPopState, true);
  }, []);
}
