import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useGuestMigrationRefresh } from '@jobs/hooks/useGuestMigrationRefresh';
import { isGuestResumeId, listGuestResumeSummaries } from '@jobs/store/guestPersistence';
import {
  getResumeResult,
  listResumesResult,
  type Resume,
  type ResumeSummary,
} from './data/resumesApi';
import { summaryOf } from './library/resumeSummary';

const RESUME_PROCESS_POLL_MS = 2000;
const RESUME_PROCESS_POLL_MAX_MS = 60_000;

export function useResumeListState({
  loading,
  useLocalResumes,
  activeResume,
}: {
  loading: boolean;
  useLocalResumes: boolean;
  activeResume: Resume | null;
}) {
  const runtime = useAppRuntime();
  const [resumes, setResumes] = useState<ResumeSummary[]>([]);
  const [listLoaded, setListLoaded] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [listError, setListError] = useState('');
  const fetchRequestRef = useRef(0);

  const fetchResumes = useCallback(async () => {
    const requestId = ++fetchRequestRef.current;
    setFetching(true);
    setListError('');
    try {
      if (useLocalResumes) {
        const nextResumes = listGuestResumeSummaries();
        if (requestId === fetchRequestRef.current) setResumes(nextResumes);
      } else {
        const res = await listResumesResult();
        if (requestId !== fetchRequestRef.current) return;
        if (res.ok) setResumes(res.data);
        else setListError(res.error);
      }
    } catch {
      if (requestId === fetchRequestRef.current) {
        setListError('Could not load your résumés — please try again.');
      }
    } finally {
      if (requestId === fetchRequestRef.current) {
        setFetching(false);
        setListLoaded(true);
      }
    }
  }, [useLocalResumes]);

  useEffect(() => {
    if (!loading) void fetchResumes();
  }, [loading, fetchResumes]);

  // Starting the anonymous preview session can remount the library before the
  // import finishes. Reconcile the on-device list once that draft opens.
  const localEditorId =
    useLocalResumes && activeResume && isGuestResumeId(activeResume.id) ? activeResume.id : null;
  useEffect(() => {
    if (!localEditorId) return;
    const stored = listGuestResumeSummaries();
    if (stored.some((entry) => entry.id === localEditorId)) setResumes(stored);
  }, [localEditorId]);

  useEffect(
    () => () => {
      fetchRequestRef.current += 1;
    },
    [],
  );

  // Keep the switcher in sync while a saved file is reprocessed in the background.
  const processingIds = useMemo(
    () =>
      resumes
        .filter((r) => r.parseStatus === 'processing')
        .map((r) => r.id)
        .join(','),
    [resumes],
  );

  const pollStartedAtRef = useRef<number>(0);
  useEffect(() => {
    pollStartedAtRef.current = processingIds ? Date.now() : 0;
  }, [processingIds]);

  const pollEnabled = !useLocalResumes && Boolean(processingIds);
  const pollQuery = useQuery(
    {
      queryKey: ['resumes', 'list-process-poll', processingIds],
      enabled: pollEnabled,
      queryFn: async () => {
        const ids = processingIds.split(',');
        const results = await Promise.all(
          ids.map(async (id) => {
            const res = await getResumeResult(id);
            return res.ok ? res.data : null;
          }),
        );
        return results.filter(
          (r): r is Resume => r !== null && r.parseStatus !== 'processing',
        );
      },
      staleTime: 0,
      gcTime: 0,
      refetchInterval: () => {
        if (!pollEnabled) return false;
        if (Date.now() - pollStartedAtRef.current > RESUME_PROCESS_POLL_MAX_MS) return false;
        return RESUME_PROCESS_POLL_MS;
      },
    },
    runtime.queryClient,
  );

  useEffect(() => {
    const settled = pollQuery.data;
    if (!settled || settled.length === 0) return;
    setResumes((prev) =>
      prev.map((s) => {
        const done = settled.find((r) => r.id === s.id);
        return done ? summaryOf(done) : s;
      }),
    );
  }, [pollQuery.data]);

  const refreshAfterMigration = useCallback(() => {
    void fetchResumes();
  }, [fetchResumes]);
  useGuestMigrationRefresh(refreshAfterMigration);

  const sortedResumes = useMemo(
    () => [...resumes].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
    [resumes],
  );

  return {
    resumes,
    setResumes,
    sortedResumes,
    listLoaded,
    fetching,
    listError,
    fetchResumes,
  };
}
