import { useEffect, useRef, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { usePrivateReminders } from './PrivateReminders';
import { todayISO } from './TrackerBook';
import { changeFollowUp, privateItems, type PrivateAction } from './privateFollowUps';
import {
  accessDenied,
  readPrivateState,
  writePrivateState,
  type SyncedState,
} from './privateTrackerApi';
import { notifyPrivateChanges } from './privateTrackerEvents';

type Snapshot = { identity: string; data: SyncedState };

// Only an open queue fetches the application details. The summary's revision
// invalidates them across devices without downloading the full tracker on a timer.
export function usePrivateFollowUps(open: boolean) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: 'always', retry: false, staleTime: 0, gcTime: 0 },
        },
      }),
  );
  const summary = usePrivateReminders();
  const identity = open && summary.status === 'ready' ? summary.identity : null;
  const { profileId, reminders, revoke } = summary;
  const revision = reminders?.revision;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failure, setFailure] = useState<'error'>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const loadedData = identity && snapshot?.identity === identity ? snapshot.data : undefined;
  useEffect(() => {
    setSnapshot(undefined);
    setFailure(undefined);
    setError('');
    setBusy(false);
    return () => {
      operation.current?.abort();
      operation.current = null;
    };
  }, [identity]);

  const shouldLoad = Boolean(
    identity && profileId && revision && !busy && !(loadedData && loadedData.revision >= revision),
  );
  const followUpsQuery = useQuery(
    {
      queryKey: ['private', 'followUps', identity, profileId, revision],
      enabled: shouldLoad,
      staleTime: 0,
      gcTime: 0,
      queryFn: async ({ signal }): Promise<SyncedState> => {
        const { state, file, revision: latest } = await readPrivateState(profileId!, signal);
        if (!state || latest < revision!) throw new Error('Missing private tracker');
        return { state, file, revision: latest };
      },
    },
    queryClient,
  );
  const data = loadedData ?? (shouldLoad ? followUpsQuery.data : undefined);

  useEffect(() => {
    if (!shouldLoad || !identity) return;
    if (followUpsQuery.isError) {
      setSnapshot(undefined);
      if (accessDenied(followUpsQuery.error)) revoke();
      else setFailure('error');
      return;
    }
    if (followUpsQuery.data) {
      setSnapshot({ identity, data: followUpsQuery.data });
      setFailure(undefined);
      setError('');
    }
  }, [
    followUpsQuery.data,
    followUpsQuery.dataUpdatedAt,
    followUpsQuery.error,
    followUpsQuery.errorUpdatedAt,
    followUpsQuery.isError,
    identity,
    revoke,
    shouldLoad,
  ]);

  async function act(row: number, action: PrivateAction) {
    if (!identity || !profileId || !data || operation.current || document.hidden) return false;
    const request = new AbortController();
    operation.current = request;
    const { signal } = request;
    setBusy(true);
    setError('');
    try {
      const state = changeFollowUp(data.state, row, action, todayISO());
      const latest = await writePrivateState(profileId, { ...data, state }, signal);
      if (signal.aborted) return false;
      setSnapshot({ identity, data: { file: data.file, revision: latest, state } });
      notifyPrivateChanges();
      return true;
    } catch (reason) {
      if (signal.aborted) return false;
      if (accessDenied(reason)) {
        setSnapshot(undefined);
        revoke();
      } else {
        setError(
          reason instanceof ApiRequestError && reason.status === 409
            ? 'This tracker changed elsewhere. Copy your edits and reload to review the latest version.'
            : 'Couldn’t save the reminder. Try again.',
        );
      }
      return false;
    } finally {
      if (!signal.aborted) {
        operation.current = null;
        setBusy(false);
      }
    }
  }

  const status = !open
    ? 'hidden'
    : summary.status !== 'ready'
      ? summary.status
      : (failure ?? (data ? 'ready' : 'loading'));
  return {
    status,
    retry: summary.retry,
    busy,
    error,
    items: privateItems(data?.state.applications ?? [], summary.today),
    act,
  };
}
