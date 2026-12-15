import { useEffect } from 'react';
import { leaveJustConfirmed, useReportUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';

/**
 * While `dirty`, an in-page view switch, a link that leaves the view, or the
 * browser's Back/Forward asks before dropping the edits, and a reload or tab
 * close shows the browser's leave prompt.
 */
export function useUnsavedGuard(dirty: boolean): void {
  useReportUnsavedEdits(dirty);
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
