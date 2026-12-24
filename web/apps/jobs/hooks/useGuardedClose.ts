import { useCallback, useEffect, useMemo, useRef } from 'react';
import { confirmDiscard } from './confirmDiscard';
import type { PanelContextValue } from './panelContext';
import { grantExit } from './useUnsavedEdits';
import { useUnsavedGuard } from './useUnsavedGuard';

export interface GuardedCloseProps {
  /** The form inside has edits that are not saved. */
  dirty?: boolean | undefined;
  /** What the "Discard changes?" question says is lost. */
  discardBody?: string | undefined;
  /** A save is running: closing waits for it. */
  busy?: boolean | undefined;
}

/**
 * How a panel that may hold a form closes. While `dirty`, or while a form inside
 * calls `useUnsavedGuard(true)`, closing asks once, and links, Back/Forward and a
 * reload are guarded too; while `busy` it stays open. Give the result to
 * `PanelContext.Provider` around the panel.
 */
export function useGuardedClose(
  onClose: () => void,
  {
    dirty = false,
    discardBody = 'Your edits have not been saved.',
    busy = false,
  }: GuardedCloseProps = {},
): PanelContextValue {
  useUnsavedGuard(dirty);
  const latest = useRef({ onClose, dirty, discardBody, busy });
  latest.current = { onClose, dirty, discardBody, busy };
  const unsavedInside = useRef(0);
  const revokeExit = useRef<(() => void) | null>(null);
  const takeBackExit = useCallback(() => {
    revokeExit.current?.();
    revokeExit.current = null;
  }, []);
  useEffect(() => takeBackExit, [takeBackExit]);
  // A panel can stay mounted once it has closed: the edits going is what ends its way out.
  const dropIfClean = useCallback(() => {
    if (!latest.current.dirty && unsavedInside.current === 0) takeBackExit();
  }, [takeBackExit]);
  useEffect(dropIfClean, [dirty, dropIfClean]);
  const close = useCallback(async (leave?: () => void) => {
    if (latest.current.busy) return;
    if (latest.current.dirty || unsavedInside.current > 0) {
      if (!(await confirmDiscard(latest.current.discardBody))) return;
      revokeExit.current = grantExit();
    }
    (leave ?? latest.current.onClose)();
  }, []);
  const holdUnsaved = useCallback(() => {
    unsavedInside.current += 1;
    return () => {
      unsavedInside.current -= 1;
      dropIfClean();
    };
  }, [dropIfClean]);
  return useMemo(() => ({ close, busy, holdUnsaved }), [busy, close, holdUnsaved]);
}
