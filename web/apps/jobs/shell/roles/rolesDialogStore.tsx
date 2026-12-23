import { useCallback, useEffect } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useSyncExternalStore } from 'react';
import { RolesDialog } from './RolesDialog';

/**
 * One roles dialog for the whole module. The sidebar switcher also lives in
 * the mobile drawer, which unmounts on close, so the dialog cannot be its
 * child: the switcher asks for it here and the layout renders it.
 */
const OPEN_EVENT = 'linear-jobs:open-roles-dialog';

interface RolesDialogState {
  request: { adding: boolean } | null;
  listeners: Set<() => void>;
}

const ROLES_DIALOG_TOKEN = createRuntimeToken<RolesDialogState>('jobs/roles-dialog');

function getState(runtime: AppRuntime): RolesDialogState {
  return runtime.get(ROLES_DIALOG_TOKEN, (rt) => {
    const state: RolesDialogState = { request: null, listeners: new Set() };
    rt.onAccountReset(() => {
      state.request = null;
      for (const listener of state.listeners) listener();
    });
    return state;
  });
}

function setRequest(runtime: AppRuntime, request: { adding: boolean } | null): void {
  const state = getState(runtime);
  state.request = request;
  for (const listener of state.listeners) listener();
}

export function openRolesDialog(adding: boolean): void {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { adding } }));
}

export function RolesDialogHost() {
  const runtime = useAppRuntime();
  const state = getState(runtime);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const adding = Boolean((event as CustomEvent<{ adding?: boolean }>).detail?.adding);
      setRequest(runtime, { adding });
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, [runtime]);

  const open = useSyncExternalStore(
    useCallback(
      (listener: () => void) => {
        state.listeners.add(listener);
        return () => {
          state.listeners.delete(listener);
        };
      },
      [state],
    ),
    () => state.request,
    () => null,
  );
  const close = useCallback(() => setRequest(runtime, null), [runtime]);
  return open ? <RolesDialog startAdding={open.adding} onClose={close} /> : null;
}
