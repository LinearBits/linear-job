import { ApiRequestError, apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { PrivateState } from './privateFollowUps';
import type { WorkspaceFile } from './workspaceTypes';

const root = '/api/jobs/private-workspace';
const options = (profileId: string, signal: AbortSignal) =>
  ({
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'X-Jobs-Profile': profileId },
    signal,
  }) as const;

export type Reminders = {
  initialized: boolean;
  due: number;
  overdue: number;
  revision: number;
};

export type SyncedState = {
  revision: number;
  file: WorkspaceFile;
  state: PrivateState;
};

export function accessDenied(error: unknown) {
  return error instanceof ApiRequestError && [401, 403, 404].includes(error.status);
}

export function readReminders(profileId: string, today: string, signal: AbortSignal) {
  return apiRequestOrThrow<Reminders>(
    root + '/reminders?today=' + encodeURIComponent(today),
    options(profileId, signal),
  );
}

export async function readPrivateState(profileId: string, signal: AbortSignal) {
  const data = await apiRequestOrThrow<
    SyncedState | (Omit<SyncedState, 'state'> & { state: null })
  >(root + '/follow-ups', options(profileId, signal));
  if (
    data?.file?.role !== 'tracker' ||
    !Number.isSafeInteger(data.revision) ||
    (data.revision === 0 ? data.state !== null : data.state?.version !== 1)
  ) {
    throw new Error('Invalid private tracker');
  }
  return data;
}

export async function writePrivateState(
  profileId: string,
  { file, revision, state }: SyncedState,
  signal: AbortSignal,
) {
  const data = await apiRequestOrThrow<{ revision: number }>(root + '/follow-ups', {
    ...options(profileId, signal),
    referrerPolicy: 'same-origin',
    method: 'POST',
    body: JSON.stringify({
      fileId: file.id,
      sha256: file.sha256,
      revision,
      state,
    }),
  });
  if (data?.revision !== revision + 1) throw new Error('Invalid tracker revision');
  return data.revision;
}
