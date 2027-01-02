import { useState } from 'react';
import { CheckIcon, KeyRoundIcon, SparklesIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import {
  AI_PROVIDER_CATALOG,
  activateAIProvider,
  connectAIProvider,
  disconnectAIProvider,
  isKeyOptionalProvider,
  verifyAIProvider,
  type AIProviderDefinition,
  type AIProviderId,
  type AIProviderIntegrationStatus,
  type ProfileIntegrations,
} from '@/platform/api/profileIntegrationsApi';
import { aiProviderLabel } from '@/lib/integrations/aiProviderLabels';

export interface AiProvidersPanelProps {
  status: ProfileIntegrations | null;
  catalog: readonly AIProviderDefinition[] | null;
  locked?: boolean;
  requirePro?: () => boolean;
  onChange: (next: ProfileIntegrations) => void;
}

export function AiProvidersPanel({
  status,
  catalog,
  locked = false,
  requirePro,
  onChange,
}: AiProvidersPanelProps) {
  const defs = catalog && catalog.length > 0 ? catalog : AI_PROVIDER_CATALOG;
  const configuredMap = new Map<AIProviderId, AIProviderIntegrationStatus>();
  for (const row of status?.ai?.providers ?? []) {
    configuredMap.set(row.provider, row);
  }
  const activeProvider = status?.ai?.activeProvider;

  const [selected, setSelected] = useState<AIProviderId>(defs[0]?.id ?? 'openai');
  const activeDef = defs.find((d) => d.id === selected) ?? defs[0]!;
  const existing = configuredMap.get(selected);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(existing?.model ?? activeDef.defaultModel);
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? activeDef.defaultBaseUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ensureUnlocked = () => {
    if (!locked) return true;
    return requirePro ? requirePro() : false;
  };

  const handleSelect = (id: AIProviderId) => {
    const def = defs.find((d) => d.id === id);
    const prev = configuredMap.get(id);
    setSelected(id);
    setApiKey('');
    setModel(prev?.model ?? def?.defaultModel ?? '');
    setBaseUrl(prev?.baseUrl ?? def?.defaultBaseUrl ?? '');
    setError(null);
  };

  const handleConnect = async () => {
    if (!ensureUnlocked()) return;
    setBusy(true);
    setError(null);
    const res = await connectAIProvider({
      provider: selected,
      apiKey,
      model: model || activeDef.defaultModel,
      ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
      activate: true,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setApiKey('');
    onChange(res.data);
  };

  const handleActivate = async (provider: AIProviderId | 'platform') => {
    if (!ensureUnlocked()) return;
    setBusy(true);
    setError(null);
    const res = await activateAIProvider(provider);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onChange(res.data);
  };

  const handleVerify = async (provider: AIProviderId) => {
    if (!ensureUnlocked()) return;
    setBusy(true);
    setError(null);
    const res = await verifyAIProvider(provider);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onChange(res.data);
  };

  const handleDisconnect = async (provider: AIProviderId) => {
    if (!ensureUnlocked()) return;
    setBusy(true);
    setError(null);
    const res = await disconnectAIProvider(provider);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onChange(res.data);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {defs.map((def) => {
          const item = configuredMap.get(def.id);
          const isCurrent = selected === def.id;
          return (
            <button
              tabIndex={0}
              key={def.id}
              type="button"
              onClick={() => handleSelect(def.id)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                isCurrent
                  ? 'border-accent bg-accent/10 text-accent'
                  : 'border-border-default bg-surface-100 text-foreground-light hover:text-foreground'
              }`}
            >
              <span>{def.label}</span>
              {item?.configured ? <CheckIcon className="size-3 text-good" /> : null}
            </button>
          );
        })}
      </div>

      <div className="rounded-lg border border-border-default bg-surface-100 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-foreground">{activeDef.label}</h4>
            <p className="text-xs text-foreground-light">{activeDef.description}</p>
          </div>
          {existing?.configured ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-good/15 px-2 py-0.5 text-[12px] font-medium text-good">
              <CheckIcon className="size-3" />
              {activeProvider === selected ? 'Active' : 'Connected'}
            </span>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-foreground-light">
              API Key {isKeyOptionalProvider(selected) ? '(optional)' : ''}
            </span>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={existing?.hint ?? activeDef.keyPlaceholder}
              className="w-full rounded-md border border-border-default bg-surface-200 px-2.5 py-1.5 text-sm text-foreground"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-foreground-light">Model</span>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={activeDef.defaultModel}
              className="w-full rounded-md border border-border-default bg-surface-200 px-2.5 py-1.5 text-sm text-foreground"
            />
          </label>
        </div>

        {activeDef.requiresBaseUrl ? (
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-foreground-light">Base URL</span>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={activeDef.defaultBaseUrl ?? 'https://api.example.com/v1'}
              className="w-full rounded-md border border-border-default bg-surface-200 px-2.5 py-1.5 text-sm text-foreground"
            />
          </label>
        ) : null}

        {error ? <p className="text-xs text-bad">{error}</p> : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="button" size="sm" disabled={busy} onClick={() => void handleConnect()}>
            <KeyRoundIcon className="mr-1.5 size-3.5" />
            {existing?.configured ? 'Update key' : `Connect ${aiProviderLabel(selected)}`}
          </Button>
          {existing?.configured && activeProvider !== selected ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void handleActivate(selected)}
            >
              <SparklesIcon className="mr-1.5 size-3.5" />
              Set active
            </Button>
          ) : null}
          {existing?.configured ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void handleVerify(selected)}
              >
                Verify
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void handleDisconnect(selected)}
              >
                <Trash2Icon className="mr-1.5 size-3.5" />
                Disconnect
              </Button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
