import type { GuestResumeApi, GuestResumeMapping, GuestResumeSummary } from './types';
import { createSyncStore } from '@/store/createSyncStore';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { createGuestStoreLoadSave } from './guestStorePersistence';
import { createLocalId, isLocalId } from '@jobs/lib/persistence/localId';
import type { LocalResume } from './types';
import { isValidResume } from './validators';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import { nowIso } from '@jobs/lib/format';

type ResumesData = LocalResume[];

export function emptyResumeMapping(): GuestResumeMapping {
  return {
    contact: { name: '', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  };
}

const { load, save } = createGuestStoreLoadSave(STORAGE_KEYS.GUEST_RESUMES, isValidResume);

const store = createSyncStore<ResumesData>(STORAGE_KEYS.GUEST_RESUMES, load, save);

export function listGuestResumes(): LocalResume[] {
  return store.get();
}

export function listGuestResumeSummaries(): GuestResumeSummary[] {
  return listGuestResumes().map((r) => ({
    id: r.id,
    title: r.title,
    originalFilename: r.originalFilename,
    isPublic: r.isPublic,
    parseStatus: r.parseStatus,
    parseMode: r.parseMode,
    parseError: r.parseError,
    parseConfidence: r.parseDiagnostics?.diagnostics.confidence,
    updatedAt: r.updatedAt,
  }));
}

export function localResumeToApi(resume: LocalResume): GuestResumeApi {
  return {
    id: resume.id,
    ownerProfileId: '',
    title: resume.title,
    originalFilename: resume.originalFilename,
    contentType: resume.contentType,
    mapping: resume.mapping,
    isPublic: resume.isPublic,
    parseStatus: resume.parseStatus,
    parseMode: resume.parseMode,
    parseError: resume.parseError,
    parseDiagnostics: resume.parseDiagnostics,
    createdAt: resume.createdAt,
    updatedAt: resume.updatedAt,
  };
}

export function getGuestResume(id: string): LocalResume | null {
  return store.get().find((r) => r.id === id) ?? null;
}

export function getGuestResumeAsApi(id: string): GuestResumeApi | null {
  const resume = getGuestResume(id);
  return resume ? localResumeToApi(resume) : null;
}

export function createGuestResume(opts: {
  title: string;
  originalFilename: string;
  contentType: string;
  mapping?: GuestResumeMapping;
  isPublic?: boolean;
  parseStatus?: LocalResume['parseStatus'];
  parseMode?: LocalResume['parseMode'];
  parseError?: string | undefined;
  parseDiagnostics?: LocalResume['parseDiagnostics'];
}): LocalResume {
  if (store.get().length >= MAX_SOURCE_RESUMES) {
    throw new Error('resume_limit_reached');
  }
  const ts = nowIso();
  const resume: LocalResume = {
    id: createLocalId(),
    title: opts.title.trim() || 'Untitled resume',
    originalFilename: opts.originalFilename,
    contentType: opts.contentType,
    mapping: opts.mapping ?? emptyResumeMapping(),
    isPublic: opts.isPublic ?? false,
    ...(opts.parseStatus === undefined ? {} : { parseStatus: opts.parseStatus }),
    ...(opts.parseMode === undefined ? {} : { parseMode: opts.parseMode }),
    ...(opts.parseError === undefined ? {} : { parseError: opts.parseError }),
    ...(opts.parseDiagnostics === undefined ? {} : { parseDiagnostics: opts.parseDiagnostics }),
    createdAt: ts,
    updatedAt: ts,
  };
  store.update((prev) => [resume, ...prev]);
  return resume;
}

export function updateGuestResume(
  id: string,
  patch: {
    title?: string;
    mapping?: GuestResumeMapping;
    isPublic?: boolean;
    parseStatus?: LocalResume['parseStatus'];
    parseMode?: LocalResume['parseMode'];
    parseError?: string;
    parseDiagnostics?: LocalResume['parseDiagnostics'];
  },
): LocalResume | null {
  let updated: LocalResume | null = null;
  store.update((prev) =>
    prev.map((resume) => {
      if (resume.id !== id) return resume;
      const next: LocalResume = {
        ...resume,
        ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
        ...(patch.mapping !== undefined ? { mapping: patch.mapping } : {}),
        ...(patch.isPublic !== undefined ? { isPublic: patch.isPublic } : {}),
        ...(patch.parseStatus !== undefined ? { parseStatus: patch.parseStatus } : {}),
        ...(patch.parseMode !== undefined ? { parseMode: patch.parseMode } : {}),
        ...(patch.parseError !== undefined ? { parseError: patch.parseError } : {}),
        ...(patch.parseDiagnostics !== undefined
          ? { parseDiagnostics: patch.parseDiagnostics }
          : {}),
        updatedAt: nowIso(),
      };
      updated = next;
      return next;
    }),
  );
  return updated;
}

export function deleteGuestResume(id: string): boolean {
  const before = store.get().length;
  store.update((prev) => prev.filter((r) => r.id !== id));
  return store.get().length < before;
}

export function clearGuestResumes(): void {
  store.set([]);
}

export function isGuestResumeId(id: string): boolean {
  return isLocalId(id);
}
