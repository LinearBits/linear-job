import {
  updateApplication,
  type Application,
  type ApplicationPatch,
  type ApplicationUpdateResult,
} from '@jobs/shell/jobs/data/jobsApi';

export type ConflictField = Exclude<keyof ApplicationPatch, 'expectedUpdatedAt'>;

/** A save refused because the row changed elsewhere, on fields this save also changes. */
export interface ApplicationConflict {
  /** The row as it was when this edit started. */
  base: Application;
  /** The edit being saved. */
  mine: ApplicationPatch;
  /** The row as saved elsewhere (the Companion, another tab). */
  theirs: Application;
  /** Fields both sides changed, to different values. */
  fields: ConflictField[];
}

/** 'cancel' saves nothing; the row shows the other version and the edit stays in its editor. */
export type ConflictChoice = 'mine' | 'theirs' | 'cancel';
export type ConflictResolver = (conflict: ApplicationConflict) => Promise<ConflictChoice>;

export type ApplicationSaveResult =
  | { ok: true; data: Application; resolution?: 'theirs' }
  | { ok: false; error: string; current?: Application };

export const CHANGED_ELSEWHERE =
  'This application changed somewhere else. Refresh to see the latest, then try again.';
export const NOT_SAVED_CHANGED_ELSEWHERE =
  'Not saved: this application changed somewhere else. Your edit is still here.';

const MAX_SAVE_ATTEMPTS = 3;

const isTimestampField = (field: string) => field.endsWith('At') || field.endsWith('Until');

/**
 * Comparable form of a field: blank, null, missing and [] read alike; text is
 * trimmed; a timestamp is its instant, however it was written.
 */
function comparable(value: unknown, field: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') {
    const text = value.trim();
    const instant = isTimestampField(field) && text ? Date.parse(text) : Number.NaN;
    return Number.isNaN(instant) ? text : `@${instant}`;
  }
  if (Array.isArray(value)) return value.length === 0 ? '' : JSON.stringify(value);
  return JSON.stringify(value);
}

function fieldValue(row: Application | ApplicationPatch, field: ConflictField): unknown {
  if (field === 'archived' && 'id' in row) return row.historyReason === 'archived';
  return (row as Record<string, unknown>)[field];
}

/**
 * Three-way merge of one edit against the row saved elsewhere. A field the edit
 * left as it found it (`base`) takes their value; a field only the edit changed
 * keeps the edit; a field both changed since `seen` (the newest version the
 * person has accepted) is a conflict.
 */
export function mergeApplicationPatch(
  base: Application,
  seen: Application,
  mine: ApplicationPatch,
  theirs: Application,
): { patch: ApplicationPatch; conflicts: ConflictField[] } {
  const patch: Record<string, unknown> = {};
  const conflicts: ConflictField[] = [];
  for (const key of Object.keys(mine) as (keyof ApplicationPatch)[]) {
    if (key === 'expectedUpdatedAt') continue;
    const mineValue = comparable(mine[key], key);
    if (
      mineValue === comparable(fieldValue(base, key), key) &&
      !(key === 'archived' && base.historyReason === 'old')
    )
      continue;
    patch[key] = mine[key];
    const theirValue = comparable(fieldValue(theirs, key), key);
    if (theirValue !== comparable(fieldValue(seen, key), key) && theirValue !== mineValue) {
      conflicts.push(key);
    }
  }
  return { patch: patch as ApplicationPatch, conflicts };
}

function withoutFields(patch: ApplicationPatch, fields: ConflictField[]): ApplicationPatch {
  const rest: Record<string, unknown> = { ...patch };
  for (const field of fields) delete rest[field];
  return rest as ApplicationPatch;
}

/**
 * Saves `change` only over the version it was made on (`expectedUpdatedAt`, the
 * server's own `updatedAt` string). When the row changed elsewhere, changes to
 * different fields merge on their own; changes to the same field ask `resolve`.
 * "Use theirs" gives up only the fields in conflict; the rest are still saved.
 */
export async function saveApplicationPatch(
  id: string,
  change: ApplicationPatch,
  base: Application,
  resolve: ConflictResolver | undefined,
  update: (
    id: string,
    patch: ApplicationPatch,
  ) => Promise<ApplicationUpdateResult> = updateApplication,
): Promise<ApplicationSaveResult> {
  let seen = base;
  let mine: ApplicationPatch = change;
  let patch: ApplicationPatch = change;
  let resolution: 'theirs' | undefined;
  const done = (data: Application): ApplicationSaveResult =>
    resolution ? { ok: true, data, resolution } : { ok: true, data };
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
    const result = await update(
      id,
      seen.updatedAt ? { ...patch, expectedUpdatedAt: seen.updatedAt } : patch,
    );
    if (result.ok) return done(result.data);
    if (result.status !== 409 || !result.conflict) {
      return { ok: false, error: result.status === 409 ? CHANGED_ELSEWHERE : result.error };
    }
    const theirs = result.conflict;
    const merged = mergeApplicationPatch(base, seen, mine, theirs);
    if (merged.conflicts.length > 0) {
      const choice = resolve
        ? await resolve({ base, mine, theirs, fields: merged.conflicts })
        : 'cancel';
      if (choice === 'cancel') {
        return { ok: false, error: NOT_SAVED_CHANGED_ELSEWHERE, current: theirs };
      }
      if (choice === 'theirs') {
        resolution = 'theirs';
        mine = withoutFields(mine, merged.conflicts);
        merged.patch = withoutFields(merged.patch, merged.conflicts);
      }
    }
    if (Object.keys(merged.patch).length === 0) return done(theirs);
    seen = theirs;
    patch = merged.patch;
  }
  return { ok: false, error: CHANGED_ELSEWHERE };
}
