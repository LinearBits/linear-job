import { useEffect } from 'react';
import type { Resume } from './data/resumesApi';
import { getResumeResult } from './data/resumesApi';
import { getGuestResumeAsApi, isGuestResumeId } from '@jobs/store/guestPersistence';
import {
  resumeIdFromSearch,
  type ResumeOpenTarget,
  type ResumeStudioView,
  viewFromSearch,
} from './useResumeStudioRouting';

export type UseResumeStudioUrlSyncArgs = {
  loading: boolean;
  searchParams: URLSearchParams;
  useLocalResumes: boolean;
  syncResumeSearch: (
    opts: { view: ResumeStudioView; resumeId?: string; q?: string },
    nav?: { replace?: boolean },
  ) => void;
  setView: (view: ResumeStudioView) => void;
  setActiveResume: (resume: Resume | null) => void;
  setOpenError: (error: string) => void;
  setOpening: (opening: { id: string; target: ResumeOpenTarget } | null) => void;
  editorDirtyRef: React.MutableRefObject<boolean>;
  focusedResumeCacheRef: React.MutableRefObject<Resume | null>;
  activeResumeRef: React.MutableRefObject<Resume | null>;
  openRequestRef: React.MutableRefObject<number>;
  /**
   * Asked before the URL moves the studio off the résumé being edited (Back,
   * Forward, a link). Returning false keeps the editor and its unsaved changes;
   * the caller is then responsible for putting the URL back.
   */
  confirmLeave?: (target: {
    view: ResumeStudioView;
    resumeId: string | null;
    search: URLSearchParams;
  }) => boolean;
};

/** Keep library / matches / directory / editor in sync with URL search params. */
export function useResumeStudioUrlSync({
  loading,
  searchParams,
  useLocalResumes,
  syncResumeSearch,
  setView,
  setActiveResume,
  setOpenError,
  setOpening,
  editorDirtyRef,
  focusedResumeCacheRef,
  activeResumeRef,
  openRequestRef,
  confirmLeave,
}: UseResumeStudioUrlSyncArgs) {
  useEffect(() => {
    if (loading) return;

    const urlView = viewFromSearch(searchParams);
    const resumeId = resumeIdFromSearch(searchParams);

    if (confirmLeave && !confirmLeave({ view: urlView, resumeId, search: searchParams })) return;

    if (urlView === 'directory') {
      setActiveResume(null);
      setOpening(null);
      editorDirtyRef.current = false;
      setView('directory');
      return;
    }

    if (
      urlView === 'hub' ||
      urlView === 'matches' ||
      urlView === 'parser' ||
      urlView === 'templates'
    ) {
      setActiveResume(null);
      setOpening(null);
      editorDirtyRef.current = false;
      setView(urlView);
      return;
    }

    if (!resumeId) {
      syncResumeSearch({ view: 'hub' }, { replace: true });
      return;
    }

    setView(urlView);

    if (activeResumeRef.current?.id === resumeId) {
      return;
    }

    const cached = focusedResumeCacheRef.current;
    if (cached?.id === resumeId) {
      setActiveResume(cached);
      return;
    }

    const requestId = ++openRequestRef.current;
    setOpenError('');
    setOpening({ id: resumeId, target: 'editor' });

    void (async () => {
      try {
        // Guest ids stay local even after sign-in (URL / active pointer may still
        // hold `local-…` until migration remaps them). Never GET the cloud API.
        if (isGuestResumeId(resumeId)) {
          const local = useLocalResumes ? getGuestResumeAsApi(resumeId) : null;
          if (requestId !== openRequestRef.current || activeResumeRef.current?.id === resumeId) {
            return;
          }
          if (!local) {
            setOpenError('Could not open this résumé — it may no longer exist on this device.');
            focusedResumeCacheRef.current = null;
            syncResumeSearch({ view: 'hub' }, { replace: true });
            return;
          }
          focusedResumeCacheRef.current = local;
          setActiveResume(local);
          return;
        }
        const res = await getResumeResult(resumeId);
        if (requestId !== openRequestRef.current || activeResumeRef.current?.id === resumeId) {
          return;
        }
        if (!res.ok) {
          setOpenError(res.error || 'Could not open this résumé — please try again.');
          focusedResumeCacheRef.current = null;
          syncResumeSearch({ view: 'hub' }, { replace: true });
          return;
        }
        focusedResumeCacheRef.current = res.data;
        setActiveResume(res.data);
      } catch {
        if (requestId !== openRequestRef.current || activeResumeRef.current?.id === resumeId) {
          return;
        }
        setOpenError('Could not open this résumé — please try again.');
        focusedResumeCacheRef.current = null;
        syncResumeSearch({ view: 'hub' }, { replace: true });
      } finally {
        // Clear even when the effect was cancelled — a newer open bumps
        // `openRequestRef`, so this can only ever retire its own spinner.
        if (requestId === openRequestRef.current) setOpening(null);
      }
    })();
  }, [
    loading,
    searchParams,
    useLocalResumes,
    syncResumeSearch,
    setView,
    setActiveResume,
    setOpenError,
    setOpening,
    editorDirtyRef,
    focusedResumeCacheRef,
    activeResumeRef,
    openRequestRef,
    confirmLeave,
  ]);
}
