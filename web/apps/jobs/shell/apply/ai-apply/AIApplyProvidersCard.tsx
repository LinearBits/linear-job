import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCwIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { usePersonalizationAccess } from '@/hooks/usePersonalizationAccess';
import {
  AI_PROVIDER_CATALOG,
  getIntegrationCatalog,
  getProfileIntegrations,
  type IntegrationCatalog,
  type ProfileIntegrations,
} from '@/platform/api/profileIntegrationsApi';
import { AiProvidersPanel } from '@/surfaces/account/settings/AiProvidersPanel';
import { APPLY_BTN_SOFT, APPLY_CHIP, APPLY_ICON_BTN, ApplyErrorNotice } from '../applyUi';
import { SettingsBlock, SettingsRow, SettingsSection } from './AIApplySettingsUI';

export function AIApplyProvidersCard({
  aiAvailable,
}: {
  /** From the AI Apply overview: whether any AI can draft answers right now. */
  aiAvailable?: boolean | undefined;
} = {}) {
  const [statusRecord, setStatusRecord] = useState<{
    scope: string;
    value: ProfileIntegrations;
  } | null>(null);
  const [catalog, setCatalog] = useState<IntegrationCatalog | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [manageOpen, setManageOpen] = useState(false);
  const requestVersion = useRef(0);
  const access = usePersonalizationAccess({
    source: 'ai-apply-providers',
    feature: 'auto_apply',
    title: 'Connect your AI provider with Pro',
    lede: 'Your own AI provider keys are part of Pro. You can still remove a saved key.',
  });
  const accountScopeRef = useRef(access.accountScope);
  accountScopeRef.current = access.accountScope;
  const status = statusRecord?.scope === access.accountScope ? statusRecord.value : null;

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    const scope = accountScopeRef.current;
    setLoading(true);
    const catalogRequest = getIntegrationCatalog();
    const result = await getProfileIntegrations();
    if (version !== requestVersion.current) return;
    if (result.ok) {
      setStatusRecord({ scope, value: result.data });
      setError('');
    } else {
      setError('Could not load your provider connections. Saved keys are still in place.');
    }
    setLoading(false);
    const nextCatalog = await catalogRequest;
    if (version === requestVersion.current) setCatalog(nextCatalog);
  }, []);

  useEffect(() => {
    setStatusRecord(null);
    setCatalog(null);
    setManageOpen(false);
    void refresh();
    const onChanged = () => void refresh();
    window.addEventListener('linearbits:ai-provider-changed', onChanged);
    return () => {
      requestVersion.current += 1;
      window.removeEventListener('linearbits:ai-provider-changed', onChanged);
    };
  }, [access.accountScope, refresh]);

  const legacyOpenAI =
    status?.openai.configured && !status?.ai?.providers.length
      ? { provider: 'openai' as const, configured: true, active: true, model: 'Default' }
      : null;
  const connected = status?.ai?.providers.filter((provider) => provider.configured) ?? [];
  if (legacyOpenAI) connected.push(legacyOpenAI);
  const active = connected.find((provider) => provider.active);
  const configured = connected.length;
  const providerLabel = (id: string) =>
    catalog?.aiProviders.find((provider) => provider.id === id)?.label ??
    AI_PROVIDER_CATALOG.find((provider) => provider.id === id)?.label ??
    id;
  const activeLabel = active ? providerLabel(active.provider) : null;
  // No personal provider and the server says no platform AI either.
  const noAI = Boolean(status) && !active && aiAvailable === false;

  const summary = status
    ? active
      ? `${activeLabel} · ${legacyOpenAI ? 'saved key' : active.model}`
      : noAI
        ? 'No LLM connected'
        : 'Connect your LLM'
    : 'Checking AI…';

  return (
    <SettingsSection
      title="AI connections"
      help="Connect your own LLM (Claude, ChatGPT, Gemini, DeepSeek, Ollama, or any OpenAI-compatible endpoint). Every call uses your own tokens."
      actions={
        <>
          <button
            tabIndex={loading ? -1 : 0}
            type="button"
            className={APPLY_ICON_BTN}
            aria-label="Refresh"
            title="Refresh"
            onClick={() => void refresh()}
            disabled={loading}
          >
            <RefreshCwIcon className="size-3.5" aria-hidden />
          </button>
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            aria-expanded={manageOpen}
            onClick={() => setManageOpen((value) => !value)}
          >
            {manageOpen ? 'Hide providers' : 'Manage providers'}
          </button>
        </>
      }
    >
      <SettingsRow
        label="Drafts answers with"
        help={
          noAI
            ? undefined
            : 'The active provider drafts screening answers using your own tokens. Saved answers are tried first; AI never invents legal or demographic answers.'
        }
        description={
          noAI
            ? 'Until AI is available, AI Apply fills forms from your saved answers and profile and pauses on questions they do not cover. Connect your own provider to draft the rest.'
            : status
              ? `${configured} connected provider${configured === 1 ? '' : 's'}`
              : null
        }
      >
        <span className={cn(APPLY_CHIP, noAI && 'bg-warnbg text-warn')}>{summary}</span>
      </SettingsRow>
      {connected.length > 1 ? (
        <SettingsBlock>
          <div className="flex flex-wrap gap-1.5" role="list" aria-label="Connected AI providers">
            {connected.map((provider) => (
              <span
                key={provider.provider}
                role="listitem"
                className={cn(APPLY_CHIP, provider.active ? 'text-ink' : 'text-ink3')}
              >
                {providerLabel(provider.provider)}
                {provider.active ? ' · active' : ''}
              </span>
            ))}
          </div>
        </SettingsBlock>
      ) : null}
      {error || (loading && !status) ? (
        <SettingsBlock>
          {error ? (
            <ApplyErrorNotice
              title="Connections unavailable"
              description={error}
              onRetry={() => void refresh()}
            />
          ) : null}
          {loading && !status ? (
            <p role="status" className="text-[length:var(--fs-xs)] text-ink3">
              Loading providers…
            </p>
          ) : null}
        </SettingsBlock>
      ) : null}
      {status && manageOpen ? (
        <SettingsBlock>
          <div className="profile-app pf-cq">
            <AiProvidersPanel
              status={status}
              catalog={catalog?.aiProviders ?? null}
              locked={!access.planUnresolved && !access.canMark}
              requirePro={access.requireAccount}
              onChange={(next) => {
                if (accountScopeRef.current !== access.accountScope) return;
                requestVersion.current += 1;
                setStatusRecord({ scope: access.accountScope, value: next });
                setError('');
                setLoading(false);
              }}
            />
          </div>
        </SettingsBlock>
      ) : null}
    </SettingsSection>
  );
}
