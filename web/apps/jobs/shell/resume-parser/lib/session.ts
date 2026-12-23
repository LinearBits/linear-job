import { useCallback, useSyncExternalStore } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { currentAccountSession } from '@/lib/session/accountSession';
import type { ParsedResume, ParserResult } from './types';

/**
 * The résumé being worked on, kept in memory per runtime so the parser and
 * the template gallery share it. Nothing is persisted: closing the tab clears
 * it.
 */
export interface ParserSession {
  readonly sourceLabel: string;
  /** The reading on screen, with the user's corrections applied. */
  readonly result: ParserResult | null;
  /** The reading as it arrived, for "Undo edits". */
  readonly originalResult: ParserResult | null;
  readonly corrections: ParsedResume | null;
  /** Corrections already kept in the Linear Jobs library. */
  readonly keptCorrections: ParsedResume | null;
}

const EMPTY: ParserSession = {
  sourceLabel: '',
  result: null,
  originalResult: null,
  corrections: null,
  keptCorrections: null,
};

interface ParserSessionStore {
  session: ParserSession;
  listeners: Set<() => void>;
}

const PARSER_SESSION_TOKEN = createRuntimeToken<ParserSessionStore>('jobs/resume-parser-session');

function getStore(runtime: AppRuntime): ParserSessionStore {
  return runtime.get(PARSER_SESSION_TOKEN, (rt) => {
    const store: ParserSessionStore = { session: EMPTY, listeners: new Set() };
    let departures = currentAccountSession().departureCount;
    // A visitor who signs in to keep the résumé keeps it; only a departing account's is dropped.
    rt.onAccountReset(() => {
      const { departureCount } = currentAccountSession();
      if (departureCount === departures) return;
      departures = departureCount;
      store.session = EMPTY;
      for (const listener of store.listeners) listener();
    });
    return store;
  });
}

function update(runtime: AppRuntime, next: Partial<ParserSession>): void {
  const store = getStore(runtime);
  store.session = { ...store.session, ...next };
  for (const listener of store.listeners) listener();
}

export function getParserSession(runtime: AppRuntime): ParserSession {
  return getStore(runtime).session;
}

export function resetParserSession(runtime: AppRuntime): void {
  update(runtime, EMPTY);
}

/** Puts a fresh reading on screen, in place of whatever was there. */
export function openReading(runtime: AppRuntime, sourceLabel: string, result: ParserResult): void {
  update(runtime, { ...EMPTY, sourceLabel, result, originalResult: result });
}

export function saveCorrections(runtime: AppRuntime, resume: ParsedResume): void {
  const current = getStore(runtime).session;
  update(runtime, {
    corrections: resume,
    result: current.result ? { ...current.result, resume } : null,
  });
}

/** The Linear Jobs library now holds the corrections on screen, so starting over loses nothing. */
export function markCorrectionsKept(runtime: AppRuntime): void {
  const current = getStore(runtime).session;
  update(runtime, { keptCorrections: current.corrections });
}

/** Corrections that exist only in this tab: a fresh start would discard them. */
export function hasUnkeptCorrections(current: ParserSession): boolean {
  return current.corrections !== null && current.corrections !== current.keptCorrections;
}

export function undoCorrections(runtime: AppRuntime): void {
  const current = getStore(runtime).session;
  update(runtime, { corrections: null, result: current.originalResult });
}

export function useParserSession(): ParserSession {
  const runtime = useAppRuntime();
  const store = getStore(runtime);
  const subscribe = useCallback(
    (listener: () => void) => {
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
    [store],
  );
  return useSyncExternalStore(
    subscribe,
    () => store.session,
    () => EMPTY,
  );
}
