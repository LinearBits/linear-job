import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ConfirmDialog } from '@linearbits/sdk/ui';
import { profilePathForMode } from '@/lib/navigation/productMode';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { humanizeRequestError } from '@/shell/auth/humanizeRequestError';
import { usePersonalizationAccess } from '@/hooks/usePersonalizationAccess';
import {
  activateAIProvider,
  connectAIProvider,
  disconnectAIProvider,
  updateAIFeatureRoutes,
  verifyAIProvider,
  type AIProviderId,
} from '@/platform/api/profileIntegrationsApi';
import {
  AI_PROVIDER_KEY_GUIDES,
  detectProviderFromKey,
  normalizePastedApiKey,
  useProviderKeyHandoff,
  validateKeyFormatHint,
} from '@/components/shared/aiKeyProviders';
import { ProviderKeyHandoffSteps } from '@/components/shared/ProviderKeyHandoffSteps';
import { SettingsCard } from './SettingsCard';
import { preferredAIProvider, useAIProviderStatus } from './useAIProviderStatus';

const FEATURE_ROUTES = [
  { key: 'resume', label: 'Résumé AI', hint: 'Tailoring, bullet rewrites & parsing' },
  {
    key: 'writing',
    label: 'Writing & Cover Letters',
    hint: 'Cover letters, answers & interview prep',
  },
  { key: 'apply', label: 'AI Apply', hint: 'Form filling & screening questions' },
] as const;

export function JobsAIKeysSection({ readOnly }: { readOnly: boolean }) {
  const { push: toast } = useToast();
  const enabled = {
    resume: useFeatureFlag('jobs_resumes'),
    writing: useFeatureFlag('jobs_writing_kit'),
    apply: useFeatureFlag('jobs_ai_apply'),
  };
  const routes = FEATURE_ROUTES.filter(({ key }) => enabled[key]);
  const ids = useId().replace(/:/g, '');
  const access = usePersonalizationAccess({
    source: 'jobs-settings-ai-keys',
    title: 'Sign in to connect your AI provider',
    lede: 'Connect an API key for the AI tools in your LinearBits account.',
  });
  const locked = Boolean(access.needsSignIn);

  // The key hand-off opens once a provider is picked (or one is already saved),
  // so the section starts as one compact row of providers.
  const [picked, setPicked] = useState(false);
  const connectingRef = useRef(false);
  const [selectedId, setSelectedId] = useState<AIProviderId>('openai');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState('');
  const [modelEdited, setModelEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  // Each save sends every route, built from the last saved set: one at a time.
  const [routeSaving, setRouteSaving] = useState(false);
  const [verifying, setVerifying] = useState<AIProviderId | null>(null);
  const [verifiedAt, setVerifiedAt] = useState<Partial<Record<AIProviderId, string>>>({});
  const [confirmDelete, setConfirmDelete] = useState<AIProviderId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);

  const {
    status,
    setStatus,
    providers,
    loading,
    loadFailed,
    disabled: disabledSet,
    savedFor,
    reload: load,
  } = useAIProviderStatus(true, (loaded) => {
    const preferred = preferredAIProvider(loaded);
    if (preferred) setSelectedId(preferred);
  });
  const selected = providers.find((p) => p.id === selectedId) ?? providers[0]!;

  const selectedSaved = savedFor(selected.id);
  const configuredProviders = useMemo(
    () => providers.filter((p) => savedFor(p.id) !== null),
    [providers, savedFor],
  );

  useEffect(() => {
    if (modelEdited) return;
    setModel(selectedSaved?.model || selected.defaultModel);
  }, [modelEdited, selected.defaultModel, selectedSaved?.model]);

  const formatHint = useMemo(
    () => validateKeyFormatHint(selected.id, apiKey),
    [selected.id, apiKey],
  );

  const connectKey = async (rawKey: string, providerId: AIProviderId) => {
    if (readOnly) return;
    if (locked) {
      access.requireAccount();
      return;
    }
    const target = providers.find((p) => p.id === providerId) ?? selected;
    const cleanKey = normalizePastedApiKey(rawKey);
    if (!cleanKey) {
      setError(`Paste your ${target.label} API key first.`);
      return;
    }
    // Enter, a paste and the focus hand-off can all fire for one key: verify it once.
    if (connectingRef.current) return;
    connectingRef.current = true;
    const keepModel = target.id === selected.id && model.trim();
    setSaving(true);
    setError(null);
    const res = await connectAIProvider({
      provider: target.id,
      apiKey: cleanKey,
      model: keepModel || savedFor(target.id)?.model || target.defaultModel,
      activate: true,
    });
    connectingRef.current = false;
    setSaving(false);
    if (!res.ok) {
      setNote(null);
      setError(humanizeRequestError(res, `Could not verify that ${target.label} key.`));
      return;
    }
    setStatus(res.data);
    setApiKey('');
    setShowKey(false);
    setNote(null);
    setVerifiedAt((prev) => ({ ...prev, [target.id]: new Date().toLocaleTimeString() }));
    toast(`${target.label} connected and set as active.`, 'good');
  };

  const adoptKey = (rawKey: string, fallback: AIProviderId) => {
    const key = normalizePastedApiKey(rawKey);
    const detected = detectProviderFromKey(key);
    const providerId = detected && !disabledSet.has(detected) ? detected : fallback;
    if (providerId !== selected.id) {
      setSelectedId(providerId);
      setModelEdited(false);
    }
    setApiKey(key);
    if (validateKeyFormatHint(providerId, key)) return;
    setNote(`Verifying key with ${AI_PROVIDER_KEY_GUIDES[providerId].appName}…`);
    void connectKey(key, providerId);
  };

  const handoff = useProviderKeyHandoff((key, provider) => {
    if (saving || readOnly || locked) return;
    adoptKey(key, provider);
  });

  const selectProvider = (id: AIProviderId, openPortal = false) => {
    if (id !== selected.id) {
      setApiKey('');
      setShowKey(false);
    }
    setPicked(true);
    setSelectedId(id);
    setModelEdited(false);
    setError(null);
    setNote(null);
    if (openPortal) {
      handoff.start(id);
      window.setTimeout(() => keyRef.current?.focus({ preventScroll: true }), 0);
    } else {
      handoff.reset();
    }
  };

  const handleKeyInput = (raw: string) => {
    setApiKey(raw);
    setError(null);
    const detected = detectProviderFromKey(raw);
    if (detected && detected !== selected.id && !disabledSet.has(detected)) {
      const target = providers.find((p) => p.id === detected);
      setSelectedId(detected);
      setModelEdited(false);
      setNote(`Detected ${target?.label ?? detected} key prefix and switched provider.`);
    }
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard?.readText();
      if (!text?.trim()) {
        toast('Clipboard is empty.', 'info');
        return;
      }
      adoptKey(text, selected.id);
    } catch {
      toast('Clipboard permission denied. Paste directly with ⌘V / Ctrl+V.', 'info');
    }
  };

  const handleConnect = () => connectKey(apiKey, selected.id);

  const handleVerify = async (id: AIProviderId) => {
    if (readOnly || verifying) return;
    setVerifying(id);
    setError(null);
    const res = await verifyAIProvider(id);
    setVerifying(null);
    if (!res.ok) {
      setError(humanizeRequestError(res, 'Key verification failed.'));
      return;
    }
    setStatus(res.data);
    setVerifiedAt((prev) => ({ ...prev, [id]: new Date().toLocaleTimeString() }));
    toast(`${AI_PROVIDER_KEY_GUIDES[id].appName} key verified.`, 'good');
  };

  const handleActivate = async (id: AIProviderId) => {
    if (readOnly) return;
    setSaving(true);
    const res = await activateAIProvider(id);
    setSaving(false);
    if (!res.ok) {
      setError(humanizeRequestError(res, 'Could not switch active provider.'));
      return;
    }
    setStatus(res.data);
    toast(`${providers.find((p) => p.id === id)?.label ?? id} is now active.`, 'info');
  };

  const handleDisconnect = async (id: AIProviderId) => {
    if (readOnly) return;
    setSaving(true);
    const res = await disconnectAIProvider(id);
    setSaving(false);
    setConfirmDelete(null);
    if (!res.ok) {
      setError(humanizeRequestError(res, 'Could not remove provider key.'));
      return;
    }
    setStatus(res.data);
    toast('API key removed.', 'info');
  };

  const handleFeatureRouteChange = async (featureKey: string, providerId: string) => {
    if (readOnly || !status || routeSaving) return;
    const currentRoutes = { ...(status.ai?.routes ?? {}) };
    if (!providerId) {
      delete currentRoutes[featureKey];
    } else {
      const saved = savedFor(providerId as AIProviderId);
      const def = providers.find((p) => p.id === providerId);
      currentRoutes[featureKey] = {
        provider: providerId,
        model: saved?.model || def?.defaultModel || '',
      };
    }
    setRouteSaving(true);
    const res = await updateAIFeatureRoutes(currentRoutes).finally(() => setRouteSaving(false));
    if (!res.ok) {
      toast(humanizeRequestError(res, 'Could not save your provider preference.'), 'bad');
      return;
    }
    setStatus(res.data);
    toast('AI provider preference saved.', 'info');
  };

  return (
    <SettingsCard
      id="ai-keys"
      sectionRef={sectionRef}
      title="AI providers"
      icon={<KeyRound />}
      lede="Your LinearBits account shares these keys across Jobs and Learn."
      action={
        <>
          {configuredProviders.length > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-good/10 px-2 py-0.5 text-[length:var(--fs-2xs)] font-semibold text-good">
              <CheckCircle2 className="size-3" aria-hidden />
              {configuredProviders.length} connected
            </span>
          ) : null}
          <LearnLink href={`${profilePathForMode('jobs')}#integrations`} className="jobs-btn-soft">
            Account integrations
            <ArrowUpRight className="size-3.5" aria-hidden />
          </LearnLink>
        </>
      }
    >
      {!loading && loadFailed ? (
        <JobsInlineError message="Could not load your AI providers." onRetry={() => void load()} />
      ) : loading ? (
        <div
          role="status"
          className="flex items-center gap-2 py-3 text-[length:var(--fs-xs)] text-ink3"
        >
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          Loading AI providers…
        </div>
      ) : (
        <>
          {/* One line per provider; the state reads from its icon and, for the active key, a word. */}
          <div
            role="group"
            aria-label="AI providers"
            className="grid grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-1.5"
          >
            {providers.map((entry) => {
              const saved = savedFor(entry.id);
              const off = disabledSet.has(entry.id);
              const current = entry.id === selected.id && (picked || Boolean(selectedSaved));
              const appName = AI_PROVIDER_KEY_GUIDES[entry.id].appName;
              const state = off
                ? 'disabled'
                : saved?.active
                  ? 'active'
                  : saved
                    ? `connected${saved.hint ? ` · ${saved.hint}` : ''}`
                    : '';
              return (
                <button
                  key={entry.id}
                  type="button"
                  disabled={off || saving || (readOnly && !saved)}
                  aria-pressed={current}
                  onClick={() => selectProvider(entry.id, !saved && !readOnly && !locked)}
                  title={saved ? `${entry.label} is ${state}` : `Open ${appName} to create a key`}
                  className={cn(
                    'flex h-8 min-w-0 items-center gap-1.5 rounded-lg border px-2 text-left text-[length:var(--fs-xs)] transition',
                    current
                      ? 'border-accent bg-[var(--jobs-muted-fill)]'
                      : 'border-edge bg-panel hover:border-edge2',
                    off && 'opacity-50',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate font-semibold text-ink">
                    {entry.label}
                    {state ? <span className="sr-only"> ({state})</span> : null}
                  </span>
                  {saved?.active ? (
                    <span
                      aria-hidden
                      className="shrink-0 text-[length:var(--fs-2xs)] font-semibold text-good"
                    >
                      Active
                    </span>
                  ) : saved ? (
                    <Check className="size-3.5 shrink-0 text-good" aria-hidden />
                  ) : off ? null : (
                    <ArrowUpRight className="size-3.5 shrink-0 text-ink3" aria-hidden />
                  )}
                </button>
              );
            })}
          </div>

          {!picked && !selectedSaved ? (
            <p className="text-[length:var(--fs-2xs)] text-ink3">
              {readOnly
                ? 'No providers connected.'
                : 'Choose a provider to open its key page. Copy a key there to connect it automatically when you return.'}
            </p>
          ) : (
            <div className="flex flex-col gap-2 rounded-md border border-edge bg-panel2/30 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 flex-1 text-[length:var(--fs-2xs)] text-ink3">
                  <span className="font-semibold text-ink">{selected.label}</span> ·{' '}
                  {selected.description}
                </p>
              </div>

              {selectedSaved ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-2xs)]">
                  <div className="min-w-0">
                    <span className="font-medium text-ink">
                      Saved key {selectedSaved.hint ? <code>{selectedSaved.hint}</code> : null}
                    </span>
                    <span className="ml-1.5 text-ink3">
                      · Model <code>{selectedSaved.model || selected.defaultModel}</code>
                    </span>
                    {verifiedAt[selected.id] ? (
                      <span className="ml-1.5 text-good">· Verified {verifiedAt[selected.id]}</span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!selectedSaved.active ? (
                      <button
                        type="button"
                        disabled={readOnly || saving}
                        className="jobs-btn-soft"
                        onClick={() => void handleActivate(selected.id)}
                      >
                        Set active
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={readOnly || verifying === selected.id}
                      className="jobs-btn-soft"
                      onClick={() => void handleVerify(selected.id)}
                    >
                      {verifying === selected.id ? (
                        <Loader2 className="size-3 animate-spin" aria-hidden />
                      ) : null}
                      Verify
                    </button>

                    <button
                      type="button"
                      disabled={readOnly || saving}
                      className="jobs-btn-soft"
                      aria-label={`Remove ${selected.label} key`}
                      onClick={() => setConfirmDelete(selected.id)}
                    >
                      <Trash2 className="size-3" aria-hidden />
                      Remove
                    </button>
                    <ConfirmDialog
                      restoreFocusTo={sectionRef}
                      open={confirmDelete === selected.id && !readOnly}
                      title={`Remove ${selected.label} key?`}
                      body="Jobs and Learn will lose access to this saved key. You can add it again from your account."
                      confirmLabel="Remove key"
                      busy={saving}
                      busyLabel="Removing…"
                      onConfirm={() => void handleDisconnect(selected.id)}
                      onClose={() => setConfirmDelete(null)}
                    />
                  </div>
                </div>
              ) : null}

              {!readOnly && !disabledSet.has(selected.id) ? (
                <ProviderKeyHandoffSteps
                  provider={selected.id}
                  label={selected.label}
                  handoff={handoff}
                  configured={Boolean(selectedSaved)}
                  connecting={saving}
                  disabled={readOnly || saving}
                  onPasteFromClipboard={() => void pasteFromClipboard()}
                >
                  <label htmlFor={`${ids}-key`} className="sr-only">
                    {selectedSaved
                      ? `Replace ${selected.label} API key`
                      : `${selected.label} API key`}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={keyRef}
                      id={`${ids}-key`}
                      type={showKey ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      value={apiKey}
                      disabled={readOnly || saving}
                      placeholder={
                        selectedSaved ? 'Paste a new key to replace it' : selected.keyPlaceholder
                      }
                      onChange={(e) => handleKeyInput(e.target.value)}
                      onPaste={(e) => {
                        const text = e.clipboardData.getData('text');
                        if (!text.trim()) return;
                        e.preventDefault();
                        adoptKey(text, selected.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleConnect();
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-mono text-[length:var(--fs-xs)] text-ink"
                    />
                    <button
                      type="button"
                      className="jobs-btn-soft"
                      onClick={() => setShowKey((v) => !v)}
                      aria-label={showKey ? 'Hide key' : 'Show key'}
                    >
                      {showKey ? (
                        <EyeOff className="size-3.5" aria-hidden />
                      ) : (
                        <Eye className="size-3.5" aria-hidden />
                      )}
                    </button>
                    <button
                      type="button"
                      className="jobs-btn-hue"
                      disabled={readOnly || saving || !apiKey.trim()}
                      onClick={() => void handleConnect()}
                    >
                      {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                      {saving ? 'Verifying…' : 'Connect'}
                    </button>
                  </div>
                </ProviderKeyHandoffSteps>
              ) : null}
              {formatHint ? (
                <p className="text-[length:var(--fs-2xs)] text-warn">{formatHint}</p>
              ) : null}
              {note ? (
                <p role="status" className="text-[length:var(--fs-2xs)] text-ink2">
                  {note}
                </p>
              ) : null}
              {error ? (
                <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
                  {error}
                </p>
              ) : null}
              <details className="text-[length:var(--fs-2xs)] text-ink3">
                <summary className="cursor-pointer select-none">Model for {selected.label}</summary>
                <div className="mt-1.5 flex items-center gap-2">
                  <label htmlFor={`${ids}-model`}>Model</label>
                  <input
                    id={`${ids}-model`}
                    value={model}
                    spellCheck={false}
                    disabled={readOnly || saving}
                    placeholder={selected.defaultModel}
                    onChange={(e) => {
                      setModelEdited(true);
                      setModel(e.target.value);
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-edge bg-panel px-2 py-1 font-mono text-[length:var(--fs-2xs)] text-ink"
                  />
                </div>
              </details>
              <p className="flex items-center gap-1 text-[length:var(--fs-2xs)] text-ink3">
                <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
                Verified with the provider, encrypted at rest, never shown again.
              </p>
            </div>
          )}

          {configuredProviders.length > 0 && routes.length > 0 ? (
            <div className="rounded-md border border-edge bg-panel2/40 p-2.5">
              <p className="mb-1.5 flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
                <Sparkles className="size-3.5 text-ink2" aria-hidden />
                Which key each tool uses
              </p>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(11rem,100%),1fr))] gap-2">
                {routes.map((feat) => {
                  // A route to a provider whose key was removed falls back to the active key.
                  const routed = status?.ai?.routes?.[feat.key]?.provider ?? '';
                  const current = configuredProviders.some((p) => p.id === routed) ? routed : '';
                  return (
                    <label
                      key={feat.key}
                      className="flex flex-col gap-1 text-[length:var(--fs-2xs)]"
                    >
                      <span className="font-medium text-ink2" title={feat.hint}>
                        {feat.label}
                      </span>
                      <select
                        aria-label={`${feat.label} provider`}
                        disabled={readOnly}
                        // Not `disabled` while saving: that drops keyboard focus out of the select.
                        aria-disabled={routeSaving || undefined}
                        value={current}
                        onChange={(e) => void handleFeatureRouteChange(feat.key, e.target.value)}
                        className="rounded-lg border border-edge bg-panel px-2 py-1 text-[length:var(--fs-xs)] text-ink aria-disabled:opacity-60"
                      >
                        <option value="">Active key</option>
                        {configuredProviders.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}
        </>
      )}
    </SettingsCard>
  );
}
