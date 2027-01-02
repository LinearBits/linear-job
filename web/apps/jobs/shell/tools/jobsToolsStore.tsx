import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import type { BuiltInJobsToolId } from '@jobs/lib/featureRegistry';
import { JobsToolsDrawer } from './JobsToolsDrawer';
import type { JobsToolContext, JobsToolRequest } from './jobsToolTypes';

export type { JobsToolContext, JobsToolRequest };

const OPEN_TOOL_EVENT = 'linear-jobs:open-tool-drawer';

interface JobsToolsState {
  request: JobsToolRequest | null;
  listeners: Set<() => void>;
}

const JOBS_TOOLS_TOKEN = createRuntimeToken<JobsToolsState>('jobs/tools-drawer');

function getState(runtime: AppRuntime): JobsToolsState {
  return runtime.get(JOBS_TOOLS_TOKEN, (rt) => {
    const state: JobsToolsState = { request: null, listeners: new Set() };
    rt.onAccountReset(() => {
      state.request = null;
      for (const listener of state.listeners) listener();
    });
    return state;
  });
}

function setRequest(runtime: AppRuntime, request: JobsToolRequest | null): void {
  const state = getState(runtime);
  state.request = request;
  for (const listener of state.listeners) listener();
}

/** Open any registered Linear Jobs elastic tool from any page, button, or palette. */
export function openJobsTool(toolId: BuiltInJobsToolId, context?: JobsToolContext): void {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(OPEN_TOOL_EVENT, { detail: { toolId, context } }));
}

export function JobsToolsHost() {
  const runtime = useAppRuntime();
  const state = getState(runtime);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<JobsToolRequest>).detail;
      if (!detail?.toolId) return;
      setRequest(runtime, { toolId: detail.toolId, context: detail.context });
    };
    window.addEventListener(OPEN_TOOL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_TOOL_EVENT, onOpen);
  }, [runtime]);

  const request = useSyncExternalStore(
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
  const selectTool = useCallback(
    (toolId: BuiltInJobsToolId) =>
      setRequest(runtime, { toolId, context: state.request?.context }),
    [runtime, state],
  );

  return request ? (
    <JobsToolsDrawer
      toolId={request.toolId}
      context={request.context}
      onSelectTool={selectTool}
      onClose={close}
    />
  ) : null;
}
