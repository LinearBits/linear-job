import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { SetURLSearchParams } from 'react-router-dom';
import { confirmDiscard } from '@jobs/hooks/confirmDiscard';
import { leaveJustConfirmed } from '@jobs/hooks/useUnsavedEdits';
import type { Resume, ResumeSummary } from './data/resumesApi';
import type { ResumeEditorTab } from './ResumeEditor';
import {
  buildResumeSearch,
  viewFromSearch,
  type ResumeOpenTarget,
  type ResumeStudioView,
} from './useResumeStudioRouting';

export function useResumeStudioHandlers({
  setSearchParams,
  viewRef,
  activeResumeRef,
  editorDirtyRef,
  focusedResumeCacheRef,
  returnTargetRef,
  returnDirectoryQueryRef,
  setActiveResume,
  setOpenError,
  setEditorTab,
}: {
  setSearchParams: SetURLSearchParams;
  viewRef: MutableRefObject<ResumeStudioView>;
  activeResumeRef: MutableRefObject<Resume | null>;
  editorDirtyRef: MutableRefObject<boolean>;
  focusedResumeCacheRef: MutableRefObject<Resume | null>;
  returnTargetRef: MutableRefObject<'hub' | 'directory'>;
  returnDirectoryQueryRef: MutableRefObject<string>;
  setActiveResume: Dispatch<SetStateAction<Resume | null>>;
  setOpenError: (message: string) => void;
  setEditorTab: (tab: ResumeEditorTab) => void;
}) {
  const syncResumeSearch = useCallback(
    (
      opts: { view: ResumeStudioView; resumeId?: string; q?: string },
      nav: { replace?: boolean } = {},
    ) => {
      setSearchParams(
        (current) => {
          const params = buildResumeSearch(opts);
          if (opts.view === 'editor' && viewFromSearch(current) === 'matches') {
            for (const key of ['panel', 'application', 'variant']) {
              const value = current.get(key);
              if (value) params.set(key, value);
            }
          }
          return params;
        },
        { replace: nav.replace ?? false },
      );
    },
    [setSearchParams],
  );

  const pendingLeaveMessage = useCallback((): string | null => {
    if (leaveJustConfirmed()) return null;
    if (viewRef.current === 'editor' && editorDirtyRef.current) {
      return 'Discard unsaved changes to this résumé?';
    }
    return null;
  }, [editorDirtyRef, viewRef]);

  const discardPendingChanges = useCallback(() => {
    editorDirtyRef.current = false;
  }, [editorDirtyRef]);

  /** Runs `then` now, or once the reader agrees to drop the unsaved edits. */
  const afterDiscard = useCallback(
    (then: () => void) => {
      const message = pendingLeaveMessage();
      if (!message) {
        then();
        return;
      }
      void confirmDiscard(message).then((agreed) => {
        if (!agreed) return;
        discardPendingChanges();
        then();
      });
    },
    [discardPendingChanges, pendingLeaveMessage],
  );

  const askingRef = useRef(false);
  /** False keeps the open résumé: the URL goes back to it, and on a yes the wanted address opens. */
  const confirmLeave = useCallback(
    (target: {
      view: ResumeStudioView;
      resumeId: string | null;
      search: URLSearchParams;
    }): boolean => {
      const current = viewRef.current;
      const active = activeResumeRef.current;
      if (!active || current !== 'editor') return true;
      if (target.view === current && target.resumeId === active.id) return true;
      const message = pendingLeaveMessage();
      if (!message) return true;
      syncResumeSearch({ view: current, resumeId: active.id }, { replace: true });
      if (askingRef.current) return false;
      askingRef.current = true;
      void confirmDiscard(message).then((agreed) => {
        askingRef.current = false;
        if (!agreed) return;
        discardPendingChanges();
        setSearchParams(target.search, { replace: true });
      });
      return false;
    },
    [
      activeResumeRef,
      discardPendingChanges,
      pendingLeaveMessage,
      setSearchParams,
      syncResumeSearch,
      viewRef,
    ],
  );

  const handleEditorDirtyChange = useCallback(
    (dirty: boolean) => {
      editorDirtyRef.current = dirty;
    },
    [editorDirtyRef],
  );

  const refreshHeldResume = useCallback(
    (next: Resume) => {
      if (activeResumeRef.current?.id === next.id) setActiveResume(next);
      if (focusedResumeCacheRef.current?.id === next.id) focusedResumeCacheRef.current = next;
    },
    [activeResumeRef, focusedResumeCacheRef, setActiveResume],
  );

  const openDirectory = useCallback(
    (q = '') => {
      setOpenError('');
      editorDirtyRef.current = false;
      focusedResumeCacheRef.current = null;
      syncResumeSearch({ view: 'directory', q });
    },
    [editorDirtyRef, focusedResumeCacheRef, setOpenError, syncResumeSearch],
  );

  const openHub = useCallback(() => {
    setOpenError('');
    editorDirtyRef.current = false;
    focusedResumeCacheRef.current = null;
    syncResumeSearch({ view: 'hub' });
  }, [editorDirtyRef, focusedResumeCacheRef, setOpenError, syncResumeSearch]);

  const setDirectoryQuery = useCallback(
    (q: string) => {
      syncResumeSearch({ view: 'directory', q }, { replace: true });
    },
    [syncResumeSearch],
  );

  const enterFocusedResume = useCallback(
    (
      resume: Resume,
      target: ResumeOpenTarget,
      from: 'hub' | 'directory' = 'hub',
      returnQuery = '',
    ) => {
      returnTargetRef.current = from;
      returnDirectoryQueryRef.current = returnQuery;
      focusedResumeCacheRef.current = resume;
      if (target === 'tailor') setEditorTab('tailor');
      syncResumeSearch({ view: 'editor', resumeId: resume.id });
    },
    [
      focusedResumeCacheRef,
      returnDirectoryQueryRef,
      returnTargetRef,
      setEditorTab,
      syncResumeSearch,
    ],
  );

  return {
    syncResumeSearch,
    pendingLeaveMessage,
    discardPendingChanges,
    afterDiscard,
    confirmLeave,
    handleEditorDirtyChange,
    refreshHeldResume,
    openDirectory,
    openHub,
    setDirectoryQuery,
    enterFocusedResume,
  };
}

export function useResumeAutoOpen({
  loading,
  listLoaded,
  fetching,
  listError,
  searchParams,
  matchesResumeId,
  hubResumeId,
  sortedResumes,
  storedActiveId,
  failedOpenIdsRef,
  autoOpeningRef,
  returnTargetRef,
  returnDirectoryQueryRef,
  setEditorTab,
  syncResumeSearch,
}: {
  loading: boolean;
  listLoaded: boolean;
  fetching: boolean;
  listError: string;
  searchParams: URLSearchParams;
  matchesResumeId: string | null;
  hubResumeId: string | null;
  sortedResumes: ResumeSummary[];
  storedActiveId: string | null;
  failedOpenIdsRef: MutableRefObject<Set<string>>;
  autoOpeningRef: MutableRefObject<boolean>;
  returnTargetRef: MutableRefObject<'hub' | 'directory'>;
  returnDirectoryQueryRef: MutableRefObject<string>;
  setEditorTab: (tab: ResumeEditorTab) => void;
  syncResumeSearch: (
    opts: { view: ResumeStudioView; resumeId?: string; q?: string },
    nav?: { replace?: boolean },
  ) => void;
}) {
  useEffect(() => {
    if (loading || !listLoaded || fetching || listError) return;
    const urlView = viewFromSearch(searchParams);
    if (urlView !== 'hub' && urlView !== 'matches') return;
    const wanted = urlView === 'matches' ? matchesResumeId : hubResumeId;
    if (!wanted && urlView === 'hub') return;
    const candidates = sortedResumes.filter((r) => !failedOpenIdsRef.current.has(r.id));
    if (candidates.length === 0) return;
    const target =
      candidates.find((r) => r.id === wanted) ??
      (urlView === 'matches'
        ? (candidates.find((r) => r.id === storedActiveId) ?? candidates[0])
        : undefined);
    if (!target) return;
    if (urlView === 'matches') setEditorTab('matches');
    autoOpeningRef.current = true;
    returnTargetRef.current = 'hub';
    returnDirectoryQueryRef.current = '';
    syncResumeSearch({ view: 'editor', resumeId: target.id }, { replace: true });
  }, [
    autoOpeningRef,
    failedOpenIdsRef,
    fetching,
    hubResumeId,
    listError,
    listLoaded,
    loading,
    matchesResumeId,
    returnDirectoryQueryRef,
    returnTargetRef,
    searchParams,
    setEditorTab,
    sortedResumes,
    storedActiveId,
    syncResumeSearch,
  ]);
}
