import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { onAccountStateCleared } from '@/lib/session/accountStateCleared';

/**
 * The role search the candidate is working in. Null is the main search. Kept
 * in this tab's storage with its name, so the sidebar can label it without a
 * request; API calls read the id to scope preferences and the review deck.
 */
export interface ActiveRole {
  id: string;
  name: string;
}

const STORAGE_KEY = 'jobs.activeRole';
const REQUEST_EVENT = 'linear-jobs:request-active-role';

function readStored(): ActiveRole | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveRole>;
    return typeof parsed.id === 'string' && typeof parsed.name === 'string'
      ? { id: parsed.id, name: parsed.name }
      : null;
  } catch {
    return null;
  }
}

interface ActiveRoleState {
  current: ActiveRole | null;
  listeners: Set<() => void>;
}

const ACTIVE_ROLE_TOKEN = createRuntimeToken<ActiveRoleState>('jobs/active-role');

/** The tab's own role: another tab's switch must not reload a form being edited here. */
function getState(runtime: AppRuntime = currentAppRuntime()): ActiveRoleState {
  return runtime.get(ACTIVE_ROLE_TOKEN, (rt) => {
    const state: ActiveRoleState = { current: readStored(), listeners: new Set() };
    rt.onAccountReset(() => {
      state.current = null;
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Storage blocked: clear in-memory state only.
      }
      for (const listener of [...state.listeners]) listener();
    });
    return state;
  });
}

export function getActiveRole(): ActiveRole | null {
  return getState().current;
}

/** The role id API calls send, or undefined for the main search. */
export function activeRoleId(): string | undefined {
  return getActiveRole()?.id;
}

export function setActiveRole(role: ActiveRole | null): void {
  const state = getState();
  if (role?.id === state.current?.id && role?.name === state.current?.name) return;
  state.current = role;
  try {
    if (role) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(role));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
  for (const listener of [...state.listeners]) listener();
}

// The sign-out sweep removes the stored role; the next visitor starts in the main search.
onAccountStateCleared(() => setActiveRole(null));

/**
 * An editor with unsaved edits for the active role. Given the role asked for,
 * it returns true to hold the switch while it asks the candidate first, and
 * then calls `setActiveRole` itself (or keeps the role, on Cancel).
 */
export type RoleSwitchHold = (next: ActiveRole | null) => boolean;

/**
 * A switch the candidate asked for (the role menu, a role just added). Returns
 * false when an editor holds it to ask about unsaved edits first. Forced
 * switches (a removed role) call `setActiveRole` directly.
 */
export function requestActiveRole(role: ActiveRole | null): boolean {
  const prev = getActiveRole();
  if (role?.id !== prev?.id && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    const event = new CustomEvent<ActiveRole | null>(REQUEST_EVENT, {
      cancelable: true,
      detail: role,
    });
    window.dispatchEvent(event);
    if (event.defaultPrevented) return false;
  }
  setActiveRole(role);
  return true;
}

/** While `hold` is set, role switches the candidate asks for go through it first. */
export function useRoleSwitchHold(hold: RoleSwitchHold | null): void {
  const holdRef = useRef(hold);
  useEffect(() => {
    holdRef.current = hold;
  });
  const holding = hold !== null;
  useEffect(() => {
    if (!holding) return;
    const onRequest = (event: Event) => {
      const next = (event as CustomEvent<ActiveRole | null>).detail;
      if (holdRef.current?.(next)) event.preventDefault();
    };
    window.addEventListener(REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(REQUEST_EVENT, onRequest);
  }, [holding]);
}

export function useActiveRole(): ActiveRole | null {
  const state = getState(useAppRuntime());
  const subscribe = useCallback(
    (listener: () => void) => {
      state.listeners.add(listener);
      return () => {
        state.listeners.delete(listener);
      };
    },
    [state],
  );
  return useSyncExternalStore(
    subscribe,
    () => state.current,
    () => null,
  );
}

/** Appends `roleId` to a path when a role other than the main search is active. */
export function withRoleQuery(path: string): string {
  const id = activeRoleId();
  if (!id) return path;
  return `${path}${path.includes('?') ? '&' : '?'}roleId=${encodeURIComponent(id)}`;
}
