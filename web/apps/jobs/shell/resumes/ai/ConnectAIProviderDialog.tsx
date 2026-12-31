import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CircleCheckIcon, KeyRoundIcon, LockKeyholeIcon, ShieldCheckIcon } from 'lucide-react';
import { usePersonalizationAccess } from '@/shell/jobsHostSeam';
import { humanizeRequestError } from '@/shell/auth/humanizeRequestError';
import {
  activateAIProvider,
  connectAIProvider,
  isCustomEndpointProvider,
  isKeyOptionalProvider,
  updateAIProviderModel,
  type AIProviderId,
  type CustomEndpointPreset,
} from '@/platform/api/profileIntegrationsApi';
import { listFocusables } from '@linearbits/shared/ui/focusable';
import {
  detectProviderFromKey,
  normalizePastedApiKey,
  useProviderKeyHandoff,
  validateKeyFormatHint,
  ProviderKeyHandoffSteps,
} from '@/shell/jobsAiKeyProvidersSeam';
import { useGuardedClose } from '@jobs/hooks/useGuardedClose';
import { preferredAIProvider, useAIProviderStatus } from '@jobs/shell/settings/useAIProviderStatus';
import {
  ConnectAIProviderFooter,
  ConnectAIProviderKeySection,
  ConnectAIProviderPicker,
  CustomEndpointFields,
  ModelPickerRow,
  providerCategory,
} from './ConnectAIProviderFields';

const CONNECT_FAILED = 'Could not connect that provider. Check the credentials and try again.';

type Phase = 'form' | 'saving' | 'done';

/**
 * Connect any LLM provider (Claude, ChatGPT, Gemini, DeepSeek, OpenRouter,
 * Groq, Mistral, xAI, Ollama, LM Studio, or any custom OpenAI-compatible
 * endpoint) without leaving the current page.
 */
export function ConnectAIProviderDialog({
  open,
  onClose,
  onOpenSettings,
  onConnected,
  reason,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  /** Optional context shown under the dialog title (e.g. why the popup opened). */
  reason?: string | undefined;
  /** After a key is connected (or a saved one switched on): refresh & resume pending work. */
  onConnected?: ((providerLabel: string) => void) | undefined;
}) {
  if (!open) return null;
  return (
    <ConnectDialogBody
      onClose={onClose}
      onOpenSettings={onOpenSettings}
      onConnected={onConnected}
      reason={reason}
    />
  );
}

function ConnectDialogBody({
  onClose,
  onOpenSettings,
  onConnected,
  reason,
}: {
  onClose: () => void;
  onOpenSettings: () => void;
  onConnected?: ((providerLabel: string) => void) | undefined;
  reason?: string | undefined;
}) {
  const ids = useId().replace(/:/g, '');
  const dialogRef = useRef<HTMLDivElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const access = usePersonalizationAccess({
    source: 'resume-ai-connect',
    title: 'Sign in to connect your LLM',
    lede: 'Your own LLM keys work on every account. Résumé parsing, tailoring, and writing run on your tokens.',
  });

  const [providerId, setProviderId] = useState<AIProviderId>('anthropic');
  const picked = useRef(false);
  const {
    setStatus,
    providers,
    customPresets,
    localEndpointsAllowed,
    loading,
    disabled,
    savedFor,
  } = useAIProviderStatus(!access.needsSignIn, (loaded) => {
    const preferred = picked.current ? undefined : preferredAIProvider(loaded);
    if (preferred) setProviderId(preferred);
  });

  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [label, setLabel] = useState('');
  const modelEdited = useRef(false);
  const urlEdited = useRef(false);
  const labelEdited = useRef(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('form');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [switchNote, setSwitchNote] = useState('');
  const [connectedLabel, setConnectedLabel] = useState('');

  const provider = providers.find(({ id }) => id === providerId) ?? providers[0]!;
  const saved = savedFor(provider.id);
  const startModel = saved?.model || provider.defaultModel;
  const startUrl = saved?.baseUrl || provider.defaultBaseUrl || '';
  const isCustomOrLocal = isCustomEndpointProvider(provider.id);
  const keyOptional = isKeyOptionalProvider(provider.id);
  const category = providerCategory(provider);
  const looksLoopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[\:\:1\])(:|\/|$)/i.test(
    baseUrl.trim() || provider.defaultBaseUrl || '',
  );
  const localBlocked = category === 'local' && !localEndpointsAllowed && looksLoopback;

  const edited =
    apiKey.trim() !== '' ||
    (modelEdited.current && model !== startModel) ||
    (urlEdited.current && baseUrl !== startUrl) ||
    (labelEdited.current && label !== (saved?.label || ''));
  const panel = useGuardedClose(onClose, {
    dirty: phase === 'form' && edited,
    discardBody: 'What you entered has not been saved.',
    busy: phase === 'saving',
  });
  const close = useCallback(() => void panel.close(), [panel]);

  useEffect(() => {
    if (!modelEdited.current) {
      setModel(startModel);
    }
    if (!urlEdited.current) {
      setBaseUrl(startUrl);
    }
    if (!labelEdited.current) {
      setLabel(saved?.label || '');
    }
  }, [provider.id, saved?.label, startModel, startUrl]);

  useEffect(() => {
    if (phase === 'done') doneRef.current?.focus();
    else if (!loading) {
      if (isCustomOrLocal && !(saved?.baseUrl || provider.defaultBaseUrl || '').trim()) {
        urlRef.current?.focus();
      } else {
        keyRef.current?.focus();
      }
    }
    // Intentionally exclude baseUrl so typing into the URL input never steals focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCustomOrLocal, loading, phase, provider.id]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = listFocusables(dialog);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [close]);

  const handoff = useProviderKeyHandoff((key, fallback) => {
    if (phase !== 'form') return;
    const owner = detectProviderFromKey(key);
    const target = owner && !disabled.has(owner) ? owner : fallback;
    if (validateKeyFormatHint(target, key)) return;
    picked.current = true;
    setProviderId(target);
    setApiKey(key);
    void connectWith(key, target);
  });

  const pick = (id: AIProviderId) => {
    picked.current = true;
    modelEdited.current = false;
    urlEdited.current = false;
    labelEdited.current = false;
    if (id !== provider.id) {
      setApiKey('');
      setShowKey(false);
    }
    setProviderId(id);
    setError('');
    setNote('');
    setSwitchNote('');
    // Never pop open an external browser tab unexpectedly on provider select;
    // users click "Open key page" inside the guide steps when they need one.
    handoff.reset();
  };

  const applyCustomPreset = (preset: CustomEndpointPreset) => {
    picked.current = true;
    modelEdited.current = true;
    urlEdited.current = true;
    labelEdited.current = true;
    setProviderId('custom');
    setBaseUrl(preset.baseUrl);
    setModel(preset.defaultModel);
    setLabel(preset.label);
    setError('');
    setSwitchNote('');
    setNote(`Loaded ${preset.label} endpoint. Enter your API key below to verify.`);
    keyRef.current?.focus();
  };

  const onKeyChange = (value: string) => {
    setApiKey(value);
    setError('');
    setNote('');
    if (isCustomOrLocal) return;
    const owner = detectProviderFromKey(value);
    if (owner && owner !== provider.id && !disabled.has(owner)) {
      const targetLabel = providers.find(({ id }) => id === owner)?.label ?? owner;
      picked.current = true;
      modelEdited.current = false;
      setProviderId(owner);
      setSwitchNote(
        `That looks like ${/^[aeiou]/i.test(targetLabel) ? 'an' : 'a'} ${targetLabel} key, so ${targetLabel} is selected.`,
      );
    }
  };

  const adoptKey = (text: string) => {
    if (isCustomOrLocal) {
      setApiKey(text);
      return false;
    }
    const owner = detectProviderFromKey(text);
    const target = owner && !disabled.has(owner) ? owner : provider.id;
    if (!text || validateKeyFormatHint(target, text)) return false;
    onKeyChange(text);
    void connectWith(text, target);
    return true;
  };

  const pasteFromClipboard = async () => {
    try {
      const text = normalizePastedApiKey((await navigator.clipboard?.readText()) ?? '');
      if (!text) {
        setError('Your clipboard is empty. Copy the key first.');
        return;
      }
      if (!adoptKey(text)) {
        setApiKey(text);
        setError(validateKeyFormatHint(provider.id, text) ?? CONNECT_FAILED);
      }
    } catch {
      setError('Clipboard access was blocked. Paste with ⌘V / Ctrl+V instead.');
    }
  };

  const finish = (displayLabel: string) => {
    setConnectedLabel(displayLabel);
    setPhase('done');
    onConnected?.(displayLabel);
  };

  const connect = () => connectWith(apiKey, provider.id);

  async function connectWith(rawKey: string, targetId: AIProviderId) {
    const target = providers.find(({ id }) => id === targetId) ?? provider;
    const cleanKey = normalizePastedApiKey(rawKey);
    const targetOptional = isKeyOptionalProvider(target.id);
    const targetCustom = isCustomEndpointProvider(target.id);
    const trimmedUrl = baseUrl.trim() || target.defaultBaseUrl || '';
    const trimmedModel =
      (target.id === provider.id && model.trim()) ||
      savedFor(target.id)?.model ||
      target.defaultModel;

    if (!cleanKey && !targetOptional) {
      setError(`Paste your ${target.label} API key first.`);
      keyRef.current?.focus();
      return;
    }
    if (targetCustom && !trimmedUrl) {
      setError('Enter the OpenAI-compatible base URL (for example https://api.together.xyz/v1).');
      urlRef.current?.focus();
      return;
    }
    setPhase('saving');
    setError('');
    setNote('');
    const result = await connectAIProvider({
      provider: target.id,
      apiKey: cleanKey,
      model: trimmedModel,
      ...(targetCustom ? { baseUrl: trimmedUrl } : {}),
      ...(targetCustom ? { label: label.trim() } : {}),
      activate: true,
    });
    if (!result.ok) {
      setPhase('form');
      setError(humanizeRequestError(result, CONNECT_FAILED));
      return;
    }
    setStatus(result.data);
    setApiKey('');
    finish(
      (label.trim() || savedFor(target.id)?.label) && target.id === 'custom'
        ? label.trim() || savedFor(target.id)?.label || target.label
        : target.label,
    );
  }

  const saveModelChange = async () => {
    if (!saved) return;
    const trimmedModel = model.trim();
    if (!trimmedModel) {
      setError('Enter a model ID first.');
      return;
    }
    setPhase('saving');
    setError('');
    setNote('');
    const result = await updateAIProviderModel(
      provider.id,
      trimmedModel,
      isCustomOrLocal ? { baseUrl: baseUrl.trim(), label: label.trim() } : undefined,
    );
    setPhase('form');
    if (!result.ok) {
      setError(humanizeRequestError(result, 'Could not save the model change.'));
      return;
    }
    setStatus(result.data);
    modelEdited.current = false;
    setNote(`Saved model ${trimmedModel} for ${provider.label}.`);
  };

  const switchToSaved = async () => {
    setPhase('saving');
    setError('');
    const result = await activateAIProvider(provider.id);
    if (!result.ok) {
      setPhase('form');
      setError(humanizeRequestError(result, CONNECT_FAILED));
      return;
    }
    setStatus(result.data);
    finish(saved?.label || provider.label);
  };

  const busy = phase === 'saving';
  const providerDisabled = disabled.has(provider.id);
  const modelChangedFromSaved = Boolean(
    saved &&
    (model.trim() !== saved.model ||
      (isCustomOrLocal &&
        (baseUrl.trim() !== (saved.baseUrl ?? '') || label.trim() !== (saved.label ?? '')))),
  );

  return (
    <div
      className="jobs-dialog-backdrop fixed inset-0 z-[var(--z-modal,100)] flex items-center justify-center bg-ink/40 p-3 backdrop-blur-sm sm:p-4"
      onClick={close}
      role="presentation"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="jobs-dialog rconnect"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${ids}-title`}
        aria-describedby={`${ids}-lede`}
        aria-busy={busy || undefined}
      >
        <JobsDialogHeader
          titleId={`${ids}-title`}
          descriptionId={`${ids}-lede`}
          icon={KeyRoundIcon}
          hue="indigo"
          title={phase === 'done' ? `${connectedLabel} is connected` : 'Connect your LLM'}
          description={
            phase === 'done'
              ? 'Linear Jobs now uses your own tokens for résumé parsing and tailoring.'
              : reason ||
                'Pick Claude, ChatGPT, Gemini, DeepSeek, Ollama, or any OpenAI-compatible endpoint. Every call uses your own tokens.'
          }
          {...(busy ? {} : { onClose: close })}
        />

        {phase === 'done' ? (
          <div className="rconnect__done" role="status">
            <CircleCheckIcon className="size-10" aria-hidden />
            <p>
              <strong>{connectedLabel}</strong> is your active LLM
              {model.trim() ? (
                <>
                  {' '}
                  on <code>{model.trim()}</code>
                </>
              ) : null}
              . Only the parts of your résumé a request needs are sent.
            </p>
          </div>
        ) : access.needsSignIn ? (
          <div className="rconnect__gate">
            <LockKeyholeIcon className="size-5" aria-hidden />
            <p>Sign in to connect your own LLM provider.</p>
            <button
              tabIndex={0}
              type="button"
              className="rconnect__primary"
              onClick={() => access.requireAccount()}
            >
              Sign in
            </button>
          </div>
        ) : (
          <form
            className="jobs-dialog__body rconnect__body"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && !loading && !providerDisabled) void connect();
            }}
          >
            <ConnectAIProviderPicker
              providers={providers}
              provider={provider}
              saved={saved}
              providerDisabled={providerDisabled}
              localEndpointsAllowed={localEndpointsAllowed}
              localBlocked={localBlocked}
              disabled={disabled}
              busy={busy}
              savedFor={savedFor}
              onPick={pick}
              onSwitchToSaved={() => void switchToSaved()}
            />

            {isCustomOrLocal && !providerDisabled ? (
              <CustomEndpointFields
                ids={ids}
                urlRef={urlRef}
                provider={provider}
                customPresets={customPresets}
                baseUrl={baseUrl}
                label={label}
                busy={busy}
                onApplyPreset={applyCustomPreset}
                onBaseUrlChange={(value) => {
                  urlEdited.current = true;
                  setBaseUrl(value);
                  setError('');
                }}
                onLabelChange={(value) => {
                  labelEdited.current = true;
                  setLabel(value);
                }}
              />
            ) : null}

            {providerDisabled ? null : (
              <ConnectAIProviderKeySection
                ids={ids}
                keyRef={keyRef}
                provider={provider}
                saved={saved}
                apiKey={apiKey}
                showKey={showKey}
                keyOptional={keyOptional}
                isCustomOrLocal={isCustomOrLocal}
                busy={busy}
                error={error}
                switchNote={switchNote}
                onKeyChange={onKeyChange}
                onPasteKey={(text) => adoptKey(normalizePastedApiKey(text))}
                onToggleShowKey={() => setShowKey((value) => !value)}
                wrapHandoff={(child) => (
                  <ProviderKeyHandoffSteps
                    provider={provider.id}
                    label={provider.label}
                    handoff={handoff}
                    configured={Boolean(saved)}
                    connecting={busy}
                    disabled={busy}
                    onPasteFromClipboard={() => void pasteFromClipboard()}
                  >
                    {child}
                  </ProviderKeyHandoffSteps>
                )}
              />
            )}

            {providerDisabled ? null : (
              <ModelPickerRow
                ids={ids}
                provider={provider}
                saved={saved}
                model={model}
                modelOpen={modelOpen}
                isCustomOrLocal={isCustomOrLocal}
                modelChangedFromSaved={modelChangedFromSaved}
                saveLabel={
                  isCustomOrLocal &&
                  (baseUrl.trim() !== (saved?.baseUrl ?? '') ||
                    label.trim() !== (saved?.label ?? ''))
                    ? 'Save settings'
                    : 'Save model'
                }
                busy={busy}
                onOpen={() => setModelOpen(true)}
                onModelChange={(value) => {
                  modelEdited.current = true;
                  setModel(value);
                }}
                onSaveModel={() => void saveModelChange()}
              />
            )}

            {note ? (
              <p className="rconnect__note" role="status">
                {note}
              </p>
            ) : null}

            {error ? (
              <p id={`${ids}-error`} className="rconnect__error" role="alert">
                {error}
              </p>
            ) : null}

            <p className="rconnect__privacy">
              <ShieldCheckIcon className="size-3.5" aria-hidden />
              Encrypted at rest, used only for your requests. Only matching résumé chunks are sent
              so your tokens stay low.
            </p>
          </form>
        )}

        <ConnectAIProviderFooter
          phase={phase}
          needsSignIn={access.needsSignIn}
          doneRef={doneRef}
          providerLabel={provider.label}
          busy={busy}
          loading={loading}
          providerDisabled={providerDisabled}
          keyOptional={keyOptional}
          hasApiKey={Boolean(apiKey.trim())}
          onClose={close}
          onOpenSettings={onOpenSettings}
          onConnect={() => void connect()}
        />
      </div>
    </div>
  );
}
