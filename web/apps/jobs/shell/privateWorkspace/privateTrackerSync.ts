import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { columns, readTracker, todayISO, value, type Sheet } from './TrackerBook';
import {
  applyTrackerChanges,
  clearTracker,
  DraftConflict,
  legacyDraft,
  restoreTracker,
  trackerChanges,
  type Change,
} from './TrackerDraft';
import {
  applicationsFromSheet,
  type PrivateApplication,
  type PrivateState,
} from './privateFollowUps';
import { readPrivateState, writePrivateState, type SyncedState } from './privateTrackerApi';
import { notifyPrivateChanges } from './privateTrackerEvents';
import { readFile } from './workspaceApi';
import type { WorkspaceFile } from './workspaceTypes';

export interface SyncedTracker {
  original: Sheet[];
  book: Sheet[];
  revision: number;
  applications: PrivateApplication[];
  legacyWarning?: boolean;
}

function toState(original: Sheet[], book: Sheet[], previous: PrivateApplication[]): PrivateState {
  const i = book.findIndex((s) => s.name === 'Applications');
  const applications = applicationsFromSheet(book[i]!, previous, todayISO());
  const changes = trackerChanges(original, book).filter(([sheet]) => sheet !== i);
  return { version: 1, applications, changes };
}

function toBook(original: Sheet[], state: PrivateState) {
  const i = original.findIndex((s) => s.name === 'Applications');
  const cols = columns(original[i]!);
  const changes: Change[] = [];
  for (const { row, cells } of state.applications) {
    for (const col of cols) {
      const text = cells[col] ?? '';
      if (text !== value(original[i]!.rows[row], col)) changes.push([i, row, col, text]);
    }
  }
  // Original metadata and inert links come only from the authenticated archive.
  if (state.changes.some(([sheet]) => sheet === i)) throw new Error('Invalid sheet edits');
  return applyTrackerChanges(original, [...state.changes, ...changes]);
}

async function source(file: WorkspaceFile, signal: AbortSignal) {
  const blob = await readFile(file, signal);
  signal.throwIfAborted();
  const book = await readTracker(await blob.arrayBuffer());
  signal.throwIfAborted();
  return book;
}

function checkSource(expected: WorkspaceFile, file: WorkspaceFile) {
  if (expected.id !== file.id || expected.sha256 !== file.sha256) throw new DraftConflict();
}

// First authorized visit seeds the application records and edits once. A
// simultaneous tab can win revision zero. Always read its result, never overwrite.
export async function loadPrivateState(
  profileId: string,
  signal: AbortSignal,
  tracker?: WorkspaceFile,
): Promise<SyncedState & { original?: Sheet[] }> {
  const current = await readPrivateState(profileId, signal);
  signal.throwIfAborted();
  const { file } = current;
  if (tracker) checkSource(tracker, file);
  if (current.state) return { ...current, state: current.state };
  const original = await source(file, signal);
  const { book, sealed } = await restoreTracker(file, original, signal);
  const state = toState(original, book, []);
  signal.throwIfAborted();
  if (legacyDraft(file) !== sealed) throw new DraftConflict();
  let revision: number;
  try {
    revision = await writePrivateState(profileId, { file, state, revision: 0 }, signal);
  } catch (error) {
    if (!(error instanceof ApiRequestError) || error.status !== 409) throw error;
    const winner = await readPrivateState(profileId, signal);
    checkSource(file, winner.file);
    if (!winner.state) throw new DraftConflict();
    return { ...winner, state: winner.state, original };
  }
  signal.throwIfAborted();
  if (sealed !== null) {
    try {
      clearTracker(file, sealed);
    } catch {
      // A later browser edit is still recoverable. Never erase it on retry.
    }
  }
  return { file, revision, state, original };
}

function toTracker(original: Sheet[], { file, state, revision }: SyncedState): SyncedTracker {
  let legacyWarning = false;
  try {
    legacyWarning = legacyDraft(file) !== null;
  } catch {
    // Once the server has a copy, browser storage is optional.
  }
  return {
    original,
    revision,
    book: toBook(original, state),
    applications: state.applications,
    legacyWarning,
  };
}

export async function loadSyncedTracker(
  file: WorkspaceFile,
  profileId: string,
  signal: AbortSignal,
): Promise<SyncedTracker> {
  const data = await loadPrivateState(profileId, signal, file);
  return toTracker(data.original ?? (await source(file, signal)), data);
}

export async function saveSyncedTracker(
  file: WorkspaceFile,
  profileId: string,
  previous: SyncedTracker,
  book: Sheet[],
  signal: AbortSignal,
  reset = false,
) {
  const state = toState(
    previous.original,
    reset ? previous.original : book,
    reset ? [] : previous.applications,
  );
  let revision: number;
  try {
    revision = await writePrivateState(
      profileId,
      { file, revision: previous.revision, state },
      signal,
    );
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 409) throw new DraftConflict();
    throw error;
  }
  signal.throwIfAborted();
  notifyPrivateChanges();
  return toTracker(previous.original, { file, revision, state });
}
