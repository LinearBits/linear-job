import { useState, type RefObject } from 'react';
import { EyeIcon, EyeOffIcon, Loader2Icon, SparklesIcon, Trash2Icon } from 'lucide-react';
import { ConfirmDialog } from '@linearbits/sdk/ui';
import type {
  AIProviderDefinition,
  AIProviderIntegrationStatus,
  CustomEndpointPreset,
  ProfileIntegrations,
} from '@/platform/api/profileIntegrationsApi';

export function isLoopbackEndpoint(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[\:\:1\])(:|\/|$)/i.test(url.trim());
}

/** Summary row for an already-connected provider with Activate, Verify, and Remove actions. */
export function AISavedProviderBanner({
  selected,
  selectedSaved,
  isCustomOrLocal,
  verifiedTime,
  readOnly,
  saving,
  verifying,
  confirmDelete,
  sectionRef,
  onActivate,
  onVerify,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
}: {
  selected: AIProviderDefinition;
  selectedSaved: AIProviderIntegrationStatus;
  isCustomOrLocal: boolean;
  verifiedTime: string | undefined;
  readOnly: boolean;
  saving: boolean;
  verifying: boolean;
  confirmDelete: boolean;
  sectionRef: RefObject<HTMLElement | null>;
  onActivate: () => void;
  onVerify: () => void;
  onRequestDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-2xs)]">
      <div className="min-w-0">
        <span className="font-medium text-ink">
          {selectedSaved.hint ? (
            <>
              Saved key <code>{selectedSaved.hint}</code>
            </>
          ) : isCustomOrLocal ? (
            <>
              Saved endpoint
              {selectedSaved.baseUrl ? (
                <>
                  {' '}
                  <code>{selectedSaved.baseUrl}</code>
                </>
              ) : null}
            </>
          ) : (
            'Saved key'
          )}
        </span>
        <span className="ml-1.5 text-ink3">
          · Model <code>{selectedSaved.model || selected.defaultModel}</code>
        </span>
        {verifiedTime ? <span className="ml-1.5 text-good">· Verified {verifiedTime}</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {!selectedSaved.active ? (
          <button
            tabIndex={readOnly || saving ? -1 : 0}
            type="button"
            disabled={readOnly || saving}
            className="jobs-btn-soft"
            onClick={onActivate}
          >
            Set active
          </button>
        ) : null}
        <button
          tabIndex={readOnly || verifying ? -1 : 0}
          type="button"
          disabled={readOnly || verifying}
          className="jobs-btn-soft"
          onClick={onVerify}
        >
          {verifying ? <Loader2Icon className="size-3 animate-spin" aria-hidden /> : null}
          Verify
        </button>
        <button
          tabIndex={readOnly || saving ? -1 : 0}
          type="button"
          disabled={readOnly || saving}
          className="jobs-btn-soft"
          aria-label={`Remove ${selected.label}`}
          onClick={onRequestDelete}
        >
          <Trash2Icon className="size-3" aria-hidden />
          Remove
        </button>
        <ConfirmDialog
          restoreFocusTo={sectionRef}
          open={confirmDelete && !readOnly}
          title={`Remove ${selected.label}?`}
          body="Jobs and Learn will lose access to this saved connection. You can add it again anytime."
          confirmLabel="Remove"
          busy={saving}
          busyLabel="Removing…"
          onConfirm={onConfirmDelete}
          onClose={onCancelDelete}
        />
      </div>
    </div>
  );
}

/** Compact custom/local endpoint inputs (presets, base URL, optional label, optional key) for Jobs Settings. */
export function AICustomEndpointForm({
  ids,
  keyRef,
  selected,
  customPresets,
  localBlocked,
  baseUrl,
  label,
  apiKey,
  keyOptional,
  readOnly,
  saving,
  onApplyPreset,
  onBaseUrlChange,
  onLabelChange,
  onKeyChange,
  onConnect,
}: {
  ids: string;
  keyRef: RefObject<HTMLInputElement | null>;
  selected: AIProviderDefinition;
  customPresets: CustomEndpointPreset[];
  localBlocked: boolean;
  baseUrl: string;
  label: string;
  apiKey: string;
  keyOptional: boolean;
  readOnly: boolean;
  saving: boolean;
  onApplyPreset: (preset: CustomEndpointPreset) => void;
  onBaseUrlChange: (value: string) => void;
  onLabelChange: (value: string) => void;
  onKeyChange: (value: string) => void;
  onConnect: () => void;
}) {
  const [showKey, setShowKey] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <AIEndpointFields
        ids={ids}
        selected={selected}
        customPresets={customPresets}
        localBlocked={localBlocked}
        baseUrl={baseUrl}
        label={label}
        readOnly={readOnly}
        saving={saving}
        onApplyPreset={onApplyPreset}
        onBaseUrlChange={onBaseUrlChange}
        onLabelChange={onLabelChange}
      />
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
            keyOptional ? `${selected.keyPlaceholder} (optional)` : selected.keyPlaceholder
          }
          onChange={(e) => onKeyChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onConnect();
          }}
          className="min-w-0 flex-1 rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-mono text-[length:var(--fs-xs)] text-ink"
        />
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft"
          onClick={() => setShowKey((v) => !v)}
          aria-label={showKey ? 'Hide key' : 'Show key'}
        >
          {showKey ? (
            <EyeOffIcon className="size-3.5" aria-hidden />
          ) : (
            <EyeIcon className="size-3.5" aria-hidden />
          )}
        </button>
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-hue"
          disabled={readOnly || saving || (!keyOptional && !apiKey.trim())}
          onClick={onConnect}
        >
          {saving ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
          {saving ? 'Verifying…' : 'Connect'}
        </button>
      </div>
    </div>
  );
}

/** Compact custom/local endpoint inputs (presets, base URL, optional label) for Jobs Settings. */
export function AIEndpointFields({
  ids,
  selected,
  customPresets,
  localBlocked,
  baseUrl,
  label,
  readOnly,
  saving,
  onApplyPreset,
  onBaseUrlChange,
  onLabelChange,
}: {
  ids: string;
  selected: AIProviderDefinition;
  customPresets: CustomEndpointPreset[];
  localBlocked: boolean;
  baseUrl: string;
  label: string;
  readOnly: boolean;
  saving: boolean;
  onApplyPreset: (preset: CustomEndpointPreset) => void;
  onBaseUrlChange: (value: string) => void;
  onLabelChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {localBlocked ? (
        <p className="text-[length:var(--fs-2xs)] text-warn" role="note">
          This hosted server cannot reach <code>localhost</code>. Use a public HTTPS tunnel URL, or
          run locally with <code>ALLOW_LOCAL_LLM_ENDPOINTS=true</code>.
        </p>
      ) : null}
      {selected.id === 'custom' && customPresets.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {customPresets.map((preset) => (
            <button
              tabIndex={readOnly || saving ? -1 : 0}
              key={preset.id}
              type="button"
              disabled={readOnly || saving}
              onClick={() => onApplyPreset(preset)}
              className="rounded-md border border-edge bg-panel px-2 py-0.5 text-[length:var(--fs-2xs)] font-medium text-ink2 hover:text-ink disabled:opacity-50"
            >
              {preset.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <label
          htmlFor={`${ids}-baseurl`}
          className="flex flex-col gap-1 text-[length:var(--fs-2xs)] font-medium text-ink2 sm:col-span-2"
        >
          Base URL (OpenAI-compatible)
          <input
            id={`${ids}-baseurl`}
            type="url"
            spellCheck={false}
            value={baseUrl}
            disabled={readOnly || saving}
            placeholder={selected.defaultBaseUrl || 'https://api.together.xyz/v1'}
            onChange={(e) => onBaseUrlChange(e.target.value)}
            className="rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-mono text-[length:var(--fs-xs)] text-ink"
          />
        </label>
        {selected.id === 'custom' ? (
          <label
            htmlFor={`${ids}-label`}
            className="flex flex-col gap-1 text-[length:var(--fs-2xs)] font-medium text-ink2 sm:col-span-2"
          >
            Display name (optional)
            <input
              id={`${ids}-label`}
              value={label}
              disabled={readOnly || saving}
              placeholder="e.g. Together AI, Azure Gateway, Home vLLM"
              onChange={(e) => onLabelChange(e.target.value)}
              className="rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-xs)] text-ink"
            />
          </label>
        ) : null}
      </div>
    </div>
  );
}

/** Compact inline model editor with curated suggestions and a working Save button. */
export function AIModelOverrideRow({
  id,
  selected,
  selectedSaved,
  model,
  endpointChanged = false,
  alwaysOpen = false,
  readOnly,
  saving,
  onModelChange,
  onSaveModel,
}: {
  id: string;
  selected: AIProviderDefinition;
  selectedSaved: AIProviderIntegrationStatus | null;
  model: string;
  endpointChanged?: boolean;
  alwaysOpen?: boolean;
  readOnly: boolean;
  saving: boolean;
  onModelChange: (value: string) => void;
  onSaveModel: () => void;
}) {
  const suggestions = selected.suggestedModels ?? [];
  const changed =
    Boolean(selectedSaved) &&
    ((Boolean(model.trim()) && model.trim() !== selectedSaved?.model) || endpointChanged);
  const content = (
    <div className="mt-1.5 flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <label htmlFor={id}>Model</label>
        <input
          id={id}
          value={model}
          spellCheck={false}
          disabled={readOnly || saving}
          placeholder={selected.defaultModel}
          onChange={(e) => onModelChange(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-edge bg-panel px-2 py-1 font-mono text-[length:var(--fs-2xs)] text-ink"
        />
        {changed ? (
          <button
            tabIndex={readOnly || saving ? -1 : 0}
            type="button"
            disabled={readOnly || saving}
            onClick={onSaveModel}
            className="rounded-lg border border-edge bg-panel px-2 py-1 text-[length:var(--fs-2xs)] font-semibold text-ink hover:bg-panel2 disabled:opacity-50"
          >
            {endpointChanged ? 'Save settings' : 'Save model'}
          </button>
        ) : null}
      </div>
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {suggestions.map((candidate) => (
            <button
              tabIndex={readOnly || saving ? -1 : 0}
              key={candidate}
              type="button"
              disabled={readOnly || saving}
              onClick={() => onModelChange(candidate)}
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
  );
  if (alwaysOpen) return <div className="text-[length:var(--fs-2xs)] text-ink3">{content}</div>;
  return (
    <details className="text-[length:var(--fs-2xs)] text-ink3">
      <summary className="cursor-pointer select-none">Model for {selected.label}</summary>
      {content}
    </details>
  );
}

/** Per-feature routing dropdowns letting users assign different saved keys to résumé, writing, or apply tools. */
export function AIFeatureRoutesCard({
  routes,
  configuredProviders,
  status,
  readOnly,
  routeSaving,
  onChange,
}: {
  routes: ReadonlyArray<{ key: 'resume' | 'writing' | 'apply'; label: string; hint: string }>;
  configuredProviders: AIProviderDefinition[];
  status: ProfileIntegrations | null;
  readOnly: boolean;
  routeSaving: boolean;
  onChange: (featureKey: 'resume' | 'writing' | 'apply', providerId: string) => void;
}) {
  return (
    <div className="rounded-md border border-edge bg-panel2/40 p-2.5">
      <p className="mb-1.5 flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
        <SparklesIcon className="size-3.5 text-ink2" aria-hidden />
        Which key each tool uses
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(11rem,100%),1fr))] gap-2">
        {routes.map((feat) => {
          // A route to a provider whose key was removed falls back to the active key.
          const routed = status?.ai?.routes?.[feat.key]?.provider ?? '';
          const current = configuredProviders.some((p) => p.id === routed) ? routed : '';
          return (
            <label key={feat.key} className="flex flex-col gap-1 text-[length:var(--fs-2xs)]">
              <span className="font-medium text-ink2" title={feat.hint}>
                {feat.label}
              </span>
              <select
                aria-label={`${feat.label} provider`}
                disabled={readOnly}
                // Not `disabled` while saving: that drops keyboard focus out of the select.
                aria-disabled={routeSaving || undefined}
                value={current}
                onChange={(e) => onChange(feat.key, e.target.value)}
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
  );
}
