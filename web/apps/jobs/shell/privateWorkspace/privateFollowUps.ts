import { columns, entries, value, type Sheet } from './TrackerBook';
import type { Change } from './TrackerDraft';

export type PrivateAction =
  | { kind: 'done' | 'snooze' | 'outreach' | 'close' | 'reopen' }
  | { kind: 'schedule'; due: string; nextStep: string };

const TERMINAL_PRIVATE_STAGES = new Set(['closed', 'accepted', 'rejected', 'withdrawn']);

export function isTerminalPrivateStage(stage: string | undefined): boolean {
  return Boolean(stage && TERMINAL_PRIVATE_STAGES.has(stage.trim().toLowerCase()));
}

type HistoryEntry = {
  kind: PrivateAction['kind'] | 'reopen';
  on: string;
  due?: string;
};
export interface PrivateApplication {
  row: number;
  cells: Record<string, string>;
  history?: HistoryEntry[];
}

export interface PrivateState {
  version: 1;
  applications: PrivateApplication[];
  // Edits to the remaining sheets never contribute to the queue.
  changes: Change[];
}

export interface PrivateItem {
  row: number;
  company: string;
  title: string;
  stage: string;
  priority: string;
  contact: string;
  nextStep: string;
  due: string;
  timing: 'overdue' | 'today' | 'upcoming' | 'done';
  overdueDays?: number;
  history: HistoryEntry[];
}

function validDay(s: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}

// Work with calendar dates, not elapsed local hours across a DST change.
function plusDays(day: string, days: number) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function firstReview(cells: PrivateApplication['cells'], today: string) {
  switch (cells.D) {
    case 'Interview':
    case 'Offer':
      return plusDays(today, 1);
    case 'Waiting':
      return plusDays(today, 3);
    case 'Applied': {
      const fast = ['Contract', 'Part-time'].includes(cells.C ?? '') || cells.K === 'First';
      return plusDays(cells.Q && validDay(cells.Q) ? cells.Q : today, fast ? 3 : 7);
    }
    default:
      return today;
  }
}

function record(app: PrivateApplication, kind: HistoryEntry['kind'], on: string) {
  const due = app.cells.E;
  const entry = { kind, on, ...(due ? { due } : {}) };
  return { ...app, history: [...(app.history ?? []), entry] };
}

// Row numbers are stable within the authenticated workbook revision. Identical
// companies, titles or contacts can represent different applications.
export function applicationsFromSheet(sheet: Sheet, previous: PrivateApplication[], today: string) {
  const cols = columns(sheet);
  if (!['A', 'D', 'E', 'G'].every((c) => cols.includes(c)))
    throw new Error('Invalid tracker layout');
  const prior = new Map(previous.map((app) => [app.row, app]));
  return entries(sheet).map((row): PrivateApplication => {
    const cells = Object.fromEntries(cols.map((c) => [c, value(sheet.rows[row], c)]));
    const old = prior.get(row);
    const app = { ...old, row, cells };
    if (!cells.A?.trim()) throw new Error('Missing organization');
    if (!cells.D?.trim()) cells.D = 'New';
    if (cells.D === 'Closed') {
      if (old && old.cells.D !== 'Closed') {
        cells.E = '';
        return record(app, 'close', today);
      }
      return app;
    }
    const reopened = old?.cells.D === 'Closed';
    const unchanged = old && cells.D === old.cells.D && cells.G === old.cells.G;
    if (unchanged && !cells.E && old.history?.at(-1)?.kind === 'done') return app;
    if (!cells.E || (reopened && cells.E === old?.cells.E)) {
      cells.E = firstReview(cells, today);
    }
    if (!validDay(cells.E)) throw new Error('Invalid review date');
    if (reopened) return record(app, 'reopen', today);
    if (old && (cells.E !== old.cells.E || !unchanged)) return record(app, 'schedule', today);
    return app;
  });
}

export function privateItems(applications: PrivateApplication[], today: string): PrivateItem[] {
  const items: PrivateItem[] = [];
  for (const { row, cells, history } of applications) {
    if (!cells.A?.trim() || !cells.D || isTerminalPrivateStage(cells.D)) continue;
    const due = cells.E ?? '';
    const timing = !due ? 'done' : due < today ? 'overdue' : due === today ? 'today' : 'upcoming';
    const overdueDays =
      timing === 'overdue' && validDay(due) && validDay(today)
        ? Math.max(1, Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000))
        : undefined;
    items.push({
      row,
      company: cells.A,
      title: cells.B ?? '',
      stage: cells.D,
      priority: cells.K ?? '',
      contact: cells.F ?? '',
      nextStep: cells.G ?? '',
      due,
      timing,
      ...(overdueDays !== undefined ? { overdueDays } : {}),
      history: history ?? [],
    });
  }
  return items.sort((a, b) => (a.due || 'z').localeCompare(b.due || 'z') || a.row - b.row);
}

export function changeFollowUp(
  state: PrivateState,
  row: number,
  action: PrivateAction,
  today: string,
): PrivateState {
  const source = state.applications.find((app) => app.row === row);
  if (!source?.cells.D) throw new Error('Inactive application');
  if (isTerminalPrivateStage(source.cells.D) && action.kind !== 'reopen') {
    throw new Error('Inactive application');
  }
  const cells = { ...source.cells };
  switch (action.kind) {
    case 'done':
      cells.E = '';
      break;
    case 'snooze':
      cells.E = plusDays(today, 3);
      break;
    case 'outreach':
      cells.E = plusDays(today, 5);
      break;
    case 'close':
      cells.E = '';
      cells.D = 'Closed';
      break;
    case 'reopen':
      cells.D = 'Applied';
      cells.E = firstReview(cells, today);
      break;
    case 'schedule':
      if (!validDay(action.due)) throw new Error('Invalid review date');
      cells.E = action.due;
      cells.G = action.nextStep;
      break;
  }
  const updated = record({ ...source, cells }, action.kind, today);
  return {
    ...state,
    applications: state.applications.map((app) => (app === source ? updated : app)),
  };
}
