import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetch = vi.fn();

vi.mock('@linearbits/shared/api/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@linearbits/shared/api/config')>()),
  apiServerHttpBase: () => 'https://api.example.test',
}));

import {
  createExtensionDevice,
  createPairingCode,
  listExtensionDevices,
  revokeOtherExtensionDevices,
} from './extensionApi';

function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(body),
  };
}

describe('extensionApi', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses the signed-in session without caching sensitive responses', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ devices: [] }));

    await listExtensionDevices();

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.test/api/extension/v1/tokens');
    expect(init.credentials).toBe('include');
    expect(init.cache).toBe('no-store');
    expect(new Headers(init.headers).get('Accept')).toBe('application/json');
  });

  it('sets JSON content type when creating a connection', async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        token: 'ljx_once-only',
        device: {
          id: 'device-1',
          name: 'Work browser',
          lastUsedAt: null,
          expiresAt: '2027-01-21T00:00:00Z',
          createdAt: '2026-07-21T00:00:00Z',
        },
      }),
    );

    await createExtensionDevice('Work browser');

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ name: 'Work browser' }));
  });

  it('asks for the AI Apply scope only when the key is for AI Apply', async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        token: 'ljx_once-only',
        device: {
          id: 'device-1',
          name: 'Work browser',
          lastUsedAt: null,
          expiresAt: '2027-01-21T00:00:00Z',
          createdAt: '2026-07-21T00:00:00Z',
        },
      }),
    );

    await createExtensionDevice('Work browser', { aiApply: true });
    await createExtensionDevice('Work browser', { aiApply: false });

    const bodies = mockFetch.mock.calls.map(([, init]) => (init as RequestInit).body);
    expect(bodies).toEqual([
      JSON.stringify({ name: 'Work browser', aiApply: true }),
      JSON.stringify({ name: 'Work browser' }),
    ]);
  });

  it('mints a pairing code with the AI Apply scope only when asked', async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({ code: 'ABCD-EFGH', expiresAt: '2026-12-15T10:01:00Z' }, true, 201),
    );

    await expect(createPairingCode('This Chrome', { aiApply: true })).resolves.toEqual({
      code: 'ABCD-EFGH',
      expiresAt: '2026-12-15T10:01:00Z',
    });
    await createPairingCode('This Chrome');

    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.test/api/extension/v1/pairing-codes');
    expect(init.method).toBe('POST');
    expect(init.cache).toBe('no-store');
    expect(mockFetch.mock.calls.map(([, i]) => (i as RequestInit).body)).toEqual([
      JSON.stringify({ name: 'This Chrome', aiApply: true }),
      JSON.stringify({ name: 'This Chrome' }),
    ]);
  });

  it('rejects a pairing-code response without a code', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ expiresAt: '2026-12-15T10:01:00Z' }));

    await expect(createPairingCode('This Chrome')).rejects.toThrow(
      'Invalid extension service response',
    );
  });

  it('revokes the other browsers, keeping this one, and reports how many', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ revoked: 3 }));

    await expect(revokeOtherExtensionDevices('device-1')).resolves.toBe(3);

    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.test/api/extension/v1/tokens/revoke-others');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ keepId: 'device-1' }));
  });

  it('rejects a malformed device-list response instead of presenting it as empty', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ devices: null }));

    await expect(listExtensionDevices()).rejects.toThrow('Invalid extension service response');
  });
});
