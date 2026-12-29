import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangleIcon, PlugIcon, RefreshCwIcon } from 'lucide-react';
import { getAdminSiteConfig, putAdminSiteConfig } from '@linearbits/shared/api/adminUsersApi';
import type { SiteConfig } from '@linearbits/shared/api/usersApi';
import { cn } from '@linearbits/shared/ui/cn';
import {
  btnCls,
  ErrorRetry,
  inputCls,
  LoadingLine,
  useAdminSaveShortcut,
  useUnsavedChangesWarning,
  useToast,
  useAdminModulePermission,
} from './host';
import { useSiteConfig } from '@/platform/config/siteConfigContext';
import {
  EXTENSION_MARKETPLACE_HOSTS,
  EXTENSION_STORE_KEYS,
  EXTENSION_STORE_LABELS,
  type ExtensionStoreKey,
} from '@/lib/integrations/extensionStores';
import { DEFAULT_JOBS_SITE_CONFIG } from '@/lib/siteConfig';
import type { JobsTab } from './jobsHealth';
import type { JobsHealth } from './useJobsHealth';
import {
  hydrateSettingsForm,
  JobsSettingsSidebar,
  sameSettingsForm,
  SettingsCard,
  STORE_ICONS,
  storeUrlError,
  type SettingsForm,
} from './JobsSettingsParts';

export { storeUrlError } from './JobsSettingsParts';

type VersionedConfig = SiteConfig & { configVersion?: string };

/**
 * Jobs → Settings: where the Job Companion extension installs from — the
 * `jobs` block of the site config, saved with the same version check Site
 * Config uses. Beside it: live module stats and links to Connections & AI.
 */
export function JobsSettingsPanel({
  health,
  onOpenTab,
}: {
  health: JobsHealth;
  onOpenTab: (tab: JobsTab, params?: Record<string, string>) => void;
}) {
  const { toast } = useToast();
  const { refresh: refreshSiteConfig } = useSiteConfig();
  const canManage = useAdminModulePermission('config', 'manage');
  const readOnly = !canManage;
  const [config, setConfig] = useState<VersionedConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [baseline, setBaseline] = useState<SettingsForm>(() => hydrateSettingsForm(null));
  const [form, setForm] = useState<SettingsForm>(() => hydrateSettingsForm(null));
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const next = (await getAdminSiteConfig()) as VersionedConfig | null;
      if (!next) throw new Error('Could not read the site configuration.');
      const hydrated = hydrateSettingsForm(next);
      setConfig(next);
      setBaseline(hydrated);
      setForm(hydrated);
      setConflict(false);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : 'Could not read the site configuration.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = !sameSettingsForm(form, baseline);
  const storeErrors = useMemo(() => {
    const errors = {} as Record<ExtensionStoreKey, string>;
    for (const store of EXTENSION_STORE_KEYS)
      errors[store] = storeUrlError(store, form.stores[store]);
    return errors;
  }, [form.stores]);
  const invalid = EXTENSION_STORE_KEYS.some((store) => storeErrors[store] !== '');
  const canSave = !readOnly && dirty && !invalid && !saving && !loading && !conflict;

  useUnsavedChangesWarning(dirty && !readOnly);

  const save = useCallback(() => {
    if (!canSave) return;
    setSaving(true);
    void (async () => {
      const body: SiteConfig & { expectedVersion?: string } = {
        jobs: {
          extensionStores: {
            chrome: form.stores.chrome.trim(),
            edge: form.stores.edge.trim(),
            firefox: form.stores.firefox.trim(),
            safari: form.stores.safari.trim(),
          },
        },
        ...(config?.configVersion ? { expectedVersion: config.configVersion } : {}),
      };
      const result = await putAdminSiteConfig(body);
      setSaving(false);
      if (!result.ok) {
        if (result.status === 409) {
          setConflict(true);
          toast('Jobs settings changed elsewhere. Nothing was saved.', 'bad');
          return;
        }
        toast(result.error, 'bad');
        return;
      }
      const saved = result.data as VersionedConfig;
      const hydrated = hydrateSettingsForm(saved);
      setConfig(saved);
      setBaseline(hydrated);
      setForm(hydrated);
      setSavedAt(new Date());
      void refreshSiteConfig();
      toast('Jobs settings saved', 'good');
    })();
  }, [canSave, config?.configVersion, form, refreshSiteConfig, toast]);

  const saveScope = useAdminSaveShortcut(save, canSave);

  if (loading && !config) return <LoadingLine>Loading Jobs settings…</LoadingLine>;
  if (loadError && !config) {
    return <ErrorRetry message={loadError} onRetry={() => void load()} />;
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" ref={saveScope}>
      <div className="mx-auto grid w-full max-w-[96rem] gap-3 p-3 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-start gap-3">
          {conflict ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color:color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-2 text-xs text-ink"
            >
              <AlertTriangleIcon className="h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                Someone saved the site configuration after you opened this page. Reload to see their
                changes; your edits here are discarded.
              </span>
              <button tabIndex={0} type="button" className={btnCls} onClick={() => void load()}>
                <RefreshCwIcon className="h-3.5 w-3.5" aria-hidden="true" />
                Reload
              </button>
            </div>
          ) : null}

          <SettingsCard
            icon={PlugIcon}
            color="var(--good)"
            title="Job Companion extension listings"
            description="Where the Install buttons send members, per browser. Leave a store empty to hide its button (Chrome falls back to the published listing). Only the store’s own marketplace is accepted."
          >
            <fieldset
              disabled={readOnly || saving}
              aria-label="Extension store listings"
              className="grid gap-2.5 lg:grid-cols-2"
            >
              {EXTENSION_STORE_KEYS.map((store) => {
                const Icon = STORE_ICONS[store];
                const value = form.stores[store];
                const error = storeErrors[store];
                const fallback = DEFAULT_JOBS_SITE_CONFIG.extensionStores[store];
                const status = error
                  ? { label: 'Invalid', className: 'bg-bad/10 text-bad' }
                  : value.trim()
                    ? { label: 'Listed', className: 'bg-good/10 text-good' }
                    : fallback
                      ? { label: 'Published listing', className: 'bg-accent/10 text-accent' }
                      : { label: 'Hidden', className: 'bg-panel2 text-ink3' };
                const inputId = `jobs-store-${store}`;
                return (
                  <div key={store} className="rounded-lg border border-edge bg-panel p-2.5">
                    <div className="mb-1.5 flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5 text-ink3" aria-hidden="true" />
                      <label htmlFor={inputId} className="text-xs font-semibold text-ink">
                        {EXTENSION_STORE_LABELS[store]} listing
                      </label>
                      <span
                        className={cn(
                          'ms-auto rounded-full px-2 py-0.5 text-xs font-semibold',
                          status.className,
                        )}
                      >
                        {status.label}
                      </span>
                    </div>
                    <input
                      id={inputId}
                      type="url"
                      inputMode="url"
                      value={value}
                      placeholder={fallback || `https://${EXTENSION_MARKETPLACE_HOSTS[store][0]}/…`}
                      aria-invalid={error ? true : undefined}
                      aria-describedby={error ? `${inputId}-error` : undefined}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          stores: { ...current.stores, [store]: event.target.value },
                        }))
                      }
                      className={cn(inputCls, error && 'border-bad/60')}
                    />
                    {error ? (
                      <p id={`${inputId}-error`} className="mt-1 text-xs text-bad">
                        {error}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </fieldset>
          </SettingsCard>
        </div>

        <JobsSettingsSidebar
          health={health}
          canManage={canManage}
          readOnly={readOnly}
          dirty={dirty}
          invalid={invalid}
          saving={saving}
          canSave={canSave}
          savedAt={savedAt}
          onSave={save}
          onDiscard={() => setForm(baseline)}
          onOpenTab={onOpenTab}
        />
      </div>
    </div>
  );
}
