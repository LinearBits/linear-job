import { useAuthOptional } from '@/platform/session/authContext';
import type { WeekEndingDay } from './stateRegistry';
import { snapToWeekEnding, type IsoDate, type WorkSearchRow } from './workSearchEntries';

export type ManualActivityCategory =
  | 'application'
  | 'interview'
  | 'networking'
  | 'job_fair'
  | 'workshop'
  | 'other';

export type ManualActivityMethod = 'Online' | 'In-person' | 'Phone' | 'Email' | 'Video';

export interface ManualWorkSearchActivity {
  id: string;
  date: IsoDate;
  category: ManualActivityCategory;
  organization: string;
  roleOrTopic: string;
  contactPerson?: string | undefined;
  method: ManualActivityMethod;
  result: string;
  notes?: string | undefined;
  createdAt: string;
  /** Set once the activity has been saved to the account. */
  updatedAt?: string | undefined;
}

export const ACTIVITY_CATEGORIES: Record<
  ManualActivityCategory,
  { label: string; defaultResult: string }
> = {
  application: { label: 'Job application', defaultResult: 'Applied' },
  interview: { label: 'Interview', defaultResult: 'Interviewed' },
  networking: { label: 'Networking contact', defaultResult: 'Connected' },
  job_fair: { label: 'Job fair or career expo', defaultResult: 'Attended' },
  workshop: { label: 'Workshop or training', defaultResult: 'Completed' },
  other: { label: 'Other activity', defaultResult: 'Completed' },
};

const METHODS: ReadonlySet<string> = new Set(['Online', 'In-person', 'Phone', 'Email', 'Video']);

/**
 * Who a device-stored activity log belongs to: the signed-in account's id, or
 * {@link GUEST_OWNER}. Each owner has its own key, so a second account (or a
 * guest after sign-out) on the same browser never sees another person's log.
 * A signed-in account's log lives on the server (workSearchStore.ts); its
 * device key only holds what was logged here before that, until it uploads.
 */
export type ManualActivityOwner = string;
export const GUEST_OWNER: ManualActivityOwner = 'guest';

const CHANGE_EVENT = 'linearbits:work-search:activities-changed';

export function manualActivitiesKey(owner: ManualActivityOwner): string {
  return `linear-pad:jobs:work-search-activities:${owner.trim() || GUEST_OWNER}`;
}

/**
 * The owner whose log this page shows: null while the session is still being
 * verified (reading then would show a guest's — or nobody's — log for a moment).
 */
export function useManualActivityOwner(): ManualActivityOwner | null {
  const auth = useAuthOptional();
  if (!auth?.configured) return GUEST_OWNER;
  const { loading, userId, isAnonymous } = auth;
  if (loading) return null;
  return userId && !isAnonymous ? userId : GUEST_OWNER;
}

/** A browser-made id: the server addresses activities by it too. */
export function newManualActivityId(): string {
  return `wsa_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function isActivity(value: unknown): value is ManualWorkSearchActivity {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v.date) &&
    typeof v.organization === 'string' &&
    typeof v.roleOrTopic === 'string' &&
    typeof v.category === 'string' &&
    v.category in ACTIVITY_CATEGORIES
  );
}

function parseActivityList(raw: string | null): ManualWorkSearchActivity[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isActivity).map((activity) => ({
      ...activity,
      method: METHODS.has(activity.method) ? activity.method : 'Online',
      result: typeof activity.result === 'string' ? activity.result : '',
      createdAt: typeof activity.createdAt === 'string' ? activity.createdAt : '',
    }));
  } catch {
    return [];
  }
}

/** Newest first: by date, then by when it was logged. */
export function sortActivities(list: ManualWorkSearchActivity[]): ManualWorkSearchActivity[] {
  return [...list].sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
  );
}

function notifyChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

function writeKey(key: string, list: ManualWorkSearchActivity[]): boolean {
  try {
    if (list.length) localStorage.setItem(key, JSON.stringify(sortActivities(list)));
    else localStorage.removeItem(key);
  } catch {
    return false;
  }
  notifyChange();
  return true;
}

function writeList(owner: ManualActivityOwner, list: ManualWorkSearchActivity[]): boolean {
  return writeKey(manualActivitiesKey(owner), list);
}

function mergeById(
  base: ManualWorkSearchActivity[],
  extra: ManualWorkSearchActivity[],
): ManualWorkSearchActivity[] {
  const ids = new Set(base.map((a) => a.id));
  return [...base, ...extra.filter((a) => !ids.has(a.id))];
}

/** Activities stored under one device key; [] when storage is unavailable. */
export function readStoredActivities(key: string): ManualWorkSearchActivity[] {
  try {
    return parseActivityList(localStorage.getItem(key));
  } catch {
    return [];
  }
}

/** Drops these ids from one device key (after they reached the account). */
export function removeStoredActivities(key: string, ids: ReadonlySet<string>): void {
  const rest = readStoredActivities(key).filter((a) => !ids.has(a.id));
  writeKey(key, rest);
}

/**
 * A guest's log joins the account that signs in after it, like the rest of a
 * guest's Jobs data: it moves under the account's own device key (so a second
 * account signing in later cannot also take it) and uploads from there. The
 * guest copy goes only once the entries are safely under the account's key:
 * a full or blocked store leaves both where they were. Never call it for the
 * guest itself.
 */
export function adoptGuestActivities(owner: ManualActivityOwner): void {
  if (owner === GUEST_OWNER) return;
  try {
    const guestKey = manualActivitiesKey(GUEST_OWNER);
    if (localStorage.getItem(guestKey) === null) return;
    const guest = parseActivityList(localStorage.getItem(guestKey));
    if (guest.length) {
      const current = readStoredActivities(manualActivitiesKey(owner));
      if (!writeList(owner, mergeById(current, guest))) return;
    }
    localStorage.removeItem(guestKey);
  } catch {
    // Storage unavailable: nothing to adopt.
  }
}

/** This owner's device-stored log. Reading never moves another log into it. */
export function readManualActivities(owner: ManualActivityOwner): ManualWorkSearchActivity[] {
  return readStoredActivities(manualActivitiesKey(owner));
}

export function saveManualActivity(
  owner: ManualActivityOwner,
  activity: Omit<ManualWorkSearchActivity, 'id' | 'createdAt'> & { id?: string },
): ManualWorkSearchActivity | null {
  const existing = readManualActivities(owner);
  const id = activity.id || newManualActivityId();
  const now = new Date().toISOString();
  const saved: ManualWorkSearchActivity = {
    ...activity,
    id,
    createdAt: existing.find((a) => a.id === id)?.createdAt || now,
  };
  const ok = writeList(owner, [...existing.filter((a) => a.id !== id), saved]);
  return ok ? saved : null;
}

/** Removes one activity and returns it, so the caller can offer Undo. */
export function deleteManualActivity(
  owner: ManualActivityOwner,
  id: string,
): ManualWorkSearchActivity | null {
  const existing = readManualActivities(owner);
  const removed = existing.find((a) => a.id === id) ?? null;
  if (!removed) return null;
  return writeList(
    owner,
    existing.filter((a) => a.id !== id),
  )
    ? removed
    : null;
}

/** Puts a deleted activity back exactly as it was (Undo). */
export function restoreManualActivity(
  owner: ManualActivityOwner,
  activity: ManualWorkSearchActivity,
): void {
  const existing = readManualActivities(owner);
  writeList(owner, [...existing.filter((a) => a.id !== activity.id), activity]);
}

export function onManualActivitiesChange(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => callback();
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function isManualActivityId(id: string): boolean {
  return id.startsWith('wsa_');
}

export function manualActivityToRow(
  activity: ManualWorkSearchActivity,
  weekEndingDay: WeekEndingDay,
): WorkSearchRow {
  const catLabel = ACTIVITY_CATEGORIES[activity.category]?.label || 'Activity';
  const roleText = activity.roleOrTopic ? `${activity.roleOrTopic} (${catLabel})` : catLabel;
  return {
    applicationId: activity.id,
    contactDate: activity.date,
    weekEnding: snapToWeekEnding(activity.date, weekEndingDay),
    employerName: activity.organization,
    employerAddress: '',
    personContacted: activity.contactPerson || '',
    methodOfContact: activity.method || 'Online',
    typeOfWork: roleText,
    resultShort: activity.result || 'Completed',
    resultLong: activity.notes
      ? `${activity.result || 'Completed'}: ${activity.notes}`
      : activity.result || 'Completed',
    warnings: [],
  };
}
