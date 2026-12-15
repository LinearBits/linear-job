import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const ToolbarSlot = createContext<HTMLElement | null>(null);

/** The Writing Kit hub hands its command row's tool slot to the view below it. */
export const WritingKitToolbarProvider = ToolbarSlot.Provider;

/**
 * Lifts a view's own controls (search, filters, its primary action) into the
 * Writing Kit command row, so a view opens on that one row. Outside the hub
 * (a dialog, a test) there is no slot and `fallback` renders in place.
 */
export function WritingKitToolbar({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const slot = useContext(ToolbarSlot);
  return slot ? createPortal(children, slot) : <>{fallback}</>;
}

/** Whether the view renders inside the hub (its controls move to the command row). */
export function useInWritingKit(): boolean {
  return useContext(ToolbarSlot) !== null;
}
