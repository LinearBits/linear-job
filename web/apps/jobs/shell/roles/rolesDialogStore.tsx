import { useSyncExternalStore } from 'react';
import { RolesDialog } from './RolesDialog';

/**
 * One roles dialog for the whole module. The sidebar switcher also lives in
 * the mobile drawer, which unmounts on close, so the dialog cannot be its
 * child: the switcher asks for it here and the layout renders it.
 */
let request: { adding: boolean } | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function openRolesDialog(adding: boolean): void {
  request = { adding };
  emit();
}

function closeRolesDialog(): void {
  request = null;
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function RolesDialogHost() {
  const open = useSyncExternalStore(
    subscribe,
    () => request,
    () => null,
  );
  return open ? <RolesDialog startAdding={open.adding} onClose={closeRolesDialog} /> : null;
}
