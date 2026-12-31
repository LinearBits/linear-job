import { isRecord } from '@/lib/utils/isRecord';
import type { AIProviderId } from '@/lib/integrations/aiProviderLabels';
import {
  AI_PROVIDER_CATALOG,
  DEFAULT_CUSTOM_ENDPOINT_PRESETS,
  STORAGE_PROVIDER_CATALOG,
  type AIProviderDefinition,
  type AIProviderIntegrationStatus,
  type CustomEndpointPreset,
  type OpenAIIntegrationStatus,
  type StorageIntegrationStatus,
  type StorageProviderDefinition,
  type StorageProviderId,
} from './profileIntegrationsCatalog';

const AI_PROVIDER_IDS = new Set<string>(AI_PROVIDER_CATALOG.map(({ id }) => id));
const STORAGE_PROVIDER_IDS = new Set<string>(STORAGE_PROVIDER_CATALOG.map(({ id }) => id));

export function isAIProviderId(value: unknown): value is AIProviderId {
  return typeof value === 'string' && AI_PROVIDER_IDS.has(value);
}

export function isStorageProviderId(value: unknown): value is StorageProviderId {
  return typeof value === 'string' && STORAGE_PROVIDER_IDS.has(value);
}

export interface AIFeatureRouteConfig {
  provider: string;
  model: string;
}

export interface ProfileIntegrations {
  openai: OpenAIIntegrationStatus;
  ai?: {
    activeProvider?: AIProviderId;
    providers: AIProviderIntegrationStatus[];
    disabledProviders?: string[];
    routes?: Record<string, AIFeatureRouteConfig>;
  };
  storage?: { activeProvider?: StorageProviderId; providers: StorageIntegrationStatus[] };
}

export interface IntegrationCatalog {
  aiProviders: AIProviderDefinition[];
  customPresets?: CustomEndpointPreset[];
  localEndpointsAllowed?: boolean;
  storageProviders: StorageProviderDefinition[];
}

function pickOptionalStrings<K extends string>(
  raw: Record<string, unknown>,
  keys: readonly K[],
): Partial<Record<K, string>> | null {
  const out: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const value = raw[key];
    if (value !== undefined && typeof value !== 'string') return null;
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function normalizeAIStatus(raw: unknown): AIProviderIntegrationStatus | null {
  if (!isRecord(raw)) return null;
  const { provider, configured, model, active, hasKey } = raw;
  const opt = pickOptionalStrings(raw, ['hint', 'updatedAt', 'baseUrl', 'label'] as const);
  if (
    !opt ||
    !isAIProviderId(provider) ||
    typeof configured !== 'boolean' ||
    typeof model !== 'string' ||
    !model.trim() ||
    typeof active !== 'boolean' ||
    (hasKey !== undefined && typeof hasKey !== 'boolean')
  ) {
    return null;
  }
  return {
    provider,
    configured,
    ...(typeof hasKey === 'boolean' ? { hasKey } : {}),
    model: model.trim(),
    active,
    ...opt,
  };
}

function normalizeStorageStatus(raw: unknown): StorageIntegrationStatus | null {
  if (!isRecord(raw)) return null;
  const { provider, configured, authKind, active, scopes } = raw;
  const opt = pickOptionalStrings(raw, ['hint', 'accountLabel', 'tokenExpiresAt', 'updatedAt']);
  if (
    !opt ||
    !isStorageProviderId(provider) ||
    typeof configured !== 'boolean' ||
    (authKind !== 'oauth' && authKind !== 's3') ||
    typeof active !== 'boolean' ||
    (scopes !== undefined && (!Array.isArray(scopes) || scopes.some((s) => typeof s !== 'string')))
  ) {
    return null;
  }
  const config =
    raw.config === undefined
      ? undefined
      : isRecord(raw.config)
        ? pickOptionalStrings(raw.config, ['endpoint', 'region', 'bucket', 'prefix'] as const)
        : null;
  if (config === null) return null;
  return {
    provider,
    configured,
    authKind,
    active,
    ...opt,
    ...(config === undefined ? {} : { config }),
    ...(scopes === undefined ? {} : { scopes: scopes as string[] }),
  };
}

function normalizeProviderList<T extends { provider: string }>(
  raw: unknown,
  normalize: (value: unknown) => T | null,
): T[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of raw) {
    const status = normalize(item);
    if (!status || seen.has(status.provider)) return null;
    seen.add(status.provider);
    out.push(status);
  }
  return out;
}

/** The one shape check every read and write answer goes through. */
export function normalizeProfileIntegrations(value: unknown): ProfileIntegrations | null {
  if (!isRecord(value) || !isRecord(value.openai)) return null;
  const openaiOpt = pickOptionalStrings(value.openai, ['hint'] as const);
  const { configured } = value.openai;
  if (!openaiOpt || typeof configured !== 'boolean') return null;
  const result: ProfileIntegrations = { openai: { configured, ...openaiOpt } };
  if (value.ai !== undefined) {
    if (!isRecord(value.ai)) return null;
    const providers = normalizeProviderList(value.ai.providers, normalizeAIStatus);
    const activeProvider = value.ai.activeProvider;
    if (!providers || (activeProvider !== undefined && !isAIProviderId(activeProvider))) {
      return null;
    }
    const disabledProviders = Array.isArray(value.ai.disabledProviders)
      ? value.ai.disabledProviders.filter((p): p is string => typeof p === 'string')
      : undefined;
    let routes: Record<string, AIFeatureRouteConfig> | undefined;
    if (isRecord(value.ai.routes)) {
      routes = {};
      for (const [feat, r] of Object.entries(value.ai.routes)) {
        if (isRecord(r) && typeof r.provider === 'string' && typeof r.model === 'string') {
          routes[feat] = { provider: r.provider, model: r.model };
        }
      }
    }
    result.ai = {
      providers,
      ...(activeProvider === undefined ? {} : { activeProvider }),
      ...(disabledProviders === undefined ? {} : { disabledProviders }),
      ...(routes === undefined ? {} : { routes }),
    };
  }
  if (value.storage !== undefined) {
    if (!isRecord(value.storage)) return null;
    const providers = normalizeProviderList(value.storage.providers, normalizeStorageStatus);
    const activeProvider = value.storage.activeProvider;
    if (!providers || (activeProvider !== undefined && !isStorageProviderId(activeProvider))) {
      return null;
    }
    result.storage = { providers, ...(activeProvider === undefined ? {} : { activeProvider }) };
  }
  return result;
}

export function normalizeCatalog(value: unknown): IntegrationCatalog | null {
  if (!isRecord(value) || !Array.isArray(value.aiProviders)) return null;
  if (!Array.isArray(value.storageProviders)) return null;
  const aiProviders: AIProviderDefinition[] = [];
  for (const raw of value.aiProviders) {
    if (
      !isRecord(raw) ||
      !isAIProviderId(raw.id) ||
      typeof raw.label !== 'string' ||
      typeof raw.defaultModel !== 'string' ||
      typeof raw.keyPlaceholder !== 'string' ||
      typeof raw.description !== 'string'
    ) {
      return null;
    }
    const category =
      raw.category === 'cloud' || raw.category === 'local' || raw.category === 'custom'
        ? raw.category
        : undefined;
    const suggestedModels = Array.isArray(raw.suggestedModels)
      ? raw.suggestedModels.filter((m): m is string => typeof m === 'string')
      : undefined;
    const keyPrefixes = Array.isArray(raw.keyPrefixes)
      ? raw.keyPrefixes.filter((p): p is string => typeof p === 'string')
      : undefined;
    aiProviders.push({
      id: raw.id,
      label: raw.label,
      ...(category !== undefined ? { category } : {}),
      defaultModel: raw.defaultModel,
      ...(suggestedModels !== undefined ? { suggestedModels } : {}),
      keyPlaceholder: raw.keyPlaceholder,
      ...(keyPrefixes !== undefined ? { keyPrefixes } : {}),
      ...(typeof raw.requiresKey === 'boolean' ? { requiresKey: raw.requiresKey } : {}),
      ...(typeof raw.requiresBaseUrl === 'boolean' ? { requiresBaseUrl: raw.requiresBaseUrl } : {}),
      ...(typeof raw.defaultBaseUrl === 'string' ? { defaultBaseUrl: raw.defaultBaseUrl } : {}),
      ...(typeof raw.createKeyUrl === 'string' ? { createKeyUrl: raw.createKeyUrl } : {}),
      description: raw.description,
    });
  }
  const customPresets: CustomEndpointPreset[] = [];
  if (Array.isArray(value.customPresets)) {
    for (const preset of value.customPresets) {
      if (
        isRecord(preset) &&
        typeof preset.id === 'string' &&
        typeof preset.label === 'string' &&
        typeof preset.baseUrl === 'string' &&
        typeof preset.defaultModel === 'string' &&
        typeof preset.description === 'string'
      ) {
        const presetModels = Array.isArray(preset.suggestedModels)
          ? preset.suggestedModels.filter((m): m is string => typeof m === 'string')
          : undefined;
        customPresets.push({
          id: preset.id,
          label: preset.label,
          baseUrl: preset.baseUrl,
          defaultModel: preset.defaultModel,
          ...(presetModels !== undefined ? { suggestedModels: presetModels } : {}),
          ...(typeof preset.createKeyUrl === 'string' ? { createKeyUrl: preset.createKeyUrl } : {}),
          description: preset.description,
        });
      }
    }
  }
  const storageProviders: StorageProviderDefinition[] = [];
  for (const raw of value.storageProviders) {
    if (
      !isRecord(raw) ||
      !isStorageProviderId(raw.id) ||
      typeof raw.label !== 'string' ||
      (raw.authKind !== 'oauth' && raw.authKind !== 's3') ||
      typeof raw.description !== 'string' ||
      typeof raw.available !== 'boolean'
    ) {
      return null;
    }
    storageProviders.push({
      id: raw.id,
      label: raw.label,
      authKind: raw.authKind,
      description: raw.description,
      available: raw.available,
    });
  }
  return {
    aiProviders,
    customPresets: customPresets.length > 0 ? customPresets : [...DEFAULT_CUSTOM_ENDPOINT_PRESETS],
    localEndpointsAllowed:
      typeof value.localEndpointsAllowed === 'boolean' ? value.localEndpointsAllowed : false,
    storageProviders,
  };
}
