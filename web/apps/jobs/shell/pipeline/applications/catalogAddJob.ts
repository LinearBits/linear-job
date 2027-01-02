import { isStagePromotion } from '@jobs/shell/hub/applications/pipelineMeta';
import {
  createApplication,
  fetchJob,
  type Application,
  type ApplicationPatch,
  type ApplicationStatus,
} from '@jobs/shell/jobs/data/jobsApi';
import {
  createGuestApplicationByJobId,
  guestApplicationToApi,
  updateGuestApplication,
} from '@jobs/store/guestPersistence';
import type { AddJobOptions, PipelineMutationResult } from './pipelineTypes';

function buildCatalogLeadPatch(
  leadFields: AddJobOptions['leadFields'],
  existing: Pick<
    Application,
    | 'notes'
    | 'priority'
    | 'leadSource'
    | 'employmentType'
    | 'contractType'
    | 'workMode'
    | 'compMin'
    | 'compMax'
    | 'compCurrency'
    | 'compUnit'
    | 'nextFollowUpAt'
    | 'nextAction'
  >,
): ApplicationPatch {
  if (!leadFields) return {};
  const next: ApplicationPatch = {};
  if (leadFields.priority && !existing.priority) next.priority = leadFields.priority;
  if (leadFields.leadSource && !existing.leadSource) next.leadSource = leadFields.leadSource;
  if (leadFields.employmentType && !existing.employmentType) {
    next.employmentType = leadFields.employmentType;
  }
  if (leadFields.contractType && !existing.contractType) {
    next.contractType = leadFields.contractType;
  }
  if (leadFields.workMode && !existing.workMode) next.workMode = leadFields.workMode;
  if (leadFields.compMin !== undefined && existing.compMin === undefined) {
    next.compMin = leadFields.compMin;
  }
  if (leadFields.compMax !== undefined && existing.compMax === undefined) {
    next.compMax = leadFields.compMax;
  }
  if (leadFields.compCurrency && !existing.compCurrency) {
    next.compCurrency = leadFields.compCurrency;
  }
  if (leadFields.compUnit && !existing.compUnit) next.compUnit = leadFields.compUnit;
  if (leadFields.nextFollowUpAt && !existing.nextFollowUpAt) {
    next.nextFollowUpAt = leadFields.nextFollowUpAt;
  }
  if (leadFields.nextAction && !existing.nextAction) next.nextAction = leadFields.nextAction;
  const incomingNotes = leadFields.notes?.trim();
  const currentNotes = existing.notes?.trim() ?? '';
  if (incomingNotes && !`\n\n${currentNotes}\n\n`.includes(`\n\n${incomingNotes}\n\n`)) {
    next.notes = currentNotes ? `${existing.notes}\n\n${incomingNotes}` : incomingNotes;
  }
  return next;
}

export async function executeCatalogAddJob(params: {
  signedIn: boolean;
  jobId: string;
  options: AddJobOptions;
  rows: readonly Application[];
  added: (row: Application, created?: boolean) => void;
  patch: (
    id: string,
    patch: ApplicationPatch,
    base?: Application,
  ) => Promise<PipelineMutationResult>;
}): Promise<PipelineMutationResult> {
  const { signedIn, jobId, options, rows, added, patch } = params;
  // A stage only ever moves a tracked job forward: re-adding (an import, say)
  // must not take an Offer back to Applied or reopen a closed role. Saved is
  // what a new row starts as, so sending it could only move a row back.
  let status = options.status === 'saved' ? undefined : options.status;
  const current =
    options.tracked !== undefined
      ? options.tracked
      : rows.find((row) => row.jobId === jobId)?.status;
  if (status && current && !isStagePromotion(current, status)) status = undefined;
  const appliedAt = status === 'applied' ? options.appliedAt : undefined;

  if (signedIn) {
    let targetApp = options.existingApplicationId
      ? rows.find((row) => row.id === options.existingApplicationId)
      : undefined;
    let createdFlag: boolean | undefined = false;
    let previous: ApplicationStatus | undefined = current ?? undefined;
    if (!targetApp && !options.existingApplicationId) {
      const result = await createApplication(jobId, status, appliedAt);
      if (!result.ok) {
        return {
          ok: false,
          error: result.status === 404 ? 'That posting is no longer listed.' : result.error,
        };
      }
      targetApp = result.data;
      createdFlag = result.created;
      previous = rows.find((row) => row.id === result.data.id)?.status ?? current ?? undefined;
      added(result.data, result.created);
    }
    const targetId = targetApp?.id ?? options.existingApplicationId!;
    if (options.resumeId && targetApp?.resumeId !== options.resumeId) {
      const saved = await patch(
        targetId,
        {
          resumeId: options.resumeId,
          ...(targetApp?.resumeVariantId ? { resumeVariantId: null } : {}),
        },
        targetApp,
      );
      if (!saved.ok || saved.application?.resumeId !== options.resumeId) {
        return {
          ok: false,
          error:
            'The job is on your tracker, but the selected résumé was not attached.' +
            (saved.ok ? '' : ' ' + saved.error),
          ...(targetApp ? { application: targetApp } : {}),
        };
      }
      if (saved.application) targetApp = saved.application;
    }
    const leadPatch = buildCatalogLeadPatch(
      options.leadFields,
      targetApp ?? ({ notes: '' } as Application),
    );
    if (Object.keys(leadPatch).length > 0) {
      const saved = await patch(targetId, leadPatch, targetApp);
      if (!saved.ok || saved.resolution === 'theirs') {
        return {
          ok: false,
          error:
            'The job is on your tracker, but its imported details were not saved.' +
            (saved.ok ? '' : ' ' + saved.error),
          ...(targetApp ? { application: targetApp } : {}),
        };
      }
      if (saved.application) targetApp = saved.application;
    }
    return {
      ok: true,
      ...(createdFlag === undefined ? {} : { created: createdFlag }),
      status: targetApp?.status ?? status ?? 'saved',
      ...(targetApp ? { application: targetApp } : {}),
      ...(previous ? { previous } : {}),
    };
  }

  const known = rows.find((row) => row.jobId === jobId)?.status;
  const job = await fetchJob(jobId);
  if (!job.ok) return { ok: false, error: 'That posting is no longer listed.' };
  const created = createGuestApplicationByJobId(
    jobId,
    job.job.title,
    job.job.companyName,
    status ?? 'saved',
    appliedAt,
  );
  const guestLeadPatch = buildCatalogLeadPatch(options.leadFields, created);
  const finalGuest =
    Object.keys(guestLeadPatch).length > 0
      ? (updateGuestApplication(created.id, guestLeadPatch) ?? created)
      : created;
  const row = guestApplicationToApi(finalGuest);
  added(row);
  return {
    ok: true,
    created: !known,
    status: row.status,
    application: row,
    ...(known ? { previous: known } : {}),
  };
}
