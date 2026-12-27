import type { AIApplyRun, AIApplyRunStatus } from './aiApplyApi';

const OPEN_PRIORITY: Partial<Record<AIApplyRunStatus, number>> = {
  needs_user: 0,
  running: 1,
  queued: 2,
};

/**
 * The open queue's order: needs-you and applying newest first, then queued in
 * the order they run, so "Move to top" really puts a run at the top.
 */
export function compareOpenRuns(left: AIApplyRun, right: AIApplyRun): number {
  const group = (OPEN_PRIORITY[left.status] ?? 3) - (OPEN_PRIORITY[right.status] ?? 3);
  if (group) return group;
  const oldestFirst = Date.parse(left.queuedAt) - Date.parse(right.queuedAt);
  if (oldestFirst) return left.status === 'queued' ? oldestFirst : -oldestFirst;
  return right.id > left.id ? 1 : right.id < left.id ? -1 : 0;
}

export function mergeActiveChanges(
  previous: AIApplyRun[],
  changes: AIApplyRun[],
  limit: number,
): AIApplyRun[] {
  const byId = new Map(previous.map((run) => [run.id, run]));
  for (const run of changes) {
    if (OPEN_PRIORITY[run.status] === undefined) byId.delete(run.id);
    else byId.set(run.id, run);
  }
  return [...byId.values()].sort(compareOpenRuns).slice(0, limit);
}

export function activeWindowIsExact(
  previous: AIApplyRun[],
  merged: AIApplyRun[],
  limit: number,
  activeTotal: number,
): boolean {
  if (merged.length !== Math.min(activeTotal, limit)) return false;
  if (previous.length < limit || activeTotal <= limit) return true;
  const boundary = previous.at(-1);
  const last = merged.at(-1);
  return !boundary || !last || compareOpenRuns(last, boundary) <= 0;
}
