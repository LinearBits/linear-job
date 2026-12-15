import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';

/** How a connected Companion was built, as it last reported (`''` before it did). */
export type ExtensionClientBuild = '' | 'store' | 'dev' | 'workspace' | 'worker';

export interface ExtensionDevice {
  id: string;
  name: string;
  lastUsedAt: string | null;
  expiresAt: string;
  createdAt: string;
  clientVersion?: string | undefined;
  clientBuild?: ExtensionClientBuild | undefined;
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

/**
 * A one-minute, single-use code the Companion redeems for its own key, so the
 * key never crosses the page. `aiApply` grants that key AI Apply's runner scope.
 */
export async function createPairingCode(
  name: string,
  opts: { aiApply?: boolean } = {},
): Promise<{ code: string; expiresAt: string }> {
  const result = await extensionRequest<{ code?: unknown; expiresAt?: unknown } | null>(
    '/api/extension/v1/pairing-codes',
    { method: 'POST', body: JSON.stringify({ name, ...(opts.aiApply ? { aiApply: true } : {}) }) },
  );
  if (typeof result?.code !== 'string' || !result.code) {
    throw new Error('Invalid extension service response');
  }
  return {
    code: result.code,
    expiresAt: typeof result.expiresAt === 'string' ? result.expiresAt : '',
  };
}

/** Revokes every connected browser except `keepId` (this one); resolves how many. */
export async function revokeOtherExtensionDevices(keepId: string): Promise<number> {
  const result = await extensionRequest<{ revoked?: unknown } | null>(
    '/api/extension/v1/tokens/revoke-others',
    { method: 'POST', body: JSON.stringify({ keepId }) },
  );
  return typeof result?.revoked === 'number' ? result.revoked : 0;
}
