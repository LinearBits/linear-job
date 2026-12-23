import type { ReactNode, RefObject } from 'react';
import {
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  GlobeIcon,
  HardDriveIcon,
  Loader2Icon,
  Settings2Icon,
} from 'lucide-react';
import type {
  AIProviderDefinition,
  AIProviderId,
  AIProviderIntegrationStatus,
  CustomEndpointPreset,
} from '@/platform/api/profileIntegrationsApi';

/** Resolves the display category for built-in cloud, local, and custom providers. */
export function providerCategory(def: AIProviderDefinition): 'cloud' | 'local' | 'custom' {
  if (def.category) return def.category;
  if (def.id === 'ollama' || def.id === 'lmstudio') return 'local';
  if (def.id === 'custom') return 'custom';
  return 'cloud';
}

/**
 * Categorized provider picker (Cloud vs. Local & custom endpoints), saved-key
 * quick-switch banner, and self-hosted endpoint guidance.
 */
export function ConnectAIProviderPicker({
  providers,
  provider,
  saved,
  providerDisabled,
  localEndpointsAllowed,
  localBlocked,
  disabled,
  busy,
  savedFor,
  onPick,
  onSwitchToSaved,
}: {
  providers: readonly AIProviderDefinition[];
  provider: AIProviderDefinition;
  saved: AIProviderIntegrationStatus | null;
  providerDisabled: boolean;
  localEndpointsAllowed: boolean;
  localBlocked: boolean;
  disabled: ReadonlySet<string>;
  busy: boolean;
  savedFor: (id: AIProviderId) => AIProviderIntegrationStatus | null;
  onPick: (id: AIProviderId) => void;
  onSwitchToSaved: () => void;
}) {
  const cloudProviders = providers.filter((p) => providerCategory(p) === 'cloud');
  const localProviders = providers.filter((p) => providerCategory(p) === 'local');
  const customProviders = providers.filter((p) => providerCategory(p) === 'custom');

  const renderProviderButton = (entry: AIProviderDefinition) => {
    const entrySaved = savedFor(entry.id);
    const off = disabled.has(entry.id);
    const isLocal = providerCategory(entry) === 'local';
    return (
      <button
        tabIndex={off || busy ? -1 : 0}
        key={entry.id}
        type="button"
        className="rconnect__provider"
        aria-pressed={entry.id === provider.id}
        disabled={off || busy}
        title={off ? 'Turned off by your administrator' : entry.description}
        onClick={() => onPick(entry.id)}
      >
        <span className="rconnect__provider-name">{entry.label}</span>
        {off || entrySaved || (isLocal && !localEndpointsAllowed) ? (
          <span className="rconnect__provider-meta">
            {off
              ? 'Turned off'
              : entrySaved?.active
                ? 'Active'
                : entrySaved
                  ? 'Saved'
                  : 'Self-hosted'}
          </span>
        ) : null}
        {entry.id === provider.id ? (
          <CheckIcon className="rconnect__provider-check" aria-hidden />
        ) : null}
      </button>
    );
  };

  return (
    <>
      <fieldset className="rconnect__field">
        <legend className="rconnect__label">Cloud providers</legend>
        <div className="rconnect__providers">{cloudProviders.map(renderProviderButton)}</div>
      </fieldset>

      {localProviders.length > 0 || customProviders.length > 0 ? (
        <fieldset className="rconnect__field">
          <legend className="rconnect__label flex items-center gap-1.5">
            <HardDriveIcon className="size-3.5" aria-hidden />
            Local & custom endpoints
          </legend>
          <div className="rconnect__providers">
            {localProviders.map(renderProviderButton)}
            {customProviders.map(renderProviderButton)}
          </div>
        </fieldset>
      ) : null}

      {saved && !saved.active && !providerDisabled ? (
        <div className="rconnect__saved">
          <span>
            {saved.label || provider.label} is already saved
            {saved.hint ? (
              <>
                {' '}
                (<code>{saved.hint}</code>)
              </>
            ) : saved.baseUrl ? (
              <>
                {' '}
                (<code>{saved.baseUrl}</code>)
              </>
            ) : null}
            .
          </span>
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            className="rconnect__secondary"
            onClick={onSwitchToSaved}
            disabled={busy}
          >
            Use it
          </button>
        </div>
      ) : null}

      {localBlocked ? (
        <p className="rconnect__note" role="note">
          This hosted server cannot reach <code>localhost</code> on your device. Point this to a
          public HTTPS tunnel URL, or run LinearBits locally with{' '}
          <code>ALLOW_LOCAL_LLM_ENDPOINTS=true</code>.
        </p>
      ) : null}
    </>
  );
}

/**
 * Custom/local endpoint inputs (base URL, optional display label, quick
 * OpenAI-compatible presets) rendered inside ConnectAIProviderDialog.
 */
export function CustomEndpointFields({
  ids,
  urlRef,
  provider,
  customPresets,
  baseUrl,
  label,
  busy,
  onApplyPreset,
  onBaseUrlChange,
  onLabelChange,
}: {
  ids: string;
  urlRef: RefObject<HTMLInputElement | null>;
  provider: AIProviderDefinition;
  customPresets: CustomEndpointPreset[];
  baseUrl: string;
  label: string;
  busy: boolean;
  onApplyPreset: (preset: CustomEndpointPreset) => void;
  onBaseUrlChange: (value: string) => void;
  onLabelChange: (value: string) => void;
}) {
  return (
    <>
      {provider.id === 'custom' && customPresets.length > 0 ? (
        <div className="rconnect__field">
          <span className="rconnect__label flex items-center gap-1">
            <GlobeIcon className="size-3.5" aria-hidden />
            Quick presets
          </span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {customPresets.map((preset) => (
              <button
                tabIndex={busy ? -1 : 0}
                key={preset.id}
                type="button"
                className="rounded-md border border-edge bg-panel2 px-2 py-1 text-[length:var(--fs-2xs)] font-medium text-ink hover:bg-panel"
                onClick={() => onApplyPreset(preset)}
                disabled={busy}
                title={preset.description}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rconnect__field sm:col-span-2">
          <label htmlFor={`${ids}-baseurl`} className="rconnect__label">
            Base URL (OpenAI-compatible)
          </label>
          <input
            ref={urlRef}
            id={`${ids}-baseurl`}
            type="url"
            spellCheck={false}
            value={baseUrl}
            placeholder={provider.defaultBaseUrl || 'https://api.together.xyz/v1'}
            onChange={(event) => onBaseUrlChange(event.target.value)}
            disabled={busy}
            className="w-full rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-mono text-[length:var(--fs-xs)] text-ink"
          />
        </div>
        {provider.id === 'custom' ? (
          <div className="rconnect__field sm:col-span-2">
            <label htmlFor={`${ids}-label`} className="rconnect__label">
              Display name (optional)
            </label>
            <input
              id={`${ids}-label`}
              value={label}
              placeholder="e.g. Together AI, Azure Gateway, Home vLLM"
              onChange={(event) => onLabelChange(event.target.value)}
              disabled={busy}
              className="w-full rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-xs)] text-ink"
            />
          </div>
        ) : null}
      </div>
    </>
  );
}

/**
 * Model selector with curated preset chips and an in-place Save model button
 * for already-connected providers.
 */
export function ModelPickerRow({
  ids,
  provider,
  saved,
  model,
  modelOpen,
  isCustomOrLocal,
  modelChangedFromSaved,
  saveLabel = 'Save model',
  busy,
  onOpen,
  onModelChange,
  onSaveModel,
}: {
  ids: string;
  provider: AIProviderDefinition;
  saved: AIProviderIntegrationStatus | null;
  model: string;
  modelOpen: boolean;
  isCustomOrLocal: boolean;
  modelChangedFromSaved: boolean;
  saveLabel?: string;
  busy: boolean;
  onOpen: () => void;
  onModelChange: (value: string) => void;
  onSaveModel: () => void;
}) {
  const suggestedModels = provider.suggestedModels ?? [];
  return (
    <div className="rconnect__model">
      {modelOpen || isCustomOrLocal ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <label htmlFor={`${ids}-model`} className="rconnect__label">
              Model
            </label>
            <input
              id={`${ids}-model`}
              value={model}
              spellCheck={false}
              placeholder={provider.defaultModel}
              onChange={(event) => onModelChange(event.target.value)}
              disabled={busy}
              className="min-w-0 flex-1"
            />
            {saved && modelChangedFromSaved ? (
              <button
                tabIndex={busy ? -1 : 0}
                type="button"
                className="rconnect__secondary"
                onClick={onSaveModel}
                disabled={busy}
              >
                {saveLabel}
              </button>
            ) : null}
          </div>
          {suggestedModels.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {suggestedModels.map((candidate) => (
                <button
                  tabIndex={busy ? -1 : 0}
                  key={candidate}
                  type="button"
                  onClick={() => onModelChange(candidate)}
                  disabled={busy}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                    model.trim() === candidate
                      ? 'border-accent bg-accent/10 text-ink'
                      : 'border-edge bg-panel2 text-ink2 hover:text-ink'
                  }`}
                >
                  {candidate}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <p>
          Model <code>{model || provider.defaultModel}</code>
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            className="rconnect__link"
            onClick={onOpen}
            disabled={busy}
          >
            Change
          </button>
        </p>
      )}
    </div>
  );
}

/**
 * API key input (with show/hide toggle and optional hand-off steps for cloud
 * providers) used inside ConnectAIProviderDialog.
 */
export function ConnectAIProviderKeySection({
  ids,
  keyRef,
  provider,
  saved,
  apiKey,
  showKey,
  keyOptional,
  isCustomOrLocal,
  busy,
  error,
  switchNote,
  onKeyChange,
  onPasteKey,
  onToggleShowKey,
  wrapHandoff,
}: {
  ids: string;
  keyRef: RefObject<HTMLInputElement | null>;
  provider: AIProviderDefinition;
  saved: AIProviderIntegrationStatus | null;
  apiKey: string;
  showKey: boolean;
  keyOptional: boolean;
  isCustomOrLocal: boolean;
  busy: boolean;
  error: string;
  switchNote: string;
  onKeyChange: (value: string) => void;
  onPasteKey: (text: string) => boolean;
  onToggleShowKey: () => void;
  wrapHandoff: (children: ReactNode) => ReactNode;
}) {
  const input = (
    <div className="rconnect__field">
      <label htmlFor={`${ids}-key`} className="rconnect__label">
        {provider.label} API key{keyOptional ? ' (optional)' : ''}
      </label>
      <div className="rconnect__key">
        <input
          ref={keyRef}
          id={`${ids}-key`}
          type={showKey ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          value={apiKey}
          placeholder={saved ? 'Paste a new key to replace the saved one' : provider.keyPlaceholder}
          onChange={(event) => onKeyChange(event.target.value)}
          onPaste={
            isCustomOrLocal
              ? undefined
              : (event) => {
                  if (!onPasteKey(event.clipboardData.getData('text'))) return;
                  event.preventDefault();
                }
          }
          disabled={busy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${ids}-error` : undefined}
        />
        <button
          tabIndex={busy ? -1 : 0}
          type="button"
          className="rconnect__reveal"
          onClick={onToggleShowKey}
          aria-label={showKey ? 'Hide key' : 'Show key'}
          aria-pressed={showKey}
          disabled={busy}
        >
          {showKey ? (
            <EyeOffIcon className="size-3.5" aria-hidden />
          ) : (
            <EyeIcon className="size-3.5" aria-hidden />
          )}
        </button>
      </div>
      {!isCustomOrLocal && switchNote ? <p className="rconnect__note">{switchNote}</p> : null}
    </div>
  );
  return isCustomOrLocal ? input : <>{wrapHandoff(input)}</>;
}

/** Dialog footer actions for ConnectAIProviderDialog. */
export function ConnectAIProviderFooter({
  phase,
  needsSignIn,
  doneRef,
  providerLabel,
  busy,
  loading,
  providerDisabled,
  keyOptional,
  hasApiKey,
  onClose,
  onOpenSettings,
  onConnect,
}: {
  phase: 'form' | 'saving' | 'done';
  needsSignIn: boolean;
  doneRef: RefObject<HTMLButtonElement | null>;
  providerLabel: string;
  busy: boolean;
  loading: boolean;
  providerDisabled: boolean;
  keyOptional: boolean;
  hasApiKey: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onConnect: () => void;
}) {
  return (
    <footer className="jobs-dialog__foot rconnect__foot">
      {phase === 'done' ? (
        <button
          tabIndex={0}
          ref={doneRef}
          type="button"
          className="rconnect__primary"
          onClick={onClose}
        >
          Done
        </button>
      ) : needsSignIn ? null : (
        <>
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            className="rconnect__ghost"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            disabled={busy}
          >
            <Settings2Icon className="size-3.5" aria-hidden />
            All AI settings
          </button>
          <span className="flex-1" />
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            className="rconnect__secondary"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            tabIndex={busy || loading || providerDisabled ? -1 : 0}
            type="button"
            className="rconnect__primary"
            onClick={onConnect}
            disabled={busy || loading || providerDisabled}
          >
            {busy ? (
              <>
                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                Checking with {providerLabel}…
              </>
            ) : keyOptional && !hasApiKey ? (
              'Test & connect endpoint'
            ) : (
              'Test and connect'
            )}
          </button>
        </>
      )}
    </footer>
  );
}
