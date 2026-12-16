import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { columns, entries, payInputInvalid, value, type Cell, type Sheet } from './TrackerBook';
import { openTracker, sealTracker } from './workspaceApi';
import type { WorkspaceFile } from './workspaceTypes';

type Change = [sheet: number, row: number, column: string, text: string];

export function editedCell(original: Cell | undefined, text: string): Cell {
  if (original?.text === text) return original;
  const href = text.startsWith('https://') ? text : text && original?.href;
  return { text, ...(href ? { href } : {}) };
}

function editable(sheet: Sheet, row: number, col: string) {
  if (!Number.isSafeInteger(row) || row < 6 || row > 999999 || sheet.name === 'Overview')
    return false;
  if (sheet.name === 'Pay comparison') return row <= 12 && col === 'C';
  return columns(sheet).includes(col);
}

// Keep only changed input values. Formulas, links into the archive, column
// definitions and computed totals always come from the authenticated workbook.
export function trackerChanges(original: Sheet[], book: Sheet[]) {
  const changes: Change[] = [];
  book.forEach((sheet, i) => {
    const base = original[i]!;
    if (sheet === base) return;
    for (const n of entries(sheet)) {
      if (sheet.rows[n] === base.rows[n]) continue;
      for (const c of columns(sheet)) {
        const text = value(sheet.rows[n], c);
        if (editable(base, n, c) && text !== value(base.rows[n], c)) changes.push([i, n, c, text]);
      }
    }
  });
  return changes;
}

export function applyTrackerChanges(original: Sheet[], changes: unknown) {
  if (!Array.isArray(changes)) throw new Error('Invalid draft');
  const book = original.map((sheet) => ({ ...sheet, rows: { ...sheet.rows } }));
  for (const change of changes) {
    if (!Array.isArray(change) || change.length !== 4) throw new Error('Invalid edit');
    const [i, n, c, text] = change as Change;
    const sheet = book[i];
    if (
      !Number.isSafeInteger(i) ||
      !sheet ||
      typeof c !== 'string' ||
      !editable(sheet, n, c) ||
      typeof text !== 'string' ||
      text.length > 32767
    )
      throw new Error('Invalid cell');
    const pay = sheet.name === 'Pay comparison';
    if (pay && payInputInvalid(n, text)) throw new Error('Invalid pay');
    const cell = pay ? { text, numeric: true } : editedCell(original[i]!.rows[n]?.[c], text);
    sheet.rows[n] = { ...sheet.rows[n], [c]: cell };
  }
  return book;
}

export type TrackerCopy = {
  book: Sheet[];
  sealed: string | null;
  error?: 'storage' | 'restore';
};

export async function restoreTracker(
  file: WorkspaceFile,
  original: Sheet[],
  signal: AbortSignal,
): Promise<TrackerCopy> {
  let sealed: string | null;
  try {
    sealed = localStorage.getItem(STORAGE_KEYS.PRIVATE_TRACKER_DRAFT(file.id));
  } catch {
    return { book: original, sealed: null, error: 'storage' };
  }
  if (sealed === null) return { book: original, sealed };
  try {
    const changes = await openTracker(file, sealed, signal);
    return { book: applyTrackerChanges(original, changes), sealed };
  } catch {
    // A broken or unavailable draft must not be silently overwritten.
    return { book: original, sealed, error: 'restore' };
  }
}

export class DraftConflict extends Error {}

function updateCopy(file: WorkspaceFile, previous: string | null, next: string | null) {
  const key = STORAGE_KEYS.PRIVATE_TRACKER_DRAFT(file.id);
  if (localStorage.getItem(key) !== previous) throw new DraftConflict();
  if (next === null) localStorage.removeItem(key);
  else localStorage.setItem(key, next);
}

export function clearTracker(file: WorkspaceFile, previous: string) {
  updateCopy(file, previous, null);
}

export async function saveTracker(
  file: WorkspaceFile,
  previous: string | null,
  original: Sheet[],
  book: Sheet[],
  signal: AbortSignal,
) {
  const sealed = await sealTracker(file, trackerChanges(original, book), signal);
  signal.throwIfAborted();
  updateCopy(file, previous, sealed);
  return { book, sealed };
}
