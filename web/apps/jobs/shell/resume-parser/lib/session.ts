import { useSyncExternalStore } from 'react';
import type { ParsedResume, ParserResult } from './types';

/**
 * The résumé being worked on, kept in memory for this tab so the parser and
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

let session: ParserSession = EMPTY;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(next: Partial<ParserSession>): void {
  session = { ...session, ...next };
  for (const listener of listeners) listener();
}

export function getParserSession(): ParserSession {
  return session;
}

export function resetParserSession(): void {
  update(EMPTY);
}

/** Puts a fresh reading on screen, in place of whatever was there. */
export function openReading(sourceLabel: string, result: ParserResult): void {
  update({ ...EMPTY, sourceLabel, result, originalResult: result });
}

export function saveCorrections(resume: ParsedResume): void {
  update({
    corrections: resume,
    result: session.result ? { ...session.result, resume } : null,
  });
}

/** The Linear Jobs library now holds the corrections on screen, so starting over loses nothing. */
export function markCorrectionsKept(): void {
  update({ keptCorrections: session.corrections });
}

/** Corrections that exist only in this tab: a fresh start would discard them. */
export function hasUnkeptCorrections(current: ParserSession): boolean {
  return current.corrections !== null && current.corrections !== current.keptCorrections;
}

export function undoCorrections(): void {
  update({ corrections: null, result: session.originalResult });
}

export function useParserSession(): ParserSession {
  return useSyncExternalStore(subscribe, getParserSession, getParserSession);
}
