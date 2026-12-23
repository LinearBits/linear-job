import type { CSSProperties, ReactNode } from 'react';
import {
  ArrowUpRightIcon,
  BrainCircuitIcon,
  CheckIcon,
  ChromeIcon,
  CloudIcon,
  Code2Icon,
  CompassIcon,
  DatabaseIcon,
  FlaskConicalIcon,
  GlobeIcon,
  LayoutTemplateIcon,
  LayersIcon,
  Loader2Icon,
  LockIcon,
  NetworkIcon,
  PlugIcon,
  RotateCcwIcon,
  SaveIcon,
  ServerIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  UsersIcon,
  WrenchIcon,
  type LucideIcon,
} from 'lucide-react';
import type { SiteConfig } from '@linearbits/shared/api/usersApi';
import { cn } from '@linearbits/shared/ui/cn';
import { btnCls, primaryBtnCls, UnsavedPill } from './host';
import {
  EXTENSION_MARKETPLACE_HOSTS,
  EXTENSION_STORE_KEYS,
  trustedStoreHref,
  type ExtensionStoreKey,
} from '@/lib/integrations/extensionStores';
import { normalizeJobsSiteConfig } from '@/lib/siteConfig';
import { countLabel } from '@/lib/utils/plural';
import type { JobsTab } from './jobsHealth';
import type { RoleCategory } from './jobsVocabulary';
import type { JobsHealth } from './useJobsHealth';

const URL_MAX = 300;
const CONFIGURATION_LINKS = [
  { label: 'Manage extension connections', icon: PlugIcon, tab: 'extension' },
  { label: 'AI providers and apply pacing', icon: BrainCircuitIcon, tab: 'ai' },
] as const;

export type SettingsForm = {
  featuredRoles: string[];
  stores: Record<ExtensionStoreKey, string>;
};

export const ROLE_ICONS: Readonly<Record<RoleCategory, { icon: LucideIcon; color: string }>> = {
  software: { icon: Code2Icon, color: '#0ea5e9' },
  frontend: { icon: LayoutTemplateIcon, color: '#d946ef' },
  backend: { icon: ServerIcon, color: '#6366f1' },
  fullstack: { icon: LayersIcon, color: '#8b5cf6' },
  mobile: { icon: SmartphoneIcon, color: '#f43f5e' },
  data: { icon: DatabaseIcon, color: '#06b6d4' },
  ai: { icon: BrainCircuitIcon, color: '#a855f7' },
  devops: { icon: CloudIcon, color: '#3b82f6' },
  security: { icon: ShieldCheckIcon, color: '#10b981' },
  qa: { icon: FlaskConicalIcon, color: '#f59e0b' },
  it_ops: { icon: WrenchIcon, color: '#f97316' },
  architect: { icon: NetworkIcon, color: '#14b8a6' },
  leadership: { icon: UsersIcon, color: '#e11d48' },
};

export const STORE_ICONS: Readonly<Record<ExtensionStoreKey, LucideIcon>> = {
  chrome: ChromeIcon,
  edge: GlobeIcon,
  firefox: GlobeIcon,
  safari: CompassIcon,
};

export function hydrateSettingsForm(config: SiteConfig | null): SettingsForm {
  const jobs = normalizeJobsSiteConfig(config?.jobs);
  const stored: Partial<Record<string, unknown>> = config?.jobs?.extensionStores ?? {};
  const stores = {} as Record<ExtensionStoreKey, string>;
  for (const store of EXTENSION_STORE_KEYS) {
    const value = stored[store];
    stores[store] = typeof value === 'string' ? value.trim() : '';
  }
  return {
    featuredRoles: jobs.featuredRoles,
    stores,
  };
}

export function sameSettingsForm(a: SettingsForm, b: SettingsForm): boolean {
  return (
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
export function SettingsCard({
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

export function JobsSettingsSidebar({
  health,
  canManage,
  readOnly,
  dirty,
  invalid,
  saving,
  canSave,
  savedAt,
  onSave,
  onDiscard,
  onOpenTab,
}: {
  health: JobsHealth;
  canManage: boolean;
  readOnly: boolean;
  dirty: boolean;
  invalid: boolean;
  saving: boolean;
  canSave: boolean;
  savedAt: Date | null;
  onSave: () => void;
  onDiscard: () => void;
  onOpenTab: (tab: JobsTab, params?: Record<string, string>) => void;
}) {
  const kpis = health.kpis;
  return (
    <aside className="grid content-start gap-3 xl:sticky xl:top-3 xl:self-start">
      <SettingsCard
        icon={SaveIcon}
        color="#60a5fa"
        title="Save changes"
        description="Saved to the site configuration with a version check, so two operators never overwrite each other."
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            tabIndex={!canSave ? -1 : 0}
            type="button"
            className={primaryBtnCls}
            disabled={!canSave}
            onClick={onSave}
          >
            {saving ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <SaveIcon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Save settings
          </button>
          <button
            tabIndex={!dirty || saving ? -1 : 0}
            type="button"
            className={btnCls}
            disabled={!dirty || saving}
            onClick={onDiscard}
          >
            <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden="true" />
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
        icon={WrenchIcon}
        color="#f59e0b"
        title="Module configuration"
        description="Manage Job Companion connections, AI providers, and AI Apply."
      >
        <dl className="grid grid-cols-2 gap-2">
          <Stat
            label="Tracked applications"
            value={kpis ? kpis.candidates.applications.toLocaleString() : '—'}
          />
          <Stat label="Résumés" value={kpis ? kpis.candidates.resumes.toLocaleString() : '—'} />
          <Stat
            label="Extension keys"
            value={kpis ? kpis.candidates.activeExtensionTokens.toLocaleString() : '—'}
          />
          <Stat
            label="Employer postings"
            value={kpis ? kpis.employers.publishedPostings.toLocaleString() : '—'}
          />
        </dl>
        <div className="mt-2.5 grid gap-1.5">
          {CONFIGURATION_LINKS.map(({ label, icon: Icon, tab }) => (
            <button
              tabIndex={0}
              key={label}
              type="button"
              className={cn(btnCls, 'justify-start')}
              onClick={() => onOpenTab(tab)}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
              <ArrowUpRightIcon className="ms-auto h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ))}
        </div>
        {kpis ? (
          <p className="mt-2 text-[11px] text-ink3">
            {countLabel(kpis.candidates.applications7d, 'application')} tracked in the last 7 d.
          </p>
        ) : null}
      </SettingsCard>

      <SettingsCard
        icon={LockIcon}
        color="#f43f5e"
        title="Who can change this"
        description="Jobs settings, boards, and feeds are operator-only. The server refuses every one of these writes without an admin session."
      >
        <ul className="grid gap-1.5 text-[11.5px] text-ink2">
          <li className="flex items-start gap-1.5">
            <ShieldCheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden="true" />
            Admins granted Site Config · manage, plus the platform owner.
          </li>
          <li className="flex items-start gap-1.5">
            <UsersIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden="true" />
            Members only ever see the result.
          </li>
        </ul>
        <p
          className={cn(
            'mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold',
            canManage ? 'bg-good/10 text-good' : 'bg-warn/10 text-warn',
          )}
        >
          {canManage ? (
            <CheckIcon className="h-3 w-3" aria-hidden="true" />
          ) : (
            <LockIcon className="h-3 w-3" aria-hidden="true" />
          )}
          {canManage ? 'You can edit these settings' : 'You can view these settings'}
        </p>
      </SettingsCard>
    </aside>
  );
}
