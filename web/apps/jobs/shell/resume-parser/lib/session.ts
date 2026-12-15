import { useSyncExternalStore } from 'react';
import type { ExtractResponse, ParsedResume, ParserResult } from './types';

/**
 * The résumé being worked on, kept in memory for this tab so the parser and
 * the template gallery share it. Nothing is persisted: closing the tab clears
 * it, as the standalone tool did.
 */
export interface ParserSession {
  readonly resumeText: string;
  readonly sourceLabel: string;
  readonly sourceFile: ExtractResponse | null;
  /** The analysis on screen, with the user's corrections applied. */
  readonly result: ParserResult | null;
  /** The model's own output, for "Undo edits". */
  readonly originalResult: ParserResult | null;
  /** Corrections that survive switching models. */
  readonly corrections: ParsedResume | null;
  /** Corrections already kept in the Linear Jobs library (loaded from or saved there). */
  readonly keptCorrections: ParsedResume | null;
}

const EMPTY: ParserSession = {
  resumeText: '',
  sourceLabel: '',
  sourceFile: null,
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

export function getParserSession(): ParserSession {
  return session;
}

export function updateParserSession(
  next: Partial<ParserSession> | ((current: ParserSession) => Partial<ParserSession>),
): void {
  session = { ...session, ...(typeof next === 'function' ? next(session) : next) };
  for (const listener of listeners) listener();
}

export function resetParserSession(): void {
  session = EMPTY;
  for (const listener of listeners) listener();
}

/** A fresh analysis, keeping any corrections the user already made. */
export function applyAnalysis(result: ParserResult): void {
  updateParserSession((current) => ({
    originalResult: result,
    result: current.corrections ? { ...result, resume: current.corrections } : result,
  }));
}

export function saveCorrections(resume: ParsedResume): void {
  updateParserSession((current) => ({
    corrections: resume,
    result: current.result ? { ...current.result, resume } : current.result,
  }));
}

/** The Linear Jobs library now holds the corrections on screen, so starting over loses nothing. */
export function markCorrectionsKept(): void {
  updateParserSession((current) => ({ keptCorrections: current.corrections }));
}

/** Corrections that exist only in this tab: a fresh start would discard them. */
export function hasUnkeptCorrections(current: ParserSession): boolean {
  return current.corrections !== null && current.corrections !== current.keptCorrections;
}

export function undoCorrections(): void {
  updateParserSession((current) => ({
    corrections: null,
    result: current.originalResult,
  }));
}

export function useParserSession(): ParserSession {
  return useSyncExternalStore(subscribe, getParserSession, getParserSession);
}
