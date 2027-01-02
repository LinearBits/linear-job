import type {
  Application,
  ApplicationPatch,
  ApplicationStatus,
  JobSummary,
} from '@jobs/lib/types/jobTypes';
import { createSyncStore } from '@/shell/jobsGuestPersistenceSeam';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { createGuestStoreLoadSave } from './guestStorePersistence';
import { createLocalId } from '@jobs/lib/persistence/localId';
import type { LocalApplication } from './types';
import { nowIso } from '@jobs/lib/format';
import { isValidApplication } from './validators';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { isStagePromotion } from '@jobs/lib/types/pipelineStageOrder';
import { stampOwner, visibleToViewer } from './guestOwner';

type ApplicationsData = LocalApplication[];

const { load, save: saveItems } = createGuestStoreLoadSave(
  STORAGE_KEYS.GUEST_APPLICATIONS,
  isValidApplication,
);

function save(items: ApplicationsData): void {
  saveItems(items);
  notifyApplicationsChanged();
}

const store = createSyncStore<ApplicationsData>(STORAGE_KEYS.GUEST_APPLICATIONS, load, save);

/** Signed out (no viewer): unstamped rows only. An account also sees the rows stamped for it. */
export function listGuestApplications(viewer?: string | null): LocalApplication[] {
  return visibleToViewer(store.get(), viewer);
}

/** Marks the rows in `ids` (all unstamped rows when omitted) as `userId`'s leftovers. */
export function claimGuestApplications(userId: string, ids?: ReadonlySet<string>): void {
  store.update((prev) => stampOwner(prev, userId, ids));
}

const LEAD_FIELD_KEYS = [
  'employmentType',
  'contractType',
  'workMode',
  'compMin',
  'compMax',
  'compCurrency',
  'compUnit',
  'priority',
  'leadSource',
  'tags',
  'nextFollowUpAt',
  'nextAction',
  'snoozedUntil',
] as const;

type GuestLeadInput = {
  [K in keyof ApplicationPatch]?: (K extends 'priority' ? string : ApplicationPatch[K]) | undefined;
};

function pickDefinedLeadFields(
  source: GuestLeadInput | LocalApplication,
): Partial<ApplicationPatch> {
  const out: Record<string, unknown> = {};
  for (const key of LEAD_FIELD_KEYS) {
    const val = source[key];
    if (val === undefined) continue;
    if (key === 'priority' && val !== 'high' && val !== 'medium' && val !== 'low') continue;
    out[key] = val;
  }
  return out as Partial<ApplicationPatch>;
}

export function guestApplicationToApi(app: LocalApplication): Application {
  const lastActivity = Math.max(
    Date.parse(app.pipelineActivityAt ?? app.createdAt),
    Date.parse(app.appliedAt ?? app.createdAt),
    Date.parse(app.historyReviewedAt ?? app.createdAt),
  );
  const old =
    ['saved', 'in_progress', 'applied'].includes(app.status) &&
    Date.now() - lastActivity >= 60 * 86_400_000;
  return {
    ...(app.archived
      ? { historyReason: 'archived' as const }
      : old
        ? { historyReason: 'old' as const }
        : {}),
    id: app.id,
    jobId: app.jobId,
    status: app.status,
    notes: app.notes,
    resumeId: app.resumeId,
    resumeVariantId: app.resumeVariantId,
    jobTitle: app.jobTitle,
    jobCompany: app.jobCompany,
    ...pickDefinedLeadFields(app),
    ...(app.sourceUrl ? { sourceUrl: app.sourceUrl } : {}),
    ...(app.capturedLocation ? { capturedLocation: app.capturedLocation } : {}),
    job: null,
    appliedAt: app.appliedAt,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
    ...(app.pipelineActivityAt ? { pipelineActivityAt: app.pipelineActivityAt } : {}),
  };
}

export function listGuestApplicationsAsApi(): Application[] {
  return listGuestApplications().map(guestApplicationToApi);
}

export function createGuestApplication(
  job: JobSummary,
  status: ApplicationStatus = 'saved',
): LocalApplication {
  const existing = listGuestApplications().find((a) => a.jobId === job.id);
  if (existing) {
    return isStagePromotion(existing.status, status)
      ? (updateGuestApplication(existing.id, { status }) ?? existing)
      : existing;
  }
  const ts = nowIso();
  const app: LocalApplication = {
    id: createLocalId(),
    jobId: job.id,
    status,
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: job.title,
    jobCompany: job.companyName,
    ...(job.applyUrl ? { sourceUrl: job.applyUrl } : {}),
    ...(job.location ? { capturedLocation: job.location } : {}),
    appliedAt: status === 'applied' ? ts : null,
    createdAt: ts,
    updatedAt: ts,
  };
  store.update((prev) => [app, ...prev]);
  return app;
}

/** A past applied time from an import, or now when it is missing or unreadable. */
function appliedTime(appliedAt: string | undefined, fallback: string): string {
  if (!appliedAt) return fallback;
  const at = Date.parse(appliedAt);
  return Number.isFinite(at) && at <= Date.now() + 86_400_000
    ? new Date(at).toISOString()
    : fallback;
}

/** Moves an existing row forward to `status`, keeping (or backdating) its applied time. */
function promoteGuestApplication(
  existing: LocalApplication,
  status: ApplicationStatus,
  appliedAt: string | undefined,
): LocalApplication {
  const promoted = updateGuestApplication(existing.id, { status });
  if (!promoted || status !== 'applied' || existing.appliedAt || !appliedAt) {
    return promoted ?? existing;
  }
  const backdated: LocalApplication = {
    ...promoted,
    appliedAt: appliedTime(appliedAt, promoted.appliedAt ?? promoted.updatedAt),
  };
  store.update((prev) => prev.map((app) => (app.id === backdated.id ? backdated : app)));
  return backdated;
}

/**
 * Tracks a catalog job on this device. A job already tracked only ever moves
 * forward: a re-save or an import never takes an Offer back to Applied or
 * reopens a closed role. `appliedAt` backdates a new applied row (imports).
 */
export function createGuestApplicationByJobId(
  jobId: string,
  jobTitle: string,
  jobCompany: string,
  status: ApplicationStatus = 'saved',
  appliedAt?: string,
): LocalApplication {
  const existing = listGuestApplications().find((a) => a.jobId === jobId);
  if (existing) {
    return isStagePromotion(existing.status, status)
      ? promoteGuestApplication(existing, status, appliedAt)
      : existing;
  }
  const ts = nowIso();
  const app: LocalApplication = {
    id: createLocalId(),
    jobId,
    status,
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle,
    jobCompany,
    appliedAt: status === 'applied' ? appliedTime(appliedAt, ts) : null,
    createdAt: ts,
    updatedAt: ts,
  };
  store.update((prev) => [app, ...prev]);
  return app;
}

/**
 * A posting saved from an outside careers site by its link. It has no catalog
 * job, so the job id is a local id and the URL is what dedupes a second paste.
 * Like the server's by-link save, a row already tracked only moves from Saved
 * to Applied.
 */
export function createGuestApplicationFromUrl(
  input: {
    url?: string;
    notes?: string;
    title: string;
    company: string;
    location?: string;
    status?: ApplicationStatus;
    /** When the role was applied to (spreadsheet imports). */
    appliedAt?: string;
  } & GuestLeadInput,
): LocalApplication {
  const status = input.status ?? 'saved';
  const url = input.url?.trim();
  const existing = url && listGuestApplications().find((a) => a.sourceUrl === url);
  const incomingLead = pickDefinedLeadFields(input);
  if (existing) {
    const promoted =
      existing.status === 'saved' && status === 'applied'
        ? promoteGuestApplication(existing, status, input.appliedAt)
        : existing;
    const fillMissing: ApplicationPatch = {};
    for (const key of LEAD_FIELD_KEYS) {
      if (incomingLead[key] !== undefined && promoted[key] === undefined) {
        (fillMissing as Record<string, unknown>)[key] = incomingLead[key];
      }
    }
    if (input.notes?.trim() && !promoted.notes.trim()) {
      fillMissing.notes = input.notes.trim();
    }
    if (Object.keys(fillMissing).length > 0) {
      return updateGuestApplication(promoted.id, fillMissing) ?? promoted;
    }
    return promoted;
  }
  const ts = nowIso();
  const app: LocalApplication = {
    id: createLocalId(),
    jobId: createLocalId(),
    status,
    notes: input.notes?.trim() ?? '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: input.title.trim(),
    jobCompany: input.company.trim(),
    ...incomingLead,
    ...(url ? { sourceUrl: url } : { manualEntry: true as const }),
    ...(input.location?.trim() ? { capturedLocation: input.location.trim() } : {}),
    appliedAt: status === 'applied' ? appliedTime(input.appliedAt, ts) : null,
    createdAt: ts,
    updatedAt: ts,
  };
  store.update((prev) => [app, ...prev]);
  return app;
}

export function updateGuestApplication(
  id: string,
  patch: ApplicationPatch,
): LocalApplication | null {
  let updated: LocalApplication | null = null;
  const leadPatch = pickDefinedLeadFields(patch);
  store.update((prev) =>
    prev.map((app) => {
      if (app.id !== id) return app;
      const next: LocalApplication = {
        ...app,
        ...leadPatch,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        ...(patch.resumeId !== undefined
          ? { resumeId: patch.resumeId, resumeVariantId: null }
          : {}),
        ...(patch.resumeVariantId !== undefined ? { resumeVariantId: patch.resumeVariantId } : {}),
        updatedAt: nowIso(),
      };
      if (patch.status && patch.status !== app.status && patch.status !== 'no_response')
        next.pipelineActivityAt = next.updatedAt;
      if (patch.status && patch.status !== app.status) next.archived = false;
      if (patch.archived !== undefined) {
        next.archived = patch.archived;
        if (!patch.archived) next.historyReviewedAt = next.updatedAt;
      }
      if (patch.status === 'applied' && !next.appliedAt) {
        next.appliedAt = next.updatedAt;
      }
      updated = next;
      return next;
    }),
  );
  return updated;
}

export function deleteGuestApplication(id: string): boolean {
  const before = store.get().length;
  store.update((prev) => prev.filter((a) => a.id !== id));
  return store.get().length < before;
}

export function clearGuestApplications(): void {
  store.set([]);
}
