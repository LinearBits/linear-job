import { useContext, useEffect } from 'react';
import { PanelContext } from './panelContext';
import { leaveJustConfirmed, useReportUnsavedEdits } from './useUnsavedEdits';

/**
 * While `dirty`, an in-page view switch, a link that leaves the view, or the
 * browser's Back/Forward asks before dropping the edits, and a reload or tab
 * close shows the browser's leave prompt. Inside a sheet or dialog, closing it
 * asks too.
 */
export function useUnsavedGuard(dirty: boolean): void {
  useReportUnsavedEdits(dirty);
  const holdUnsaved = useContext(PanelContext)?.holdUnsaved;
  useEffect(() => (dirty ? holdUnsaved?.() : undefined), [dirty, holdUnsaved]);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // A link off the page the user just agreed to follow: do not ask twice.
      if (leaveJustConfirmed()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
}
