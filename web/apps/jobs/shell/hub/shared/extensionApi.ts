import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';

export interface ExtensionDevice {
  id: string;
  name: string;
  lastUsedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

/** Connection-key reads and writes: signed-in session, never cached (keys are secrets). */
function extensionRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  return apiRequestOrThrow<T>(path, { ...init, headers, cache: 'no-store' });
}

export async function listExtensionDevices(): Promise<ExtensionDevice[]> {
  const result = await extensionRequest<{ devices: ExtensionDevice[] } | null>(
    '/api/extension/v1/tokens',
  );
  if (!Array.isArray(result?.devices)) throw new Error('Invalid extension service response');
  return result.devices;
}

/** `aiApply` also grants the key AI Apply's runner scope (`apply:run`). */
export async function createExtensionDevice(
  name: string,
  opts: { aiApply?: boolean } = {},
): Promise<{ token: string; device: ExtensionDevice }> {
  return extensionRequest('/api/extension/v1/tokens', {
    method: 'POST',
    body: JSON.stringify({ name, ...(opts.aiApply ? { aiApply: true } : {}) }),
  });
}

export async function revokeExtensionDevice(id: string): Promise<void> {
  await extensionRequest(`/api/extension/v1/tokens/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
