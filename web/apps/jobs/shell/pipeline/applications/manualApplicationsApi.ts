import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import type { ApplicationLeadFields } from '@jobs/lib/types/jobTypes';
import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';

export interface ManualApplicationInput extends Omit<ApplicationLeadFields, 'snoozedUntil'> {
  title: string;
  company: string;
  location?: string;
  url?: string;
  status?: ApplicationStatus;
  notes?: string;
  /** The posting's text, kept with the role and scored against the main résumé. */
  description?: string;
  /** Adds the role although the same job is already saved. */
  separate?: boolean;
}

/** The job a typed-in one turned out to be. */
export interface TrackedJob {
  application: Application;
  /** False for the very same posting link, which is only ever saved once. */
  canAddSeparately: boolean;
}

export type ManualApplicationResult =
  | { ok: true; data: Application }
  | { ok: false; status: number; error: string; tracked?: TrackedJob };

/** Adds a job typed in by hand, unless the pipeline already has it (`tracked`). */
export async function createManualApplication(
  input: ManualApplicationInput,
): Promise<ManualApplicationResult> {
  let tracked: TrackedJob | undefined;
  const result = await platformFetchResult<{ application?: Application }>(
    '/api/jobs/applications/manual',
    {
      method: 'POST',
      body: JSON.stringify(input),
      onErrorBody: (body) => {
        const envelope = body as { code?: unknown; fields?: Partial<TrackedJob> };
        const fields = envelope?.fields;
        if (envelope?.code !== 'already_tracked' || !fields?.application?.id) return;
        tracked = {
          application: fields.application,
          canAddSeparately: fields.canAddSeparately === true,
        };
      },
    },
  );
  if (result.ok && result.data?.application) {
    notifyApplicationsChanged([result.data.application.id]);
    return { ok: true, data: result.data.application };
  }
  if (result.ok) {
    return { ok: false, status: 200, error: 'The server did not return the application.' };
  }
  return {
    ok: false,
    status: result.status,
    error: result.error,
    ...(tracked ? { tracked } : {}),
  };
}
