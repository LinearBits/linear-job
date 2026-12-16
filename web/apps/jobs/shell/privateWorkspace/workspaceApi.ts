import { apiUrl, requestAbortScope } from '@linearbits/shared/api/request';
import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { WorkspaceFile } from './workspaceTypes';

const root = '/api/jobs/private-workspace';
const options = {
  cache: 'no-store',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
} as const;

export function checkAccess(signal: AbortSignal) {
  return apiRequestOrThrow<{ available: boolean }>(root + '/access', {
    ...options,
    signal,
  });
}

export async function loadWorkspace(signal: AbortSignal): Promise<WorkspaceFile[]> {
  const data = await apiRequestOrThrow<{
    version: number;
    files: WorkspaceFile[];
  }>(root, {
    ...options,
    signal,
  });
  if (data?.version !== 1 || !Array.isArray(data.files)) throw new Error('Invalid workspace');
  return data.files;
}

function fileId(file: WorkspaceFile) {
  if (!/^[a-f0-9]{32}$/.test(file.id)) throw new Error('Invalid file id');
  return file.id;
}

export function downloadUrl(file: WorkspaceFile) {
  return apiUrl(root + '/files/' + fileId(file));
}

function trackerRequest<T>(
  file: WorkspaceFile,
  action: 'seal' | 'open',
  body: object,
  signal: AbortSignal,
) {
  return apiRequestOrThrow<T>(root + '/tracker/' + fileId(file) + '/' + action, {
    ...options,
    referrerPolicy: 'same-origin',
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });
}

export async function sealTracker(file: WorkspaceFile, changes: unknown[], signal: AbortSignal) {
  const data = await trackerRequest<{ sealed: string }>(file, 'seal', { changes }, signal);
  if (!data?.sealed || !/^[A-Za-z0-9+/]{38,}={0,2}$/.test(data.sealed))
    throw new Error('Invalid draft');
  return data.sealed;
}

export async function openTracker(file: WorkspaceFile, sealed: string, signal: AbortSignal) {
  const data = await trackerRequest<{ changes: unknown }>(file, 'open', { sealed }, signal);
  return data?.changes;
}

export async function readFile(file: WorkspaceFile, signal: AbortSignal): Promise<Blob> {
  const scope = requestAbortScope(signal, 120_000);
  try {
    const response = await fetch(downloadUrl(file), {
      ...options,
      credentials: 'include',
      signal: scope.signal,
    });
    if (!response.ok) throw new Error('Private file unavailable');
    const data = await response.blob();
    if (data.size !== file.size) throw new Error('Incomplete download');
    return data;
  } finally {
    scope.cleanup();
  }
}

export async function readText(file: WorkspaceFile, signal: AbortSignal) {
  return (await readFile(file, signal)).text();
}
