import { lazy, Suspense, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { SettingsLayout, type SettingsNavigationGroup } from '@jobs/shell/settings/SettingsLayout';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '@jobs/shell/settings/settingsPaths';
import { useScrollToHashCard } from '../ApplyCard';
import type { AIApplyOverview } from './aiApplyApi';
import { RejectionPatternsCard } from './RejectionPatternsCard';
import { SettingsSection } from './AIApplySettingsUI';
import { IdentityCard } from './AIApplyIdentityCard';
import { AccountsCard } from './AIApplyAccountsCard';

export { IdentityCard, AccountsCard };

const AIApplyProvidersCard = lazy(() =>
  import('./AIApplyProvidersCard').then((module) => ({ default: module.AIApplyProvidersCard })),
);

/**
 * AI Apply › Setup: one settings column on narrow screens, two columns of
 * sections from 1280px — how AI Apply runs (automation, the extension, who it
 * applies as, site accounts) beside what it uses and avoids (AI connections,
 * match preferences, skip rules, board reliability). The page passes the
 * sections that need its live state; the rest load here.
 */
export function AIApplySetupPanel({
  overview,
  onReload,
  automation,
  extension,
  preferences,
  reliability,
}: {
  overview: AIApplyOverview;
  onReload: () => void;
  automation?: ReactNode;
  extension?: ReactNode;
  preferences?: ReactNode;
  /** Board reliability, read from its own endpoint. */
  reliability?: ReactNode;
}) {
  useScrollToHashCard();
  const groups: readonly SettingsNavigationGroup[] = [
    {
      title: 'Automation',
      sections: [
        ...(automation ? [['automation', 'Automation', 'pause enable mode'] as const] : []),
        ...(extension
          ? [[APPLY_CARDS.extension.id, 'Job Companion', 'browser extension pairing'] as const]
          : []),
        ['apply-identity', 'Applies as', 'identity email username password'],
        ['site-accounts', 'Site accounts', 'credentials login'],
      ],
    },
    {
      title: 'Matching',
      sections: [
        ['ai-connections', 'AI connections', 'keys models'],
        ...(preferences
          ? [
              [
                APPLY_CARDS.preferences.id,
                'Match preferences',
                'roles locations daily cap',
              ] as const,
            ]
          : []),
        ['skip-rules', 'Skip rules', 'declines muted blocked jobs'],
      ],
    },
  ];

  return (
    <SettingsLayout groups={groups} wide>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-edge bg-panel2/50 px-3 py-1.5 text-[length:var(--fs-xs)]">
        <span className="text-ink2">Synced with Jobs Settings.</span>
        <Link
          to={jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.aiApply)}
          className="font-medium text-[var(--jh-ink)] underline"
        >
          Open in Jobs Settings
        </Link>
      </div>
      <div className="grid w-full min-w-0 items-start gap-6 pb-6 @min-[80rem]/settings:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          {automation}
          {extension}
          <IdentityCard overview={overview} onChanged={onReload} />
          <AccountsCard
            accounts={overview.accounts}
            hasSharedPassword={Boolean(
              overview.identity.hasCustomPassword && !overview.identity.sharedPasswordWeak,
            )}
            secretsReady={overview.identity.secretsReady}
            onChanged={onReload}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <div
            id="ai-connections"
            tabIndex={-1}
            className="min-w-0 scroll-mt-24 @4xl/settings:scroll-mt-3"
          >
            <Suspense
              fallback={
                <p role="status" className="px-0.5 text-[length:var(--fs-xs)] text-ink3">
                  Loading AI connections…
                </p>
              }
            >
              <AIApplyProvidersCard aiAvailable={overview.aiAvailable} />
            </Suspense>
          </div>
          {preferences}
          <SettingsSection
            id="skip-rules"
            title="Skip rules"
            help="Review recurring reasons for declining a role. Add or remove patterns as your preferences change."
          >
            <RejectionPatternsCard />
          </SettingsSection>
          {reliability}
        </div>
      </div>
    </SettingsLayout>
  );
}
