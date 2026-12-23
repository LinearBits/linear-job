import { certList, type ResumeMapping } from '../data/resumesApi';
import { bulletList } from '../resumeEditorHelpers';
import { removeStorageValue, writeStorageJson } from '@/shell/jobsGuestPersistenceSeam';
import { countLabel } from '@/lib/utils/plural';

/**
 * Per-résumé version history and draft recovery, kept on this device.
 *
 * - **Snapshots**: named checkpoints (yours, or one taken on every save) you
 *   can compare against and restore. Capped so one résumé never crowds out
 *   the rest of local storage.
 * - **Draft**: the unsaved editor state, written as you type, so a closed tab
 *   or a crash doesn't lose work. Cleared on save.
 *
 * Every storage access is guarded: private windows and full quotas degrade to
 * "no history", never to a broken editor.
 */

export type ResumeSnapshotKind = 'manual' | 'save' | 'restore' | 'ai' | 'import';

export interface ResumeSnapshot {
  id: string;
  label: string;
  kind: ResumeSnapshotKind;
  note?: string | undefined;
  source?: 'cloud' | 'local' | undefined;
  createdAt: string;
  title: string;
  mapping: ResumeMapping;
}

export interface ResumeDraft {
  savedAt: string;
  /** `updatedAt` of the stored résumé the draft was edited from. */
  baseUpdatedAt: string;
  title: string;
  mapping: ResumeMapping;
  isPublic?: boolean | undefined;
}

const HISTORY_PREFIX = 'jobs.resume.history.v1.';
const DRAFT_PREFIX = 'jobs.resume.draft.v1.';
export const MAX_SNAPSHOTS = 15;
const MAX_AUTO_SNAPSHOTS = 8;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readJson<T>(key: string): T | null {
  try {
    const raw = storage()?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    storage()?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function remove(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

function isSnapshot(value: unknown): value is ResumeSnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<ResumeSnapshot>;
  return (
    typeof v.id === 'string' &&
    typeof v.createdAt === 'string' &&
    typeof v.title === 'string' &&
    !!v.mapping &&
    typeof v.mapping === 'object'
  );
}

export function listSnapshots(resumeId: string): ResumeSnapshot[] {
  const raw = readJson<unknown[]>(`${HISTORY_PREFIX}${resumeId}`);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isSnapshot)
    .map((s) => ({ ...s, label: s.label || 'Snapshot', kind: s.kind ?? 'manual' }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Object keys are sorted so a mapping that passed through JSONB keeps its identity. */
export function stableMappingJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v as Record<string, unknown>)
            .sort()
            .map((k) => [k, (v as Record<string, unknown>)[k]]),
        )
      : v,
  );
}

function sameContent(a: { title: string; mapping: ResumeMapping }, b: typeof a): boolean {
  return a.title === b.title && stableMappingJson(a.mapping) === stableMappingJson(b.mapping);
}

/**
 * Stores a snapshot, newest first. A save that changes nothing since the last
 * snapshot is skipped. Auto snapshots are trimmed before manual ones.
 */
export function addSnapshot(
  resumeId: string,
  input: {
    label?: string;
    kind: ResumeSnapshotKind;
    note?: string;
    title: string;
    mapping: ResumeMapping;
  },
  now: Date = new Date(),
): ResumeSnapshot[] {
  const existing = listSnapshots(resumeId);
  const latest = existing[0];
  if (input.kind !== 'manual' && latest && sameContent(latest, input)) return existing;
  const fallbackLabel =
    input.kind === 'save'
      ? 'Saved'
      : input.kind === 'restore'
        ? 'Before restore'
        : input.kind === 'ai'
          ? 'Before AI edit'
          : input.kind === 'import'
            ? 'Before file import'
            : 'Snapshot';
  const snapshot: ResumeSnapshot = {
    id: `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    label: input.label?.trim() || fallbackLabel,
    kind: input.kind,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    source: 'local',
    createdAt: now.toISOString(),
    title: input.title,
    mapping: input.mapping,
  };
  let next = [snapshot, ...existing];
  const auto = next.filter((s) => s.kind !== 'manual');
  if (auto.length > MAX_AUTO_SNAPSHOTS) {
    const drop = new Set(auto.slice(MAX_AUTO_SNAPSHOTS).map((s) => s.id));
    next = next.filter((s) => !drop.has(s.id));
  }
  next = next.slice(0, MAX_SNAPSHOTS);
  // A full quota drops the oldest until the list fits.
  while (next.length > 0 && !writeJson(`${HISTORY_PREFIX}${resumeId}`, next)) {
    next = next.slice(0, -1);
  }
  return next;
}

export function renameSnapshot(
  resumeId: string,
  id: string,
  label: string,
  note?: string,
  kind: ResumeSnapshotKind = 'manual',
): ResumeSnapshot[] {
  const next = listSnapshots(resumeId).map((s) =>
    s.id === id
      ? {
          ...s,
          label: label.trim() || s.label,
          kind,
          ...(note !== undefined ? { note: note.trim() } : {}),
        }
      : s,
  );
  writeJson(`${HISTORY_PREFIX}${resumeId}`, next);
  return next;
}

/** Merges cloud and local snapshots, preferring cloud records when timestamps & content match. */
export function mergeSnapshots(
  cloud: readonly ResumeSnapshot[],
  local: readonly ResumeSnapshot[],
): ResumeSnapshot[] {
  const seen = new Set<string>();
  const out: ResumeSnapshot[] = [];
  for (const snap of [...cloud, ...local]) {
    const key = `${snap.title}::${stableMappingJson(snap.mapping)}::${snap.kind}`;
    if (seen.has(key) && snap.source === 'local') continue;
    seen.add(key);
    out.push(snap);
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function deleteSnapshot(resumeId: string, id: string): ResumeSnapshot[] {
  const next = listSnapshots(resumeId).filter((s) => s.id !== id);
  if (next.length) writeJson(`${HISTORY_PREFIX}${resumeId}`, next);
  else remove(`${HISTORY_PREFIX}${resumeId}`);
  return next;
}

export function readDraft(resumeId: string): ResumeDraft | null {
  const draft = readJson<ResumeDraft>(`${DRAFT_PREFIX}${resumeId}`);
  if (!draft || typeof draft !== 'object' || !draft.mapping || typeof draft.title !== 'string') {
    return null;
  }
  return draft;
}

export function writeDraft(resumeId: string, draft: ResumeDraft): void {
  writeStorageJson(`${DRAFT_PREFIX}${resumeId}`, draft);
}

export function clearDraft(resumeId: string): void {
  removeStorageValue(`${DRAFT_PREFIX}${resumeId}`);
}

/** Drops history and draft for a résumé that no longer exists. */
export function forgetResumeHistory(resumeId: string): void {
  remove(`${HISTORY_PREFIX}${resumeId}`);
  clearDraft(resumeId);
}

// ── Diff ─────────────────────────────────────────────────────────────────────

export interface ResumeChange {
  section: string;
  label: string;
  detail: string;
}

function clean(value: string | undefined | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function setDiff(before: readonly string[], after: readonly string[]) {
  const a = new Set(before.map((s) => s.toLowerCase()));
  const b = new Set(after.map((s) => s.toLowerCase()));
  return {
    added: after.filter((s) => !a.has(s.toLowerCase())),
    removed: before.filter((s) => !b.has(s.toLowerCase())),
  };
}

function bulletTexts(entries: readonly { bullets?: { text: string }[] }[] | undefined): string[] {
  return (entries ?? []).flatMap((entry) => bulletList(entry.bullets).map((b) => clean(b.text)));
}

/**
 * What changed between two versions, section by section, in words a person
 * can scan ("2 bullets edited", "+ Kubernetes"). `before` is the snapshot,
 * `after` the current editor state.
 */
export function diffResumes(
  before: { title: string; mapping: ResumeMapping },
  after: { title: string; mapping: ResumeMapping },
): ResumeChange[] {
  const changes: ResumeChange[] = [];
  const a = before.mapping;
  const b = after.mapping;

  if (clean(before.title) !== clean(after.title)) {
    changes.push({
      section: 'title',
      label: 'Title',
      detail: `“${clean(before.title)}” → “${clean(after.title)}”`,
    });
  }
  const contactFields = ['name', 'headline', 'tagline', 'email', 'phone', 'location'] as const;
  const contactChanged = contactFields.filter(
    (field) => clean(a.contact?.[field]) !== clean(b.contact?.[field]),
  );
  const links = setDiff(a.contact?.links ?? [], b.contact?.links ?? []);
  if (contactChanged.length || links.added.length || links.removed.length) {
    const parts = [
      ...contactChanged,
      ...(links.added.length || links.removed.length ? ['links'] : []),
    ];
    changes.push({ section: 'contact', label: 'Contact', detail: `${parts.join(', ')} changed` });
  }
  if (clean(a.summary) !== clean(b.summary)) {
    changes.push({ section: 'summary', label: 'Summary', detail: 'Rewritten' });
  }
  const skills = setDiff(
    (a.skills ?? []).map((s) => clean(s.name)).filter(Boolean),
    (b.skills ?? []).map((s) => clean(s.name)).filter(Boolean),
  );
  if (skills.added.length || skills.removed.length) {
    const parts = [
      ...skills.added.slice(0, 4).map((s) => `+ ${s}`),
      ...skills.removed.slice(0, 4).map((s) => `− ${s}`),
    ];
    const more = skills.added.length + skills.removed.length - parts.length;
    changes.push({
      section: 'skills',
      label: 'Skills',
      detail: `${parts.join(', ')}${more > 0 ? `, +${more} more` : ''}`,
    });
  }

  for (const key of ['experience', 'projects'] as const) {
    const label = key === 'experience' ? 'Experience' : 'Projects';
    const noun = key === 'experience' ? 'role' : 'project';
    const left = (a[key] ?? []) as { bullets?: { text: string }[] }[];
    const right = (b[key] ?? []) as { bullets?: { text: string }[] }[];
    const parts: string[] = [];
    if (right.length > left.length)
      parts.push(`${countLabel(right.length - left.length, noun)} added`);
    if (left.length > right.length)
      parts.push(`${countLabel(left.length - right.length, noun)} removed`);
    const beforeBullets = bulletTexts(left);
    const afterBullets = bulletTexts(right);
    const bullets = setDiff(beforeBullets, afterBullets);
    const edited = Math.min(bullets.added.length, bullets.removed.length);
    const added = bullets.added.length - edited;
    const removed = bullets.removed.length - edited;
    if (edited) parts.push(`${countLabel(edited, 'bullet')} edited`);
    if (added) parts.push(`${countLabel(added, 'bullet')} added`);
    if (removed) parts.push(`${countLabel(removed, 'bullet')} removed`);
    const headerChanged = left.some((entry, index) => {
      const other = right[index];
      if (!other) return false;
      const strip = (value: object) => JSON.stringify({ ...value, bullets: undefined });
      return strip(entry) !== strip(other);
    });
    if (headerChanged && parts.length === 0) parts.push('details changed');
    if (parts.length) changes.push({ section: key, label, detail: parts.join(', ') });
  }

  if (JSON.stringify(a.education ?? []) !== JSON.stringify(b.education ?? [])) {
    const delta = (b.education?.length ?? 0) - (a.education?.length ?? 0);
    const entries = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
    changes.push({
      section: 'education',
      label: 'Education',
      detail:
        delta > 0 ? `${entries(delta)} added` : delta < 0 ? `${entries(-delta)} removed` : 'Edited',
    });
  }
  const certs = setDiff(
    certList(a.certifications)
      .map((c) => clean(c.name))
      .filter(Boolean),
    certList(b.certifications)
      .map((c) => clean(c.name))
      .filter(Boolean),
  );
  if (certs.added.length || certs.removed.length) {
    changes.push({
      section: 'certifications',
      label: 'Certifications',
      detail: [
        certs.added.length ? `${certs.added.length} added` : '',
        certs.removed.length ? `${certs.removed.length} removed` : '',
      ]
        .filter(Boolean)
        .join(', '),
    });
  }
  for (const key of ['awards', 'publications', 'languages'] as const) {
    if (JSON.stringify(a[key] ?? []) !== JSON.stringify(b[key] ?? [])) {
      changes.push({
        section: key,
        label: key.charAt(0).toUpperCase() + key.slice(1),
        detail: 'Edited',
      });
    }
  }
  if (
    (a.templateId ?? '') !== (b.templateId ?? '') ||
    JSON.stringify(a.presentation ?? {}) !== JSON.stringify(b.presentation ?? {})
  ) {
    changes.push({ section: 'design', label: 'Design', detail: 'Template or layout changed' });
  }
  return changes;
}
