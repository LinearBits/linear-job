import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AI_PROVIDER_CATALOG,
  getIntegrationCatalog,
  getProfileIntegrations,
  type AIProviderDefinition,
  type AIProviderId,
  type AIProviderIntegrationStatus,
  type ProfileIntegrations,
} from '@/platform/api/profileIntegrationsApi';

/** The provider an account works with first: its active one, else any it saved a key for. */
export function preferredAIProvider(status: ProfileIntegrations): AIProviderId | undefined {
  return (
    status.ai?.activeProvider ?? status.ai?.providers.find((entry) => entry.configured)?.provider
  );
}

/**
 * The viewer's saved AI keys and the provider catalog, loaded together. The
 * studio's connect dialog and the AI keys settings section both read them
 * through here, so a key reads as saved (or switched off) the same in both.
 * Nothing loads while `enabled` is false (a guest who has not signed in);
 * `onLoad` sees each successful read, for picking a provider to show.
 */
export function useAIProviderStatus(
  enabled: boolean,
  onLoad?: (status: ProfileIntegrations) => void,
) {
  const [status, setStatus] = useState<ProfileIntegrations | null>(null);
  const [catalog, setCatalog] = useState<AIProviderDefinition[] | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [loadFailed, setLoadFailed] = useState(false);
  const generation = useRef(0);
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;

  const reload = useCallback(async () => {
    const run = ++generation.current;
    setLoading(true);
    setLoadFailed(false);
    const [integrations, nextCatalog] = await Promise.all([
      getProfileIntegrations().catch(() => null),
      getIntegrationCatalog().catch(() => null),
    ]);
    if (run !== generation.current) return;
    if (integrations?.ok) {
      setStatus(integrations.data);
      onLoadRef.current?.(integrations.data);
    } else setLoadFailed(true);
    if (nextCatalog?.aiProviders.length) setCatalog(nextCatalog.aiProviders);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    return () => {
      generation.current += 1;
    };
  }, [enabled, reload]);

  const providers = catalog?.length ? catalog : AI_PROVIDER_CATALOG;
  const disabled = useMemo(
    () => new Set(status?.ai?.disabledProviders ?? []),
    [status?.ai?.disabledProviders],
  );
  const savedFor = useCallback(
    (id: AIProviderId): AIProviderIntegrationStatus | null => {
      const saved = status?.ai?.providers.find(
        (entry) => entry.provider === id && entry.configured,
      );
      if (saved) return saved;
      // Accounts that saved an OpenAI key before per-provider status existed.
      if (id === 'openai' && status?.openai.configured && !status.ai?.providers.length) {
        return { provider: 'openai', configured: true, active: true, model: '' };
      }
      return null;
    },
    [status],
  );

  return { status, setStatus, providers, loading, loadFailed, disabled, savedFor, reload };
}
