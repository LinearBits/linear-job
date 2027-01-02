import { serviceApiUrl } from '@linearbits/shared/api';
import { currentAccountSession } from '@/lib/session/accountSession';
import { publishSessionUnauthorized } from '@/lib/session/sessionSignal';
import { reportBackendFailure } from '@/lib/network/backendStatus';
import { isRecord } from '@/lib/utils/isRecord';
import type { AIProviderId } from '@/lib/integrations/aiProviderLabels';
import {
  AI_PROVIDER_CATALOG,
  DEFAULT_CUSTOM_ENDPOINT_PRESETS,
  STORAGE_PROVIDER_CATALOG,
  isCustomEndpointProvider,
  isKeyOptionalProvider,
  type AIProviderDefinition,
  type AIProviderIntegrationStatus,
  type CustomEndpointPreset,
  type StorageIntegrationStatus,
  type StorageProviderDefinition,
  type StorageProviderId,
} from './profileIntegrationsCatalog';
import {
  isAIProviderId,
  isStorageProviderId,
  normalizeCatalog,
  normalizeProfileIntegrations,
  type AIFeatureRouteConfig,
  type IntegrationCatalog,
  type ProfileIntegrations,
} from './profileIntegrationsResponse';

export type { AIProviderId };
export {
  AI_PROVIDER_CATALOG,
  DEFAULT_CUSTOM_ENDPOINT_PRESETS,
  STORAGE_PROVIDER_CATALOG,
  isCustomEndpointProvider,
  isKeyOptionalProvider,
  isStorageProviderId,
  type AIFeatureRouteConfig,
  type AIProviderDefinition,
  type AIProviderIntegrationStatus,
  type CustomEndpointPreset,
  type IntegrationCatalog,
  type ProfileIntegrations,
  type StorageIntegrationStatus,
  type StorageProviderDefinition,
  type StorageProviderId,
};

type Failure = { ok: false; status: number; error: string };
export type ProfileIntegrationsResult = { ok: true; data: ProfileIntegrations } | Failure;

const INTEGRATIONS_PATH = '/api/profiles/me/integrations';

async function send(
  path: string,
  init: { method?: 'GET' | 'PUT' | 'PATCH' | 'DELETE' | 'POST'; body?: object; timeoutMs?: number },
): Promise<{ ok: true; status: number; body: unknown } | Failure> {
  const signal = currentAccountSession().signal;
  try {
    const res = await fetch(serviceApiUrl('core', path), {
      method: init.method ?? 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal,
      ...(init.body
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) }
        : {}),
    });
    if (signal.aborted) return { ok: false, status: 0, error: 'Request audience changed' };
    if (res.status === 401) publishSessionUnauthorized(path);
    else if (res.status >= 500) reportBackendFailure(path.split(/[?#]/)[0] ?? path, res.status);
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const msg =
        isRecord(body) && typeof body.detail === 'string'
          ? body.detail
          : isRecord(body) && typeof body.error === 'string'
            ? body.error
            : `Request failed (${res.status})`;
      return { ok: false, status: res.status, error: msg };
    }
    return { ok: true, status: res.status, body };
  } catch {
    return { ok: false, status: 0, error: 'Network error' };
  }
}

async function integrationsCall(
  path: string,
  init: Parameters<typeof send>[1] = {},
): Promise<ProfileIntegrationsResult> {
  const res = await send(path, init);
  if (!res.ok) return res;
  const data = normalizeProfileIntegrations(res.body);
  return data
    ? { ok: true, data }
    : { ok: false, status: res.status, error: 'Unexpected response' };
}

function emitChanged(res: ProfileIntegrationsResult): ProfileIntegrationsResult {
  if (res.ok && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('linearbits:ai-provider-changed'));
  }
  return res;
}

export function getProfileIntegrations(): Promise<ProfileIntegrationsResult> {
  return integrationsCall(INTEGRATIONS_PATH);
}

export async function getIntegrationCatalog(): Promise<IntegrationCatalog | null> {
  const res = await send('/api/integrations/catalog', {});
  return res.ok ? normalizeCatalog(res.body) : null;
}

export function connectAIProvider(input: {
  provider: AIProviderId;
  apiKey: string;
  model: string;
  baseUrl?: string;
  label?: string;
  activate?: boolean;
}): Promise<ProfileIntegrationsResult> {
  if (!isAIProviderId(input.provider)) {
    return Promise.resolve({ ok: false, status: 400, error: 'Unsupported AI provider.' });
  }
  const body: Record<string, unknown> = {
    apiKey: input.apiKey.trim(),
    model: input.model.trim(),
    activate: input.activate ?? false,
    ...(isCustomEndpointProvider(input.provider) && input.baseUrl?.trim()
      ? { baseUrl: input.baseUrl.trim() }
      : {}),
    ...(input.label?.trim() ? { label: input.label.trim() } : {}),
  };
  return integrationsCall(`${INTEGRATIONS_PATH}/ai/${encodeURIComponent(input.provider)}`, {
    method: 'PUT',
    body,
    timeoutMs: 30_000,
  }).then(emitChanged);
}

export function updateAIProviderModel(
  provider: AIProviderId,
  model: string,
  extra?: { baseUrl?: string; label?: string },
): Promise<ProfileIntegrationsResult> {
  return integrationsCall(`${INTEGRATIONS_PATH}/ai/${encodeURIComponent(provider)}`, {
    method: 'PATCH',
    body: {
      model: model.trim(),
      ...(extra?.baseUrl !== undefined ? { baseUrl: extra.baseUrl.trim() } : {}),
      ...(extra?.label !== undefined ? { label: extra.label.trim() } : {}),
    },
    timeoutMs: 30_000,
  }).then(emitChanged);
}

export function verifyAIProvider(provider: AIProviderId): Promise<ProfileIntegrationsResult> {
  return integrationsCall(`${INTEGRATIONS_PATH}/ai/${encodeURIComponent(provider)}/verify`, {
    method: 'POST',
    timeoutMs: 30_000,
  }).then(emitChanged);
}

export function disconnectAIProvider(provider: AIProviderId): Promise<ProfileIntegrationsResult> {
  return integrationsCall(`${INTEGRATIONS_PATH}/ai/${encodeURIComponent(provider)}`, {
    method: 'DELETE',
  }).then(emitChanged);
}

export function activateAIProvider(
  provider: AIProviderId | 'platform',
): Promise<ProfileIntegrationsResult> {
  return integrationsCall(`${INTEGRATIONS_PATH}/ai/runtime`, {
    method: 'PATCH',
    body: { provider },
  }).then(emitChanged);
}

export function updateAIFeatureRoutes(
  routes: Record<string, AIFeatureRouteConfig>,
): Promise<ProfileIntegrationsResult> {
  return integrationsCall(`${INTEGRATIONS_PATH}/ai/routes`, {
    method: 'PUT',
    body: { routes },
  }).then(emitChanged);
}
