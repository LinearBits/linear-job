import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { ConfirmDialog } from '@linearbits/sdk/ui';
import { holdDiscardQuestion } from '@jobs/hooks/confirmDiscard';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import type { JobsFeatureConfiguration, JobsSettingsFlags } from './featureConfiguration';

export interface JobsSettingsNavigation {
  readonly register: (guard: (leave: () => void) => void) => () => void;
  readonly navigate: (leave: () => void) => void;
  readonly hasDraft: () => boolean;
}

export const JobsSettingsNavigationContext = createContext<JobsSettingsNavigation | null>(null);

export function useJobsSettingsNavigation(): JobsSettingsNavigation | null {
  return useContext(JobsSettingsNavigationContext);
}

/** Register an in-workspace navigation guard while a form has unsaved edits. */
export function useJobsSettingsNavigationGuard(guard?: (leave: () => void) => void): void {
  const nav = useContext(JobsSettingsNavigationContext);
  useEffect(() => (guard && nav ? nav.register(guard) : undefined), [nav, guard]);
}

/**
 * Guards unsaved edits across both leave paths:
 * 1. Sidebar & in-settings links (shows a clean in-app ConfirmDialog).
 * 2. Outer Jobs header links, browser Back/Forward, reload and tab close (`useUnsavedGuard`).
 */
export function useJobsSettingsDraftGuard(
  dirty: boolean,
  body = 'Your changes to these settings have not been saved.',
): ReactElement | null {
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useUnsavedGuard(dirty);
  useEffect(() => (pendingLeave ? holdDiscardQuestion() : undefined), [pendingLeave]);

  const guard = useCallback((leave: () => void) => {
    if (!dirtyRef.current) {
      leave();
      return;
    }
    setPendingLeave(() => leave);
  }, []);

  useJobsSettingsNavigationGuard(dirty ? guard : undefined);

  if (!pendingLeave) return null;

  return (
    <ConfirmDialog
      open
      title="Leave without saving?"
      body={body}
      confirmLabel="Leave and discard"
      cancelLabel="Keep editing"
      tone="danger"
      onClose={() => setPendingLeave(null)}
      onConfirm={() => {
        const leave = pendingLeave;
        setPendingLeave(null);
        leave();
      }}
    />
  );
}

export interface JobsSettingsEnvironment {
  readonly signedIn: boolean;
  readonly loading: boolean;
  readonly readOnly: boolean;
  readonly flags: JobsSettingsFlags;
  readonly configuration: JobsFeatureConfiguration;
}

export const JobsSettingsEnvironmentContext = createContext<JobsSettingsEnvironment | null>(null);

export function useJobsSettingsEnvironment(): JobsSettingsEnvironment {
  const env = useContext(JobsSettingsEnvironmentContext);
  if (!env) {
    throw new Error('useJobsSettingsEnvironment must be used within JobsSettingsWorkspace.');
  }
  return env;
}
