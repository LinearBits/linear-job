import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  ArrowDownAZ,
  ArrowUpRight,
  BrainCircuit,
  Building2,
  Check,
  Chrome,
  Clock3,
  Cloud,
  Code2,
  Compass,
  Database,
  DollarSign,
  FlaskConical,
  Ghost,
  Globe,
  LayoutGrid,
  LayoutTemplate,
  Layers,
  List,
  Loader2,
  Lock,
  Network,
  Plug,
  RefreshCw,
  RotateCcw,
  Rss,
  Save,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Users,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { getAdminSiteConfig, putAdminSiteConfig } from '@linearbits/shared/api/adminUsersApi';
import type { JobsBoardSort, JobsBoardView, SiteConfig } from '@linearbits/shared/api/usersApi';
import { cn } from '@linearbits/shared/ui/cn';
import {
  btnCls,
  ErrorRetry,
  inputCls,
  LoadingLine,
  primaryBtnCls,
  UnsavedPill,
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
  trustedStoreHref,
  type ExtensionStoreKey,
} from '@/lib/integrations/extensionStores';
import {
  DEFAULT_JOBS_SITE_CONFIG,
  JOBS_BOARD_SORTS,
  normalizeJobsSiteConfig,
} from '@/lib/siteConfig';
import { countLabel } from '@/lib/utils/plural';
import { pollFreshness, pollIntervalMinutes, type JobsTab } from './jobsHealth';
import { ROLE_CATEGORIES, roleLabel, type RoleCategory } from './jobsVocabulary';
import type { JobsHealth } from './useJobsHealth';

const URL_MAX = 300;
const CONFIGURATION_LINKS = [
  { label: 'Manage company boards', icon: Building2, tab: 'sources' },
  { label: 'Aggregator feeds and limits', icon: Rss, tab: 'sources', params: { view: 'feeds' } },
  { label: 'Manage extension connections', icon: Plug, tab: 'extension' },
  { label: 'AI providers and apply pacing', icon: BrainCircuit, tab: 'ai' },
] as const;

type SettingsForm = {
  defaultView: JobsBoardView;
  defaultSort: JobsBoardSort;
  featuredRoles: string[];
  stores: Record<ExtensionStoreKey, string>;
};

type VersionedConfig = SiteConfig & { configVersion?: string };

const VIEW_OPTIONS: readonly {
  id: JobsBoardView;
  label: string;
  hint: string;
  icon: LucideIcon;
}[] = [
  { id: 'list', label: 'List', hint: 'Dense rows, aligned columns', icon: List },
  { id: 'grid', label: 'Cards', hint: 'Roomier cards, two to four across', icon: LayoutGrid },
];

const SORT_OPTIONS: Readonly<
  Record<JobsBoardSort, { label: string; hint: string; icon: LucideIcon }>
> = {
  fresh: { label: 'Freshest first', hint: 'Recently seen or updated', icon: Zap },
  relevance: { label: 'Most relevant', hint: 'Best match for the search', icon: Compass },
  posted: { label: 'Newest posting', hint: 'By the employer’s post date', icon: Clock3 },
  salary: { label: 'Highest salary', hint: 'Disclosed pay, top first', icon: DollarSign },
  ghost: { label: 'Lowest ghost risk', hint: 'Most likely still open', icon: Ghost },
  company: { label: 'Company A–Z', hint: 'Alphabetical by employer', icon: ArrowDownAZ },
};

const ROLE_ICONS: Readonly<Record<RoleCategory, { icon: LucideIcon; color: string }>> = {
  software: { icon: Code2, color: '#0ea5e9' },
  frontend: { icon: LayoutTemplate, color: '#d946ef' },
  backend: { icon: Server, color: '#6366f1' },
  fullstack: { icon: Layers, color: '#8b5cf6' },
  mobile: { icon: Smartphone, color: '#f43f5e' },
  data: { icon: Database, color: '#06b6d4' },
  ai: { icon: BrainCircuit, color: '#a855f7' },
  devops: { icon: Cloud, color: '#3b82f6' },
  security: { icon: ShieldCheck, color: '#10b981' },
  qa: { icon: FlaskConical, color: '#f59e0b' },
  it_ops: { icon: Wrench, color: '#f97316' },
  architect: { icon: Network, color: '#14b8a6' },
  leadership: { icon: Users, color: '#e11d48' },
};

const STORE_ICONS: Readonly<Record<ExtensionStoreKey, LucideIcon>> = {
  chrome: Chrome,
  edge: Globe,
  firefox: Globe,
  safari: Compass,
};

function hydrate(config: SiteConfig | null): SettingsForm {
  const jobs = normalizeJobsSiteConfig(config?.jobs);
  const stored: Partial<Record<string, unknown>> = config?.jobs?.extensionStores ?? {};
  const stores = {} as Record<ExtensionStoreKey, string>;
  for (const store of EXTENSION_STORE_KEYS) {
    const value = stored[store];
    stores[store] = typeof value === 'string' ? value.trim() : '';
  }
  return {
    defaultView: jobs.defaultView,
    defaultSort: jobs.defaultSort,
    featuredRoles: jobs.featuredRoles,
    stores,
  };
}

function sameForm(a: SettingsForm, b: SettingsForm): boolean {
  return (
    a.defaultView === b.defaultView &&
    a.defaultSort === b.defaultSort &&
    a.featuredRoles.join('|') === b.featuredRoles.join('|') &&
    EXTENSION_STORE_KEYS.every((store) => a.stores[store].trim() === b.stores[store].trim())
  );
}

/** An extension listing: empty, or https on that store's own marketplace host. */
export function storeUrlError(store: ExtensionStoreKey, value: string): string {
  const href = value.trim();
  if (!href) return '';
  if (href.length > URL_MAX) return `Keep it under ${URL_MAX} characters.`;
  if (trustedStoreHref(store, href)) return '';
  return `Use an https:// link on ${EXTENSION_MARKETPLACE_HOSTS[store].join(' or ')}.`;
}

/** A titled settings card with a coloured icon tile. */
function SettingsCard({
  icon: Icon,
  color,
  title,
  description,
  aside,
  children,
}: {
  icon: LucideIcon;
  color: string;
  title: string;
  description: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      style={{ '--card-hue': color } as CSSProperties}
      className="rounded-xl border border-edge bg-panel bg-[linear-gradient(180deg,color-mix(in_srgb,var(--card-hue)_7%,transparent),transparent_5rem)] p-3.5 shadow-sm"
    >
      <header className="mb-3 flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-[color:color-mix(in_srgb,var(--card-hue)_16%,transparent)] text-[color:var(--card-hue)] ring-1 ring-inset ring-[color:color-mix(in_srgb,var(--card-hue)_30%,transparent)]"
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 text-[11.5px] leading-snug text-ink3">{description}</p>
        </div>
        {aside ? <div className="shrink-0">{aside}</div> : null}
      </header>
      {children}
    </section>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'good' | 'warn' | 'bad';
}) {
  return (
    <div className="rounded-lg border border-edge bg-panel2/50 px-2.5 py-2">
      <dt className="text-[10.5px] font-semibold uppercase tracking-wide text-ink3">{label}</dt>
      <dd
        className={cn(
          'mt-0.5 text-[17px] font-semibold tabular-nums leading-tight text-ink',
          tone === 'good' && 'text-good',
          tone === 'warn' && 'text-warn',
          tone === 'bad' && 'text-bad',
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * Jobs → Settings: the operator defaults every member's board starts from
 * (view, sort), the role categories Jobs Home features, and where the Job
 * Companion extension installs from — the `jobs` block of the site config,
 * saved with the same version check Site Config uses. Beside it: where the
 * catalog comes from, with ways into the boards and feeds.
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
  const [baseline, setBaseline] = useState<SettingsForm>(() => hydrate(null));
  const [form, setForm] = useState<SettingsForm>(() => hydrate(null));
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const next = (await getAdminSiteConfig()) as VersionedConfig | null;
      if (!next) throw new Error('Could not read the site configuration.');
      const hydrated = hydrate(next);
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

  const dirty = !sameForm(form, baseline);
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
          defaultView: form.defaultView,
          defaultSort: form.defaultSort,
          featuredRoles: [...form.featuredRoles],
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
      const hydrated = hydrate(saved);
      setConfig(saved);
      setBaseline(hydrated);
      setForm(hydrated);
      setSavedAt(new Date());
      void refreshSiteConfig();
      toast('Jobs settings saved', 'good');
    })();
  }, [canSave, config?.configVersion, form, refreshSiteConfig, toast]);

  const saveScope = useAdminSaveShortcut(save, canSave);

  const toggleRole = (role: RoleCategory) =>
    setForm((current) => ({
      ...current,
      featuredRoles: current.featuredRoles.includes(role)
        ? current.featuredRoles.filter((id) => id !== role)
        : [...current.featuredRoles, role],
    }));

  const kpis = health.kpis;
  const freshness = kpis
    ? pollFreshness(kpis.catalog.pollStaleMinutes, pollIntervalMinutes(health.loops))
    : null;
  const browseOrder: readonly string[] =
    form.featuredRoles.length > 0 ? form.featuredRoles : ROLE_CATEGORIES;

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
              <AlertTriangle className="h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                Someone saved the site configuration after you opened this page. Reload to see their
                changes; your edits here are discarded.
              </span>
              <button type="button" className={btnCls} onClick={() => void load()}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Reload
              </button>
            </div>
          ) : null}

          <SettingsCard
            icon={SlidersHorizontal}
            color="#0ea5e9"
            title="Job board defaults"
            description="How Find jobs opens for a member who has not picked their own view or sort. Members override both in Profile → Jobs."
          >
            <fieldset
              disabled={readOnly || saving}
              aria-label="Board defaults"
              className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]"
            >
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink3">
                  Results view
                </p>
                <div
                  role="radiogroup"
                  aria-label="Default results view"
                  className="grid grid-cols-2 gap-2"
                >
                  {VIEW_OPTIONS.map((option) => {
                    const selected = form.defaultView === option.id;
                    const Icon = option.icon;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() =>
                          setForm((current) => ({ ...current, defaultView: option.id }))
                        }
                        className={cn(
                          'flex flex-col items-start gap-1 rounded-lg border px-2.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50',
                          selected
                            ? 'border-sky-400/60 bg-sky-500/10'
                            : 'border-edge bg-panel hover:border-sky-400/40',
                        )}
                      >
                        <span className="flex w-full items-center gap-1.5 text-xs font-semibold text-ink">
                          <Icon
                            className={cn('h-3.5 w-3.5', selected ? 'text-sky-500' : 'text-ink3')}
                            aria-hidden="true"
                          />
                          {option.label}
                          {selected ? (
                            <Check
                              className="ms-auto h-3.5 w-3.5 text-sky-500"
                              aria-hidden="true"
                            />
                          ) : null}
                        </span>
                        <span className="text-[11px] leading-snug text-ink3">{option.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink3">
                  Sort order
                </p>
                <div
                  role="radiogroup"
                  aria-label="Default sort"
                  className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3"
                >
                  {JOBS_BOARD_SORTS.map((sort) => {
                    const option = SORT_OPTIONS[sort];
                    const selected = form.defaultSort === sort;
                    const Icon = option.icon;
                    return (
                      <button
                        key={sort}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setForm((current) => ({ ...current, defaultSort: sort }))}
                        className={cn(
                          'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50',
                          selected
                            ? 'border-sky-400/60 bg-sky-500/10'
                            : 'border-edge bg-panel hover:border-sky-400/40',
                        )}
                      >
                        <Icon
                          className={cn(
                            'h-3.5 w-3.5 shrink-0',
                            selected ? 'text-sky-500' : 'text-ink3',
                          )}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-ink">
                            {option.label}
                          </span>
                          <span className="block truncate text-[11px] text-ink3">
                            {option.hint}
                          </span>
                        </span>
                        {selected ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-sky-500" aria-hidden="true" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </fieldset>
          </SettingsCard>

          <SettingsCard
            icon={Sparkles}
            color="#8b5cf6"
            title="Featured roles on Jobs Home"
            description="The Browse chips under the Home search, in the order you pick them. Pick none to show all 13 categories."
            aside={
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className={btnCls}
                  disabled={
                    readOnly || saving || form.featuredRoles.length === ROLE_CATEGORIES.length
                  }
                  onClick={() =>
                    setForm((current) => ({ ...current, featuredRoles: [...ROLE_CATEGORIES] }))
                  }
                >
                  Select all
                </button>
                <button
                  type="button"
                  className={btnCls}
                  disabled={readOnly || saving || form.featuredRoles.length === 0}
                  onClick={() => setForm((current) => ({ ...current, featuredRoles: [] }))}
                >
                  Clear
                </button>
              </div>
            }
          >
            <fieldset disabled={readOnly || saving} aria-label="Featured role categories">
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {ROLE_CATEGORIES.map((role) => {
                  const visual = ROLE_ICONS[role];
                  const Icon = visual.icon;
                  const position = form.featuredRoles.indexOf(role);
                  const selected = position >= 0;
                  return (
                    <li key={role}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleRole(role)}
                        style={{ '--role-hue': visual.color } as CSSProperties}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--role-hue)_45%,transparent)]',
                          selected
                            ? 'border-[color:color-mix(in_srgb,var(--role-hue)_45%,transparent)] bg-[color:color-mix(in_srgb,var(--role-hue)_10%,transparent)] text-ink'
                            : 'border-edge bg-panel text-ink2 hover:border-[color:color-mix(in_srgb,var(--role-hue)_35%,transparent)]',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className="grid size-6 shrink-0 place-items-center rounded-md bg-[color:color-mix(in_srgb,var(--role-hue)_14%,transparent)] text-[color:var(--role-hue)]"
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{roleLabel(role)}</span>
                        {kpis?.byRole[role] != null ? (
                          <span className="text-[10.5px] font-medium tabular-nums text-ink3">
                            {(kpis.byRole[role] ?? 0).toLocaleString()}
                          </span>
                        ) : null}
                        {selected ? (
                          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[color:var(--role-hue)] text-[10px] font-bold text-white">
                            {position + 1}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
            <div className="mt-3 rounded-lg border border-dashed border-edge bg-panel2/40 px-2.5 py-2">
              <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-ink3">
                Members see
              </p>
              <ul aria-label="Browse chips preview" className="flex flex-wrap gap-1.5">
                {browseOrder.map((role) => {
                  const visual = ROLE_ICONS[role as RoleCategory];
                  const Icon = visual?.icon ?? Code2;
                  return (
                    <li
                      key={role}
                      style={{ '--role-hue': visual?.color ?? '#64748b' } as CSSProperties}
                      className="inline-flex h-6 items-center gap-1 rounded-full border border-edge bg-panel px-2 text-[11px] font-semibold text-ink2"
                    >
                      <Icon className="h-3 w-3 text-[color:var(--role-hue)]" aria-hidden="true" />
                      {roleLabel(role)}
                    </li>
                  );
                })}
              </ul>
            </div>
          </SettingsCard>

          <SettingsCard
            icon={Plug}
            color="#10b981"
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
                      ? { label: 'Published listing', className: 'bg-sky-500/10 text-sky-600' }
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
                          'ms-auto rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold',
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
                      <p id={`${inputId}-error`} className="mt-1 text-[11px] text-bad">
                        {error}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </fieldset>
          </SettingsCard>
        </div>

        <aside className="grid content-start gap-3 xl:sticky xl:top-3 xl:self-start">
          <SettingsCard
            icon={Save}
            color="#60a5fa"
            title="Save changes"
            description="Saved to the site configuration with a version check, so two operators never overwrite each other."
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" className={primaryBtnCls} disabled={!canSave} onClick={save}>
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Save settings
              </button>
              <button
                type="button"
                className={btnCls}
                disabled={!dirty || saving}
                onClick={() => setForm(baseline)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Discard
              </button>
              {dirty ? <UnsavedPill /> : null}
            </div>
            <p className="mt-2 text-[11px] text-ink3" role="status">
              {readOnly
                ? 'View only: changing these needs Site Config · manage.'
                : invalid
                  ? 'Fix the highlighted listing to save.'
                  : savedAt
                    ? `Saved at ${savedAt.toLocaleTimeString()}.`
                    : dirty
                      ? 'Press ⌘S to save.'
                      : 'No unsaved changes.'}
            </p>
          </SettingsCard>

          <SettingsCard
            icon={Wrench}
            color="#f59e0b"
            title="Module configuration"
            description="Manage job sources, Job Companion connections and AI Apply."
          >
            <dl className="grid grid-cols-2 gap-2">
              <Stat
                label="Company boards"
                value={kpis ? kpis.catalog.boards.toLocaleString() : '—'}
              />
              <Stat
                label="Polling on"
                value={kpis ? kpis.catalog.pollEnabledBoards.toLocaleString() : '—'}
              />
              <Stat
                label="Live tech roles"
                value={kpis ? kpis.catalog.visibleJobs.toLocaleString() : '—'}
              />
              <Stat
                label="Last poll"
                value={freshness?.label ?? '—'}
                {...(freshness ? { tone: freshness.tone } : {})}
              />
            </dl>
            <div className="mt-2.5 grid gap-1.5">
              {CONFIGURATION_LINKS.map(({ label, icon: Icon, tab, ...link }) => (
                <button
                  key={label}
                  type="button"
                  className={cn(btnCls, 'justify-start')}
                  onClick={() => ('params' in link ? onOpenTab(tab, link.params) : onOpenTab(tab))}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                  <ArrowUpRight className="ms-auto h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ))}
            </div>
            {kpis ? (
              <p className="mt-2 text-[11px] text-ink3">
                {countLabel(kpis.catalog.newJobs24h, 'role')} first seen in the last 24 h.
              </p>
            ) : null}
          </SettingsCard>

          <SettingsCard
            icon={Lock}
            color="#f43f5e"
            title="Who can change this"
            description="Jobs settings, boards, and feeds are operator-only. The server refuses every one of these writes without an admin session."
          >
            <ul className="grid gap-1.5 text-[11.5px] text-ink2">
              <li className="flex items-start gap-1.5">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden="true" />
                Admins granted Site Config · manage, plus the platform owner.
              </li>
              <li className="flex items-start gap-1.5">
                <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden="true" />
                Members only ever see the result, and keep their own board preferences in Profile →
                Jobs.
              </li>
            </ul>
            <p
              className={cn(
                'mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                canManage ? 'bg-good/10 text-good' : 'bg-warn/10 text-warn',
              )}
            >
              {canManage ? (
                <Check className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Lock className="h-3 w-3" aria-hidden="true" />
              )}
              {canManage ? 'You can edit these settings' : 'You can view these settings'}
            </p>
          </SettingsCard>
        </aside>
      </div>
    </div>
  );
}
