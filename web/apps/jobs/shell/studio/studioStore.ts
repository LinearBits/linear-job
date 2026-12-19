import { useCallback, useEffect, useState } from 'react';
import { onAccountStateCleared } from '@/lib/session/accountStateCleared';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';

/** A page, role, company, résumé or run kept in the right dock (and the phone drawer). */
type StudioPinKind = 'page' | 'job' | 'application' | 'company' | 'resume' | 'run';
export type StudioRightTab = 'inspector' | 'pulse' | 'pins';

export interface StudioPin {
  id: string;
  kind: StudioPinKind;
  label: string;
  subtitle?: string | undefined;
  to: string;
  badge?: string | undefined;
  createdAt: number;
}

export interface StudioPinInput {
  id: string;
  kind: StudioPinKind;
  label: string;
  subtitle?: string | undefined;
  to: string;
  badge?: string | undefined;
}

export interface JobsStudioPrefs {
  rightOpen: boolean;
  rightWidth: number;
  rightTab: StudioRightTab;
  collapsedPulseWidgets: Record<string, boolean>;
  scratchpad: string;
  pins: StudioPin[];
}

export const STUDIO_STORAGE_KEY = 'linearbits:jobs:studio:v1';
const STUDIO_EVENT = 'linearbits:jobs:studio-changed';

const DEFAULT_RIGHT_WIDTH = 340;
export const MIN_RIGHT_WIDTH = 288;
export const MAX_RIGHT_WIDTH = 480;

/** Home's two views have no header button of their own; the rest do. */
const DEFAULT_PINS: StudioPin[] = [
  {
    id: 'page:search',
    kind: 'page',
    label: 'Scout',
    subtitle: 'Paste a URL or JD to analyze & save',
    to: JOBS_PATHS.search,
    createdAt: 1,
  },
  {
    id: 'page:companies',
    kind: 'page',
    label: 'Radar',
    subtitle: '2,325 employers & direct career links',
    to: JOBS_PATHS.companies,
    createdAt: 2,
  },
];

export const DEFAULT_STUDIO_PREFS: JobsStudioPrefs = {
  rightOpen: true,
  rightWidth: DEFAULT_RIGHT_WIDTH,
  rightTab: 'inspector',
  collapsedPulseWidgets: {},
  scratchpad: '',
  pins: DEFAULT_PINS,
};

const VALID_KINDS = new Set<StudioPinKind>([
  'page',
  'job',
  'application',
  'company',
  'resume',
  'run',
]);
const VALID_RIGHT_TABS = new Set<StudioRightTab>(['inspector', 'pulse', 'pins']);

function clampRightWidth(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_RIGHT_WIDTH;
  return Math.max(MIN_RIGHT_WIDTH, Math.min(MAX_RIGHT_WIDTH, Math.round(value)));
}

/** A pin opens an in-module path or a web page — never a `javascript:`/`data:` URL from tampered storage. */
function isPinTarget(to: string): boolean {
  return (to.startsWith('/') && !to.startsWith('//') && !to.startsWith('/\\')) || isSafeHttpUrl(to);
}

function sanitizePins(raw: unknown): StudioPin[] {
  if (!Array.isArray(raw)) return DEFAULT_PINS;
  const seen = new Set<string>();
  const out: StudioPin[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Partial<StudioPin>;
    if (typeof rec.id !== 'string' || !rec.id.trim()) continue;
    if (seen.has(rec.id)) continue;
    if (typeof rec.label !== 'string' || !rec.label.trim()) continue;
    const to = typeof rec.to === 'string' ? rec.to.trim() : '';
    if (!isPinTarget(to)) continue;
    if (!rec.kind || !VALID_KINDS.has(rec.kind)) continue;
    seen.add(rec.id);
    out.push({
      id: rec.id,
      kind: rec.kind,
      label: rec.label.trim().slice(0, 120),
      subtitle:
        typeof rec.subtitle === 'string' && rec.subtitle.trim()
          ? rec.subtitle.trim().slice(0, 120)
          : undefined,
      to,
      badge:
        typeof rec.badge === 'string' && rec.badge.trim()
          ? rec.badge.trim().slice(0, 32)
          : undefined,
      createdAt:
        typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : 0,
    });
  }
  return out;
}

function sanitizeBoolRecord(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

export function sanitizeStudioPrefs(raw: unknown): JobsStudioPrefs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_STUDIO_PREFS, pins: [...DEFAULT_PINS] };
  }
  const rec = raw as Partial<JobsStudioPrefs>;
  return {
    rightOpen: typeof rec.rightOpen === 'boolean' ? rec.rightOpen : DEFAULT_STUDIO_PREFS.rightOpen,
    rightWidth: clampRightWidth(rec.rightWidth),
    rightTab:
      rec.rightTab && VALID_RIGHT_TABS.has(rec.rightTab)
        ? rec.rightTab
        : DEFAULT_STUDIO_PREFS.rightTab,
    collapsedPulseWidgets: sanitizeBoolRecord(rec.collapsedPulseWidgets),
    scratchpad: typeof rec.scratchpad === 'string' ? rec.scratchpad.slice(0, 8000) : '',
    pins: sanitizePins(rec.pins),
  };
}

export function readStudioPrefs(): JobsStudioPrefs {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_STUDIO_PREFS, pins: [...DEFAULT_PINS] };
  }
  try {
    const raw = window.localStorage.getItem(STUDIO_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STUDIO_PREFS, pins: [...DEFAULT_PINS] };
    return sanitizeStudioPrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_STUDIO_PREFS, pins: [...DEFAULT_PINS] };
  }
}

function writeStudioPrefs(next: JobsStudioPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STUDIO_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(STUDIO_EVENT));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

// Re-read after sign-out so a mounted dock drops the departed account's scratchpad and pins.
onAccountStateCleared(() => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(STUDIO_EVENT));
});

export function updateStudioPrefs(
  updater: (prev: JobsStudioPrefs) => JobsStudioPrefs,
): JobsStudioPrefs {
  const current = readStudioPrefs();
  const next = sanitizeStudioPrefs(updater(current));
  writeStudioPrefs(next);
  return next;
}

export function upsertStudioPin(pins: StudioPin[], input: StudioPinInput): StudioPin[] {
  const existing = pins.find((p) => p.id === input.id);
  const nextPin: StudioPin = { ...input, createdAt: existing?.createdAt ?? Date.now() };
  if (!existing) {
    return [...pins, nextPin];
  }
  return pins.map((p) => (p.id === input.id ? nextPin : p));
}

/** Swaps a pin with its neighbour in the dock's one list. */
export function moveStudioPin(pins: StudioPin[], id: string, direction: -1 | 1): StudioPin[] {
  const from = pins.findIndex((p) => p.id === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= pins.length) return pins;
  const copy = [...pins];
  [copy[from], copy[to]] = [copy[to]!, copy[from]!];
  return copy;
}

/**
 * The studio prefs, kept in step with storage and other tabs. `live: false`
 * skips the read and the listeners, for a caller that already has the
 * provider's copy (a page of PinButtons would otherwise each re-read and
 * re-render on every pin change).
 */
export function useJobsStudioStore({ live = true }: { live?: boolean } = {}) {
  const [prefs, setPrefsState] = useState<JobsStudioPrefs>(() =>
    live ? readStudioPrefs() : DEFAULT_STUDIO_PREFS,
  );

  useEffect(() => {
    if (!live) return;
    const sync = () => setPrefsState(readStudioPrefs());
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === STUDIO_STORAGE_KEY) sync();
    };
    window.addEventListener(STUDIO_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(STUDIO_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, [live]);

  const update = useCallback((updater: (prev: JobsStudioPrefs) => JobsStudioPrefs) => {
    const next = updateStudioPrefs(updater);
    setPrefsState(next);
  }, []);

  const pinItem = useCallback(
    (item: StudioPinInput) => {
      update((prev) => ({ ...prev, pins: upsertStudioPin(prev.pins, item), rightOpen: true }));
    },
    [update],
  );

  const unpinItem = useCallback(
    (id: string) => {
      update((prev) => ({
        ...prev,
        pins: prev.pins.filter((p) => p.id !== id),
      }));
    },
    [update],
  );

  const movePin = useCallback(
    (id: string, direction: -1 | 1) => {
      update((prev) => ({
        ...prev,
        pins: moveStudioPin(prev.pins, id, direction),
      }));
    },
    [update],
  );

  const togglePulseWidget = useCallback(
    (widgetId: string) => {
      update((prev) => ({
        ...prev,
        collapsedPulseWidgets: {
          ...prev.collapsedPulseWidgets,
          [widgetId]: !prev.collapsedPulseWidgets[widgetId],
        },
      }));
    },
    [update],
  );

  return {
    prefs,
    update,
    pinItem,
    unpinItem,
    movePin,
    togglePulseWidget,
  };
}
