import type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';

export type ResumeStudioView = 'hub' | 'matches' | 'editor' | 'directory' | 'parser' | 'templates';
/** `tailor` opens the same studio with its Tailor panel out. */
export type ResumeOpenTarget = 'editor' | 'tailor';

export type ResumeDeleteTarget = {
  id: string;
  title: string;
};

function directoryFromSearch(params: URLSearchParams): boolean {
  const q = params.get('q')?.trim();
  return Boolean(q) || params.get('view') === 'directory';
}

/** Resolve the studio surface from the current search params. */
export function viewFromSearch(params: URLSearchParams): ResumeStudioView {
  const raw = params.get('view');
  const resumeId = params.get('resume')?.trim();
  if (raw === 'editor' && resumeId) return 'editor';
  if (raw === 'parser') return 'parser';
  if (raw === 'templates') return 'templates';
  if (directoryFromSearch(params)) return 'directory';
  if (params.get('panel') === 'matches') return 'matches';
  return 'hub';
}

/**
 * The résumé a `?panel=matches` link (with no view) ranks jobs for, when it
 * names one: the studio opens that résumé on its Matches panel.
 */
export function matchesResumeFromSearch(params: URLSearchParams): string | null {
  return viewFromSearch(params) === 'matches' ? params.get('resume')?.trim() || null : null;
}

/** A pinned `?resume=<id>` with no view: the résumé the studio should open. */
export function hubResumeFromSearch(params: URLSearchParams): string | null {
  return viewFromSearch(params) === 'hub' ? params.get('resume')?.trim() || null : null;
}

const PANELS = new Set([
  'edit',
  'review',
  'meaning',
  'tailor',
  'matches',
  'encyclopedia',
  'prepare',
  'design',
  'source',
  'history',
]);

/** The studio panel `?panel=` keeps open across a reload, when it names one. */
export function panelFromSearch(params: URLSearchParams): ResumeEditorTab | null {
  const raw = params.get('panel');
  return raw && PANELS.has(raw) ? (raw as ResumeEditorTab) : null;
}

export function resumeIdFromSearch(params: URLSearchParams): string | null {
  const raw = params.get('view');
  if (raw !== 'editor') return null;
  return params.get('resume')?.trim() || null;
}

export function buildResumeSearch(opts: {
  view: ResumeStudioView;
  resumeId?: string;
  q?: string;
}): URLSearchParams {
  const next = new URLSearchParams();
  if (opts.view === 'parser' || opts.view === 'templates') {
    next.set('view', opts.view);
    return next;
  }
  if (opts.view === 'directory') {
    next.set('view', 'directory');
    const trimmed = opts.q?.trim();
    if (trimmed) next.set('q', trimmed);
    return next;
  }
  if (opts.view === 'editor' && opts.resumeId?.trim()) {
    next.set('view', 'editor');
    next.set('resume', opts.resumeId.trim());
    return next;
  }
  return next;
}
