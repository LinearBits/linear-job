import { useEffect, useRef, useSyncExternalStore } from 'react';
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
const listeners = new Set<() => void>();

function read(): ActiveRole | null {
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

let current: ActiveRole | null = typeof window === 'undefined' ? null : read();

export function getActiveRole(): ActiveRole | null {
  return current;
}

/** The role id API calls send, or undefined for the main search. */
export function activeRoleId(): string | undefined {
  return current?.id;
}

export function setActiveRole(role: ActiveRole | null): void {
  if (role?.id === current?.id && role?.name === current?.name) return;
  current = role;
  try {
    if (role) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(role));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
  for (const listener of listeners) listener();
}

// The sign-out sweep removes the stored role; the next visitor starts in the main search.
onAccountStateCleared(() => setActiveRole(null));

/**
 * An editor with unsaved edits for the active role. Given the role asked for,
 * it returns true to hold the switch while it asks the candidate first, and
 * then calls `setActiveRole` itself (or keeps the role, on Cancel).
 */
export type RoleSwitchHold = (next: ActiveRole | null) => boolean;

const holds = new Set<RoleSwitchHold>();

/**
 * A switch the candidate asked for (the role menu, a role just added). Returns
 * false when an editor holds it to ask about unsaved edits first. Forced
 * switches (a removed role) call `setActiveRole` directly.
 */
export function requestActiveRole(role: ActiveRole | null): boolean {
  if (role?.id !== current?.id) {
    for (const hold of holds) if (hold(role)) return false;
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
    const entry: RoleSwitchHold = (next) => holdRef.current?.(next) ?? false;
    holds.add(entry);
    return () => {
      holds.delete(entry);
    };
  }, [holding]);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useActiveRole(): ActiveRole | null {
  return useSyncExternalStore(subscribe, getActiveRole, () => null);
}

/** Appends `roleId` to a path when a role other than the main search is active. */
export function withRoleQuery(path: string): string {
  const id = activeRoleId();
  if (!id) return path;
  return `${path}${path.includes('?') ? '&' : '?'}roleId=${encodeURIComponent(id)}`;
}
