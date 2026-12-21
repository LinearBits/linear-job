import {
  createApplication,
  listApplications,
  updateApplication,
  type Application,
  type ApplicationPatch,
} from '@jobs/shell/jobs/data/jobsApi';
import { createManualApplication } from '@jobs/shell/pipeline/applications/manualApplicationsApi';
import { isStagePromotion } from '@jobs/lib/types/pipelineStageOrder';
import {
  createResumeFromMapping,
  getResumeAiRoute,
  listResumesResult,
  updateResume,
  uploadResume,
} from '@jobs/shell/resumes/data/resumesApi';
import { createAnswer, createCoverLetter } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { upsertApplicationByUrl } from '@jobs/shell/pipeline/applications/applicationsByUrlApi';
import { claimGuestNotes } from '@jobs/shell/deviceNotes/deviceNotesLocal';
import { uploadAwaitingNotes } from '@jobs/shell/deviceNotes/deviceNotesSync';
import {
  claimLocalSavedSearches,
  loadLocalSavedSearches,
} from '@jobs/store/guestPersistence/savedSearchesLocal';
import { setHubActiveResume } from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';
import { forgetResumeHistory } from '@jobs/shell/resumes/history/resumeHistory';
import { forgetTargetJob } from '@jobs/shell/resumes/studio/targetJob';
import {
  claimGuestApplications,
  deleteGuestApplication,
  listGuestApplications,
} from '@jobs/store/guestPersistence/applicationsStore';
import {
  claimGuestResumes,
  deleteGuestResume,
  getGuestResume,
  listGuestResumeIdsOnDevice,
  listGuestResumes,
} from '@jobs/store/guestPersistence/resumesStore';
import {
  deleteGuestResumeFile,
  getGuestResumeFile,
} from '@jobs/store/guestPersistence/resumeFiles';
import {
  claimGuestCoverLetters,
  deleteGuestCoverLetter,
  listGuestCoverLetters,
} from '@jobs/store/guestPersistence/coverLettersStore';
import {
  claimGuestAnswers,
  deleteGuestAnswer,
  listGuestAnswers,
} from '@jobs/store/guestPersistence/answersStore';
import { isLocalId } from '@/store/guestPersistence/localId';
import { isAnotherOpening } from './isAnotherOpening';
import { shouldPreserveServerParsedMapping } from './migrateGuestResumeHelpers';
import type {
  LocalApplication,
  LocalResume,
  MigrationResult,
} from '@jobs/store/guestPersistence/types';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { readStorageJson, removeStorageValue, writeStorageJson } from '@/store/persistence/storage';
import { countLabel } from '@/lib/utils/plural';

/*
 * Guest migration coverage (sign-in sync), run by Learn's app-wide migrator
 * through `jobsGuestMigrator`:
 * - pipeline applications (catalog jobs, and links captured from other sites),
 * - résumés (+ their files) when the plan includes résumé storage,
 * - cover letters and answers,
 * - saved searches → the account's saved searches, with any presets older
 *   clients left in the `jobs.savedSearches` settings namespace,
 * - role notes and the interview prep pad, joined with the account's copies.
 *
 * Whatever a pass leaves on the device is stamped with the account it ran for:
 * hidden from signed-out lists, skipped by any other account's pass, and still
 * migrated by that account's next pass.
 */

export interface MigrateGuestOptions {
  canResumes: boolean;
  /** The account being migrated into. */
  userId: string;
}

/** Cloud UUID for a guest resume id, or undefined when it must not be sent. */
function cloudResumeId(
  localId: string | null | undefined,
  localToCloud: Map<string, string>,
): string | undefined {
  if (!localId) return undefined;
  const mapped = localToCloud.get(localId);
  if (mapped) return mapped;
  // Never PUT a guest `local-…` id onto a cloud application / saved search.
  if (isLocalId(localId)) return undefined;
  return localId;
}

/** Remap (or clear) the hub active-resume pointer after uploads assign cloud ids. */
function remapHubActiveResume(localToCloud: Map<string, string>, owner: string): void {
  const stored = readStorageJson<string | null | undefined>(
    STORAGE_KEYS.HUB_ACTIVE_RESUME,
    undefined,
    (value): value is string | null | undefined =>
      value === undefined || value === null || typeof value === 'string',
  );
  if (typeof stored !== 'string' || !isLocalId(stored)) return;
  const cloudId = localToCloud.get(stored);
  if (cloudId) {
    setHubActiveResume(cloudId);
    return;
  }
  // Stale guest pointer with no remaining local resume — drop it so match-count
  // / studio URL sync never GETs /api/resumes/local-….
  if (!listGuestResumes(owner).some((r) => r.id === stored)) {
    setHubActiveResume(null);
  }
}

function guestApplicationPatch(
  guest: LocalApplication,
  server: Application,
  created: boolean,
  resumeIdMap: Map<string, string>,
): ApplicationPatch {
  const patch: ApplicationPatch = {};
  if (
    guest.status !== server.status &&
    (created || isStagePromotion(server.status, guest.status))
  ) {
    patch.status = guest.status;
  }
  const guestNotes = guest.notes.trim();
  const serverNotes = (server.notes ?? '').trim();
  if (guestNotes && !`\n\n${serverNotes}\n\n`.includes(`\n\n${guestNotes}\n\n`)) {
    patch.notes = serverNotes ? `${server.notes}\n\n${guestNotes}` : guest.notes;
  }

  const resumeId = cloudResumeId(guest.resumeId, resumeIdMap);
  if (resumeId && !server.resumeId && !server.resumeVariantId) patch.resumeId = resumeId;
  if (
    guest.resumeVariantId &&
    !isLocalId(guest.resumeVariantId) &&
    !server.resumeVariantId &&
    (!server.resumeId || server.resumeId === resumeId)
  ) {
    patch.resumeVariantId = guest.resumeVariantId;
  }
  return patch;
}

async function migrateApplications(
  resumeIdMap: Map<string, string>,
  owner: string,
): Promise<{ migrated: number; failed: number }> {
  const local = listGuestApplications(owner);
  if (local.length === 0) return { migrated: 0, failed: 0 };

  const existing = new Map<string, Application>();
  const pageSize = 100;
  const maxPages = 50;
  for (let page = 0; page < maxPages; page++) {
    const batch = await listApplications({ limit: pageSize, offset: page * pageSize });
    for (const app of batch.applications) existing.set(app.jobId, app);
    if (batch.applications.length < pageSize) break;
  }

  let migrated = 0;
  let failed = 0;
  const joined = new Set<string>();
  for (const app of local) {
    let server = existing.get(app.jobId);
    let created = false;
    // A link captured from another careers site has no catalog job: save it by
    // its URL. Demo fixtures have neither and stay local.
    if (isLocalId(app.jobId) && app.manualEntry && !app.sourceUrl) {
      const typed = {
        title: app.jobTitle,
        company: app.jobCompany,
        status: app.status,
        notes: app.notes,
        ...(app.capturedLocation ? { location: app.capturedLocation } : {}),
      };
      let captured = await createManualApplication(typed);
      if (!captured.ok && captured.tracked && isAnotherOpening(app, captured.tracked, joined)) {
        captured = await createManualApplication({ ...typed, separate: true });
      }
      // Already saved in the account: the guest copy only moves that one forward.
      server = captured.ok ? captured.data : captured.tracked?.application;
      if (!server) {
        failed++;
        continue;
      }
      joined.add(server.id);
      created = captured.ok;
    } else if (isLocalId(app.jobId)) {
      if (!app.sourceUrl) continue;
      const captured = await upsertApplicationByUrl({
        url: app.sourceUrl,
        title: app.jobTitle,
        company: app.jobCompany,
        ...(app.capturedLocation ? { location: app.capturedLocation } : {}),
        status: app.status === 'saved' ? 'saved' : 'applied',
      });
      if (!captured.ok) {
        failed++;
        continue;
      }
      server = captured.data;
      created = captured.created !== false;
    } else if (!server) {
      const res = await createApplication(app.jobId, app.status);
      if (!res.ok) {
        failed++;
        continue;
      }
      server = res.data;
      created = res.created !== false;
    }

    const patch = guestApplicationPatch(app, server, created, resumeIdMap);
    const needsPatch = Object.keys(patch).length > 0;
    if (needsPatch) {
      const updated = await updateApplication(server.id, {
        ...patch,
        expectedUpdatedAt: server.updatedAt,
      });
      if (!updated.ok) {
        failed++;
        continue;
      }
      server = updated.data;
    }
    existing.set(app.jobId, server);
    const current = listGuestApplications(owner).find((item) => item.id === app.id);
    if (current && JSON.stringify(current) !== JSON.stringify(app)) {
      failed++;
      continue;
    }
    if (current) deleteGuestApplication(app.id);
    if (created || needsPatch) migrated++;
  }
  return { migrated, failed };
}

async function migrateResumes(owner: string): Promise<{
  migrated: number;
  failed: number;
  retained: number;
  localToCloud: Map<string, string>;
}> {
  const local = listGuestResumes(owner);
  const localToCloud = new Map<string, string>();
  if (local.length === 0) return { migrated: 0, failed: 0, retained: 0, localToCloud };

  // Other accounts' entries, kept in every write below: `uploaded` holds only this account's.
  const mine = new Set(local.map((resume) => resume.id));
  const others = Object.fromEntries(
    Object.entries(readResumeUploads()).filter(([id]) => !mine.has(id)),
  );
  const uploaded = await accountResumeUploads(mine);
  const migratedIds: string[] = [];
  let migrated = 0;
  let failed = 0;
  let canParseFiles: boolean | undefined;
  for (const resume of local) {
    const file = await getGuestResumeFile(resume.id);
    let cloudId = uploaded[resume.id];
    let createdFromMapping = false;
    let serverResume: { mapping?: unknown; parseStatus?: string | undefined } | undefined;
    if (!cloudId) {
      // Keep older guest files on this device until the signed-in account has a key.
      if (file && canParseFiles === undefined) {
        const route = await getResumeAiRoute();
        canParseFiles =
          route.ok && route.data.available && ['byok', 'platform'].includes(route.data.source);
      }
      if (file && !canParseFiles) {
        failed++;
        continue;
      }
      const res = file
        ? await uploadResume(file, { title: resume.title, isPublic: resume.isPublic })
        : await createResumeFromMapping({
            title: resume.title,
            mapping: resume.mapping,
            isPublic: resume.isPublic,
          });
      if (!res.ok || !res.resume?.id) {
        failed++;
        continue;
      }
      if (file) serverResume = res.resume;
      cloudId = res.resume.id;
      createdFromMapping = !file;
      uploaded[resume.id] = cloudId;
      saveResumeUploads({ ...others, ...uploaded });
    }

    const preserveServerMapping = Boolean(
      serverResume && shouldPreserveServerParsedMapping(resume.mapping, serverResume),
    );
    const updated =
      createdFromMapping ||
      (await updateResume(cloudId, {
        title: resume.title,
        ...(preserveServerMapping ? {} : { mapping: resume.mapping }),
        isPublic: resume.isPublic,
      }));
    if (!updated) {
      failed++;
      continue;
    }

    migrated++;
    if (!guestResumeUnchanged(resume, owner)) {
      failed++;
      continue;
    }
    if (file) {
      const sourceDeleted = await deleteGuestResumeFile(resume.id);
      if (!sourceDeleted) {
        failed++;
        continue;
      }
      if (!guestResumeUnchanged(resume, owner)) {
        failed++;
        continue;
      }
    }
    migratedIds.push(resume.id);
    if (cloudId) localToCloud.set(resume.id, cloudId);
  }
  let deleted = 0;
  for (const id of migratedIds) {
    if (!deleteGuestResume(id)) {
      failed++;
      continue;
    }
    deleted++;
    // Its drafts and history hold the résumé's text, now only in the account.
    forgetResumeHistory(id);
    forgetTargetJob(id);
  }
  const kept = new Set(listGuestResumes(owner).map((resume) => resume.id));
  const onDevice = new Set(listGuestResumeIdsOnDevice());
  // Another account's leftovers keep their entries for that account's own retry.
  const othersUploads = Object.entries(others).filter(([id]) => onDevice.has(id) && !kept.has(id));
  saveResumeUploads(
    Object.fromEntries([
      ...othersUploads,
      ...Object.entries(uploaded).filter(([id]) => kept.has(id)),
    ]),
  );
  remapHubActiveResume(localToCloud, owner);
  return { migrated, failed, retained: local.length - deleted, localToCloud };
}

function guestResumeUnchanged(snapshot: LocalResume, owner: string): boolean {
  const current = getGuestResume(snapshot.id, owner);
  return !current || JSON.stringify(current) === JSON.stringify(snapshot);
}

const isUploadLedger = (value: unknown): value is Record<string, string> =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.values(value).every((id) => typeof id === 'string');

/**
 * Guest résumés already uploaded, by guest id. A step after the upload can fail
 * (the mapping write, local cleanup) and the résumé stays for a retry, which
 * then updates that copy instead of uploading another. A copy this account no
 * longer lists (deleted there, or another account's) is uploaded again.
 */
function readResumeUploads(): Record<string, string> {
  return readStorageJson<Record<string, string>>(
    STORAGE_KEYS.GUEST_RESUME_UPLOADS,
    {},
    isUploadLedger,
  );
}

/** This pass's entries (guest ids in `ids`) whose upload the account still lists. */
async function accountResumeUploads(ids: ReadonlySet<string>): Promise<Record<string, string>> {
  const stored = Object.fromEntries(
    Object.entries(readResumeUploads()).filter(([id]) => ids.has(id)),
  );
  if (Object.keys(stored).length === 0) return {};
  const account = await listResumesResult();
  if (!account.ok) return stored;
  const live = new Set(account.data.map((resume) => resume.id));
  return Object.fromEntries(Object.entries(stored).filter(([, cloudId]) => live.has(cloudId)));
}

function saveResumeUploads(uploaded: Record<string, string>): void {
  if (Object.keys(uploaded).length > 0) {
    writeStorageJson(STORAGE_KEYS.GUEST_RESUME_UPLOADS, uploaded);
  } else {
    removeStorageValue(STORAGE_KEYS.GUEST_RESUME_UPLOADS);
  }
}

/**
 * The server's limits for library text, in characters (code points). It
 * refuses longer text rather than cutting it, so a guest draft past a limit is
 * cut here; otherwise every sign-in would retry the same refused copy forever.
 */
const SERVER_LIMITS = { question: 2000, answer: 2000, letter: 20000 } as const;

function fitServerLimit(text: string, max: number): string {
  const chars = Array.from(text.trim());
  return chars.length > max ? chars.slice(0, max).join('').trimEnd() : text;
}

async function migrateCoverLetters(owner: string): Promise<{ migrated: number; failed: number }> {
  const local = listGuestCoverLetters(owner);
  if (local.length === 0) return { migrated: 0, failed: 0 };
  const migratedIds: string[] = [];
  let migrated = 0;
  let failed = 0;
  for (const letter of local) {
    try {
      await createCoverLetter({
        // Demo job fixtures are not cloud UUIDs.
        ...(letter.jobId && !isLocalId(letter.jobId) ? { jobId: letter.jobId } : {}),
        ...(letter.jobTitle ? { jobTitle: letter.jobTitle } : {}),
        ...(letter.jobCompany ? { jobCompany: letter.jobCompany } : {}),
        title: letter.title,
        body: fitServerLimit(letter.body, SERVER_LIMITS.letter),
        tone: letter.tone,
      });
      migrated++;
      migratedIds.push(letter.id);
    } catch {
      failed++; // keep local draft for retry
    }
  }
  for (const id of migratedIds) deleteGuestCoverLetter(id);
  return { migrated, failed };
}

async function migrateAnswers(owner: string): Promise<{ migrated: number; failed: number }> {
  const local = listGuestAnswers(owner);
  if (local.length === 0) return { migrated: 0, failed: 0 };
  const migratedIds: string[] = [];
  let migrated = 0;
  let failed = 0;
  for (const answer of local) {
    try {
      await createAnswer({
        category: answer.category,
        question: fitServerLimit(answer.question, SERVER_LIMITS.question),
        answer: fitServerLimit(answer.answer, SERVER_LIMITS.answer),
        isDefault: answer.isDefault,
      });
      migrated++;
      migratedIds.push(answer.id);
    } catch {
      failed++; // keep local draft for retry
    }
  }
  for (const id of migratedIds) deleteGuestAnswer(id);
  return { migrated, failed };
}

/** The ids of every record this pass may move, so only those are stamped. */
function passRecordIds(owner: string) {
  const ids = (items: { id: string }[]) => new Set(items.map((item) => item.id));
  return {
    applications: ids(listGuestApplications(owner)),
    resumes: ids(listGuestResumes(owner)),
    coverLetters: ids(listGuestCoverLetters(owner)),
    answers: ids(listGuestAnswers(owner)),
    savedSearches: ids(loadLocalSavedSearches(owner)),
  };
}

function claimPassRecords(owner: string, pass: ReturnType<typeof passRecordIds>): void {
  claimGuestResumes(owner, pass.resumes);
  claimGuestApplications(owner, pass.applications);
  claimGuestCoverLetters(owner, pass.coverLetters);
  claimGuestAnswers(owner, pass.answers);
  claimLocalSavedSearches(owner, pass.savedSearches);
}

export async function migrateGuestData(opts: MigrateGuestOptions): Promise<MigrationResult> {
  const owner = opts.userId;
  const pass = passRecordIds(owner);
  // Before the first await: a pass for another account started meanwhile, or a
  // signed-out list while this one is still running, must already see them as this account's.
  claimPassRecords(owner, pass);
  claimGuestNotes(owner);
  try {
    // Resumes first so application patches can remap local resume ids to cloud ids.
    const localResumeCount = pass.resumes.size;
    const skippedResumes = !opts.canResumes && localResumeCount > 0;
    const resumeMigration = opts.canResumes
      ? await migrateResumes(owner)
      : {
          migrated: 0,
          failed: 0,
          retained: localResumeCount,
          localToCloud: new Map<string, string>(),
        };
    if (!opts.canResumes) {
      // Still clear a dangling local pointer when entitlements block upload — the
      // cloud repo cannot open it, and leaving it triggers match-count / studio GETs.
      remapHubActiveResume(new Map(), owner);
    }

    const applications = await migrateApplications(resumeMigration.localToCloud, owner);
    const coverLetters = await migrateCoverLetters(owner);
    const answers = await migrateAnswers(owner);
    // Server-side saved searches were retired in Zero-Crawl Career OS; do not
    // call the removed `/api/jobs/saved-searches` endpoint (404) on sign-in.
    const savedSearches = 0;
    const notes = await uploadAwaitingNotes(owner).catch(() => ({
      uploaded: 0,
      failed: 1,
      refused: 0,
    }));

    return {
      applications: applications.migrated,
      failedApplications: applications.failed,
      resumes: resumeMigration.migrated,
      failedResumes: resumeMigration.failed,
      retainedResumes: resumeMigration.retained,
      coverLetters: coverLetters.migrated,
      failedCoverLetters: coverLetters.failed,
      answers: answers.migrated,
      failedAnswers: answers.failed,
      savedSearches,
      notes: notes.uploaded,
      failedNotes: notes.failed,
      refusedNotes: notes.refused,
      skippedResumes,
    };
  } finally {
    // Safety net: a record the pass rewrote unstamped is stamped again.
    claimPassRecords(owner, pass);
  }
}

export function buildMigrationMessage(result: MigrationResult): string | null {
  const parts: string[] = [];
  if (result.applications > 0) parts.push(countLabel(result.applications, 'tracked job'));
  if (result.resumes > 0) parts.push(countLabel(result.resumes, 'résumé'));
  if (result.coverLetters > 0) parts.push(countLabel(result.coverLetters, 'cover letter'));
  if (result.answers > 0) parts.push(countLabel(result.answers, 'answer'));
  if (result.savedSearches > 0) {
    parts.push(countLabel(result.savedSearches, 'saved search', 'saved searches'));
  }
  if (result.notes > 0) parts.push(countLabel(result.notes, 'note'));

  const messages: string[] = [];
  if (parts.length > 0) {
    const saved =
      parts.length === 1
        ? parts[0]!
        : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
    messages.push(`Saved ${saved} to your account.`);
  }

  // Failed rows stay in guest storage and go up on the next sign-in.
  const stayed = (count: number, one: string) =>
    `${countLabel(count, one)} couldn’t be saved yet and ${count === 1 ? 'stays' : 'stay'} on this device.`;
  if (result.failedApplications > 0) {
    messages.push(stayed(result.failedApplications, 'tracked job'));
  }
  if (result.failedCoverLetters > 0) {
    messages.push(stayed(result.failedCoverLetters, 'cover letter'));
  }
  if (result.failedAnswers > 0) messages.push(stayed(result.failedAnswers, 'answer'));
  if (result.failedNotes > 0) messages.push(stayed(result.failedNotes, 'note'));
  const refused = result.refusedNotes ?? 0;
  if (refused > 0) {
    messages.push(
      `${countLabel(refused, 'note')} ${refused === 1 ? 'is' : 'are'} too long or over your account’s note limit, so ${refused === 1 ? 'it stays' : 'they stay'} on this device; open ${refused === 1 ? 'it' : 'them'} to see what to trim.`,
    );
  }

  const retained = result.retainedResumes;
  const remain = retained === 1 ? 'remains' : 'remain';
  if (result.failedResumes > 0) {
    messages.push(
      `${countLabel(result.failedResumes, 'résumé')} ${result.failedResumes === 1 ? 'needs' : 'need'} attention; ` +
        `${countLabel(retained, 'résumé')} ${remain} safely on this device.`,
    );
  } else if (result.skippedResumes) {
    messages.push(
      `Your ${countLabel(retained, 'résumé')} ${retained === 1 ? 'stays' : 'stay'} on this device until your plan includes résumé storage.`,
    );
  } else if (retained > 0) {
    messages.push(`${countLabel(retained, 'résumé')} ${remain} on this device.`);
  }
  return messages.length > 0 ? messages.join(' ') : null;
}
