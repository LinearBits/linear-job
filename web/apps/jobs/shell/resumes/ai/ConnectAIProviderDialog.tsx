import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  CircleCheck,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LockKeyhole,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import { usePersonalizationAccess } from '@/hooks/usePersonalizationAccess';
import { humanizeRequestError } from '@/shell/auth/humanizeRequestError';
import {
  activateAIProvider,
  connectAIProvider,
  type AIProviderId,
} from '@/platform/api/profileIntegrationsApi';
import { listFocusables } from '@linearbits/shared/ui/focusable';
import {
  detectProviderFromKey,
  normalizePastedApiKey,
  useProviderKeyHandoff,
  validateKeyFormatHint,
} from '@/components/shared/aiKeyProviders';
import { ProviderKeyHandoffSteps } from '@/components/shared/ProviderKeyHandoffSteps';
import { preferredAIProvider, useAIProviderStatus } from '@jobs/shell/settings/useAIProviderStatus';

const CONNECT_FAILED = 'Could not connect that key. Check it and try again.';

type Phase = 'form' | 'saving' | 'done';

/**
 * Connect an AI provider without leaving the studio: pick a provider, paste
 * its key (a key from another provider switches the pick), keep or change the
 * model, and test-and-connect in one step — the server checks the key with the
 * provider before saving it. A key already saved is one click away. Everything
 * else (routes per feature, removing keys) stays in AI settings.
 */
export function ConnectAIProviderDialog({
  open,
  onClose,
  onOpenSettings,
  onConnected,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  /** After a key is connected (or a saved one switched on): refresh the AI route. */
  onConnected?: ((providerLabel: string) => void) | undefined;
}) {
  if (!open) return null;
  return (
    <ConnectDialogBody
      onClose={onClose}
      onOpenSettings={onOpenSettings}
      onConnected={onConnected}
    />
  );
}

function ConnectDialogBody({
  onClose,
  onOpenSettings,
  onConnected,
}: {
  onClose: () => void;
  onOpenSettings: () => void;
  onConnected?: ((providerLabel: string) => void) | undefined;
}) {
  const ids = useId().replace(/:/g, '');
  const dialogRef = useRef<HTMLDivElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const access = usePersonalizationAccess({
    source: 'resume-ai-connect',
    title: 'Sign in to connect your AI provider',
    lede: 'Your own AI keys are supported on every account. Tailoring, polish and parsing run on them.',
  });

  const [providerId, setProviderId] = useState<AIProviderId>('openai');
  const picked = useRef(false);
  // The provider pick follows what is already connected until the user picks.
  const { setStatus, providers, loading, disabled, savedFor } = useAIProviderStatus(
    !access.needsSignIn,
    (loaded) => {
      const preferred = picked.current ? undefined : preferredAIProvider(loaded);
      if (preferred) setProviderId(preferred);
    },
  );
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState('');
  const modelEdited = useRef(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('form');
  const [error, setError] = useState('');
  const [switchNote, setSwitchNote] = useState('');
  const [connectedLabel, setConnectedLabel] = useState('');

  const provider = providers.find(({ id }) => id === providerId) ?? providers[0]!;
  const saved = savedFor(provider.id);

  // The model follows the provider (its saved model, else the default) until edited.
  useEffect(() => {
    if (modelEdited.current) return;
    setModel(saved?.model || provider.defaultModel);
  }, [provider.defaultModel, saved?.model]);

  // Focus the key field once loaded; the Done button once connected.
  useEffect(() => {
    if (phase === 'done') doneRef.current?.focus();
    else if (!loading) keyRef.current?.focus();
  }, [loading, phase]);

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
        if (phase !== 'saving') onClose();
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
  }, [onClose, phase]);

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
    setProviderId(id);
    setError('');
    setSwitchNote('');
    if (!savedFor(id) && !disabled.has(id)) {
      handoff.start(id);
    } else {
      handoff.reset();
    }
  };

  const onKeyChange = (value: string) => {
    setApiKey(value);
    setError('');
    const owner = detectProviderFromKey(value);
    if (owner && owner !== provider.id && !disabled.has(owner)) {
      const label = providers.find(({ id }) => id === owner)?.label ?? owner;
      picked.current = true;
      setProviderId(owner);
      setSwitchNote(
        `That looks like ${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label} key, so ${label} is selected.`,
      );
    }
  };

  /** Takes a pasted key: switches to its provider and connects. False when it is not a key. */
  const adoptKey = (text: string) => {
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

  const finish = (label: string) => {
    setConnectedLabel(label);
    setPhase('done');
    onConnected?.(label);
  };

  const connect = () => connectWith(apiKey, provider.id);

  async function connectWith(rawKey: string, providerId: AIProviderId) {
    const target = providers.find(({ id }) => id === providerId) ?? provider;
    const cleanKey = normalizePastedApiKey(rawKey);
    if (!cleanKey) {
      setError(`Paste your ${target.label} API key first.`);
      keyRef.current?.focus();
      return;
    }
    setPhase('saving');
    setError('');
    const result = await connectAIProvider({
      provider: target.id,
      apiKey: cleanKey,
      model:
        (target.id === provider.id && model.trim()) ||
        savedFor(target.id)?.model ||
        target.defaultModel,
      activate: true,
    });
    if (!result.ok) {
      setPhase('form');
      setError(humanizeRequestError(result, CONNECT_FAILED));
      return;
    }
    setStatus(result.data);
    setApiKey('');
    finish(target.label);
  }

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
    finish(provider.label);
  };

  const busy = phase === 'saving';
  const providerDisabled = disabled.has(provider.id);

  return (
    <div
      className="jobs-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-3 backdrop-blur-sm sm:p-4"
      onClick={busy ? undefined : onClose}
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
          icon={KeyRound}
          hue="indigo"
          title={phase === 'done' ? `${connectedLabel} is connected` : 'Connect your AI'}
          description={
            phase === 'done'
              ? 'Tailor, polish and edit now run on your key.'
              : 'Tailor, polish and edit run on your own provider key. It takes a minute.'
          }
          {...(busy ? {} : { onClose })}
        />

        {phase === 'done' ? (
          <div className="rconnect__done" role="status">
            <CircleCheck className="size-10" aria-hidden />
            <p>
              <strong>{connectedLabel}</strong> is your active AI provider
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
            <LockKeyhole className="size-5" aria-hidden />
            <p>Sign in to connect your own AI provider.</p>
            <button
              type="button"
              className="rconnect__primary"
              onClick={() => access.requireAccount()}
            >
              Sign in
            </button>
          </div>
        ) : (
          <div className="jobs-dialog__body rconnect__body">
            <fieldset className="rconnect__field">
              <legend className="rconnect__label">Provider</legend>
              <div className="rconnect__providers">
                {providers.map((entry) => {
                  const entrySaved = savedFor(entry.id);
                  const off = disabled.has(entry.id);
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className="rconnect__provider"
                      aria-pressed={entry.id === provider.id}
                      disabled={off || busy}
                      title={off ? 'Turned off by your administrator' : entry.description}
                      onClick={() => pick(entry.id)}
                    >
                      <span className="rconnect__provider-name">{entry.label}</span>
                      {/* The tile picks a provider; the key link lives in the steps below. */}
                      {off || entrySaved ? (
                        <span className="rconnect__provider-meta">
                          {off ? 'Turned off' : entrySaved?.active ? 'Active' : 'Key saved'}
                        </span>
                      ) : null}
                      {entry.id === provider.id ? (
                        <Check className="rconnect__provider-check" aria-hidden />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {saved && !saved.active && !providerDisabled ? (
              <div className="rconnect__saved">
                <span>
                  A {provider.label} key is already saved
                  {saved.hint ? (
                    <>
                      {' '}
                      (<code>{saved.hint}</code>)
                    </>
                  ) : null}
                  .
                </span>
                <button
                  type="button"
                  className="rconnect__secondary"
                  onClick={() => void switchToSaved()}
                  disabled={busy}
                >
                  Use it
                </button>
              </div>
            ) : null}

            {providerDisabled ? null : (
              <ProviderKeyHandoffSteps
                provider={provider.id}
                label={provider.label}
                handoff={handoff}
                configured={Boolean(saved)}
                connecting={busy}
                disabled={busy}
                onPasteFromClipboard={() => void pasteFromClipboard()}
              >
                <div className="rconnect__field">
                  <label htmlFor={`${ids}-key`} className="rconnect__label">
                    {provider.label} API key
                  </label>
                  <div className="rconnect__key">
                    <input
                      ref={keyRef}
                      id={`${ids}-key`}
                      type={showKey ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      value={apiKey}
                      placeholder={
                        saved ? 'Paste a new key to replace the saved one' : provider.keyPlaceholder
                      }
                      onChange={(event) => onKeyChange(event.target.value)}
                      onPaste={(event) => {
                        const text = normalizePastedApiKey(event.clipboardData.getData('text'));
                        if (!adoptKey(text)) return;
                        event.preventDefault();
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void connect();
                      }}
                      disabled={busy}
                      aria-invalid={error ? true : undefined}
                      aria-describedby={error ? `${ids}-error` : undefined}
                    />
                    <button
                      type="button"
                      className="rconnect__reveal"
                      onClick={() => setShowKey((value) => !value)}
                      aria-label={showKey ? 'Hide key' : 'Show key'}
                      aria-pressed={showKey}
                      disabled={busy}
                    >
                      {showKey ? (
                        <EyeOff className="size-3.5" aria-hidden />
                      ) : (
                        <Eye className="size-3.5" aria-hidden />
                      )}
                    </button>
                  </div>
                  {switchNote ? <p className="rconnect__note">{switchNote}</p> : null}
                </div>
              </ProviderKeyHandoffSteps>
            )}

            <div className="rconnect__model">
              {modelOpen ? (
                <>
                  <label htmlFor={`${ids}-model`} className="rconnect__label">
                    Model
                  </label>
                  <input
                    id={`${ids}-model`}
                    value={model}
                    spellCheck={false}
                    placeholder={provider.defaultModel}
                    onChange={(event) => {
                      modelEdited.current = true;
                      setModel(event.target.value);
                    }}
                    disabled={busy}
                  />
                </>
              ) : (
                <p>
                  Model <code>{model || provider.defaultModel}</code>
                  <button
                    type="button"
                    className="rconnect__link"
                    onClick={() => setModelOpen(true)}
                    disabled={busy}
                  >
                    Change
                  </button>
                </p>
              )}
            </div>

            {error ? (
              <p id={`${ids}-error`} className="rconnect__error" role="alert">
                {error}
              </p>
            ) : null}

            <p className="rconnect__privacy">
              <ShieldCheck className="size-3.5" aria-hidden />
              Encrypted at rest, used only for your requests. Only the matching chunks of your
              résumé are sent, so calls stay small.
            </p>
          </div>
        )}

        <footer className="jobs-dialog__foot rconnect__foot">
          {phase === 'done' ? (
            <button ref={doneRef} type="button" className="rconnect__primary" onClick={onClose}>
              Done
            </button>
          ) : access.needsSignIn ? null : (
            <>
              <button
                type="button"
                className="rconnect__ghost"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                disabled={busy}
              >
                <Settings2 className="size-3.5" aria-hidden />
                All AI settings
              </button>
              <span className="flex-1" />
              <button
                type="button"
                className="rconnect__secondary"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rconnect__primary"
                onClick={() => void connect()}
                disabled={busy || loading || providerDisabled}
              >
                {busy ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    Checking with {provider.label}…
                  </>
                ) : (
                  'Test and connect'
                )}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
