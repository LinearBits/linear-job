import { Link, useParams } from 'react-router-dom';
import { ChevronRightIcon, SlidersHorizontalIcon } from 'lucide-react';
import { chromeText, cn, EmptyState, focusRing } from '@linearbits/sdk/ui';
import type { ConfigurationFeature, ConfigurationLink } from '../featureConfiguration';
import { JobsSettingsPageShell, SettingsPanel } from '../SettingsPrimitives';
import { useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';

const FEATURES_ROOT = jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.features);

function LinkRows({ links }: { readonly links: readonly ConfigurationLink[] }) {
  return (
    <ul className="m-0 list-none divide-y divide-edge p-0">
      {links.map((link) => (
        <li key={link.href}>
          <Link
            to={link.href}
            className={cn(
              focusRing,
              'group flex min-h-12 items-center justify-between gap-4 px-4 py-2.5 transition-colors hover:bg-[var(--jh-soft)]',
            )}
          >
            <span className="min-w-0">
              <span className={cn(chromeText.sm, 'block font-medium text-ink')}>{link.title}</span>
              {link.description ? (
                <span className={cn(chromeText.xs, 'mt-0.5 block text-ink3')}>
                  {link.description}
                </span>
              ) : null}
            </span>
            <ChevronRightIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-ink3 transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function FeatureList({ features }: { readonly features: readonly ConfigurationFeature[] }) {
  const groups = new Map<string, ConfigurationFeature[]>();
  for (const feature of features) {
    const list = groups.get(feature.category) ?? [];
    list.push(feature);
    groups.set(feature.category, list);
  }
  return (
    <div className="flex flex-col gap-4">
      {[...groups].map(([category, list]) => (
        <SettingsPanel key={category} title={category} count={list.length}>
          <LinkRows
            links={list.map((feature) => ({
              href: feature.href,
              title: feature.title,
              description: `${feature.settings.length} ${feature.settings.length === 1 ? 'setting' : 'settings'} · ${feature.records.length} ${feature.records.length === 1 ? 'workspace or record' : 'workspaces & records'}`,
            }))}
          />
        </SettingsPanel>
      ))}
    </div>
  );
}

/**
 * `/jobs/settings/features` & `/jobs/settings/features/:featureId`:
 * Jobs equivalent of ERP's `AppConfigurationPage` — browse every Jobs feature's
 * settings and setup records from one structured directory.
 */
export function FeatureConfigurationPage() {
  const { featureId } = useParams<{ featureId: string }>();
  const { configuration } = useJobsSettingsEnvironment();
  const { features } = configuration;
  const feature = features.find((item) => item.id === featureId);

  return (
    <JobsSettingsPageShell
      icon={feature?.icon ?? SlidersHorizontalIcon}
      title={feature ? `${feature.title} configuration` : 'Feature configuration'}
      description={
        featureId
          ? 'Settings and setup records connected to this Jobs workspace.'
          : 'Find settings and setup records grouped by the Jobs workspaces enabled on your account.'
      }
      actions={
        featureId ? (
          <Link to={FEATURES_ROOT} className="jobs-btn-soft">
            All features
          </Link>
        ) : undefined
      }
    >
      {feature ? (
        <div className="flex flex-col gap-4">
          {feature.settings.length > 0 ? (
            <SettingsPanel title="Settings" count={feature.settings.length}>
              <LinkRows links={feature.settings} />
            </SettingsPanel>
          ) : null}
          {feature.records.length > 0 ? (
            <SettingsPanel title="Workspaces & setup records" count={feature.records.length}>
              <LinkRows links={feature.records} />
            </SettingsPanel>
          ) : null}
        </div>
      ) : featureId || features.length === 0 ? (
        <EmptyState
          icon={<SlidersHorizontalIcon />}
          title={
            featureId
              ? 'Feature configuration is unavailable'
              : 'No feature configuration available'
          }
          hint="Configuration depends on which Jobs features are enabled for this deployment."
        />
      ) : (
        <FeatureList features={features} />
      )}
    </JobsSettingsPageShell>
  );
}
