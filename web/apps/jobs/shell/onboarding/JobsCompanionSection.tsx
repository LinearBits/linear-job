import { useState } from 'react';
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  FlameIcon,
  GlobeIcon,
  PuzzleIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from 'lucide-react';
import { navigateToAppUrl } from '@/lib/navigation/appRoute';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import {
  LandingFeedbackBadge,
  LandingLink,
  LandingSectionHeader,
} from '@/shell/landing/LandingPrimitives';
import type { LandingNavigate } from '@/shell/landing/landingNav';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { unsupportedBrowserName } from '@jobs/shell/hub/shared/browserSupport';
import { companionConnectionIssue } from '@jobs/shell/hub/shared/companionConnectionIssue';
import { CompanionReloadHint } from '@jobs/shell/hub/shared/CompanionReloadHint';
import {
  DEFAULT_CHROME_EXTENSION_STORE_URL,
  trustedStoreHref,
  useCompanionBrowser,
  useExtensionStoreLinks,
} from '@jobs/shell/hub/shared/extensionStoreLinks';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';

const COMPANION_POINTS = [
  {
    title: 'Capture from 26+ job boards & LinkedIn',
    detail: 'Detects duplicates against your pipeline before you save.',
  },
  {
    title: 'Explicit autofill with dry-run & undo',
    detail: 'Fills fields from your vault only when you click; never auto-submits.',
  },
  {
    title: 'OTP reads & optional AI Apply queue',
    detail: 'Syncs weekly goals, follow-ups, and approved screening answers.',
  },
] as const;

type PreviewTab = 'role' | 'apply' | 'track';

const PREVIEW_TABS: ReadonlyArray<{ id: PreviewTab; label: string }> = [
  { id: 'role', label: 'Role' },
  { id: 'apply', label: 'Apply' },
  { id: 'track', label: 'Track' },
];

function CompanionSidePanelPreview({
  signedIn,
  onNavigate,
}: {
  readonly signedIn: boolean;
  readonly onNavigate: LandingNavigate;
}) {
  const [tab, setTab] = useState<PreviewTab>('role');
  const [savedRole, setSavedRole] = useState(false);
  const [autofilled, setAutofilled] = useState(false);
  const [snoozed, setSnoozed] = useState(false);

  return (
    <div
      className="jobs-workbench"
      data-testid="jobs-companion-preview"
      aria-label="Interactive Job Companion side panel preview"
    >
      <div className="jobs-workbench__head">
        <div role="tablist" aria-label="Companion side panel tabs" className="jobs-workbench__tabs">
          {PREVIEW_TABS.map((item) => {
            const active = item.id === tab;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                tabIndex={0}
                aria-selected={active}
                aria-controls="jobs-companion-panel-body"
                onClick={() => setTab(item.id)}
                className="jobs-workbench__tab"
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <span className="jobs-workbench__tag">boards.greenhouse.io · Alt+Shift+K</span>
      </div>

      <div
        id="jobs-companion-panel-body"
        role="tabpanel"
        className="jobs-workbench__body space-y-3.5"
      >
        {tab === 'role' ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-foreground">
                  Senior Backend Engineer — Northstar Cloud
                </h3>
                <p className="text-xs text-foreground-light">
                  Greenhouse · Remote US · $175k–$210k · H-1B supported
                </p>
              </div>
              <span className="lb-tint-pill lb-tint-pill--emerald font-semibold tabular-nums">
                91% fit
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                tabIndex={0}
                type="button"
                onClick={() => setSavedRole(true)}
                className="lb-btn lb-btn--primary lb-btn--sm max-sm:min-h-11"
              >
                <CheckCircle2Icon className="size-3.5" aria-hidden="true" />
                {savedRole ? 'Saved to Linear Jobs' : 'Save to pipeline'}
              </button>
              <button
                tabIndex={0}
                type="button"
                onClick={() => setTab('apply')}
                className="lb-btn lb-btn--ghost lb-btn--sm max-sm:min-h-11"
              >
                Inspect autofill
              </button>
            </div>

            <LandingFeedbackBadge tone={savedRole ? 'success' : 'info'}>
              {savedRole
                ? 'Synced to Linear Jobs pipeline and attached Backend-Staff-Northstar.pdf.'
                : 'Checked against Linear Jobs catalog before saving — no duplicate entry.'}
            </LandingFeedbackBadge>
          </>
        ) : tab === 'apply' ? (
          <>
            <div className="jobs-check-list">
              <div className="jobs-check-row">
                <span className="font-medium text-foreground">Contact & vault links</span>
                <span className="text-foreground-light">Matched · dry-run ready</span>
              </div>
              <div className="jobs-check-row">
                <span className="font-medium text-foreground">Work history & education</span>
                <span className="text-foreground-light">6 fields previewed</span>
              </div>
              <div className="jobs-check-row">
                <span className="font-medium text-foreground">Attached résumé</span>
                <span className="lb-tint-pill lb-tint-pill--emerald">Northstar.pdf</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                tabIndex={0}
                type="button"
                onClick={() => setAutofilled(true)}
                className="lb-btn lb-btn--primary lb-btn--sm max-sm:min-h-11"
              >
                <SparklesIcon className="size-3.5" aria-hidden="true" />
                {autofilled ? 'Filled 8 fields' : 'Smart Fill & Attach'}
              </button>
              {autofilled ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => setAutofilled(false)}
                  className="lb-btn lb-btn--ghost lb-btn--sm max-sm:min-h-11"
                >
                  Undo autofill
                </button>
              ) : null}
            </div>

            <LandingFeedbackBadge tone={autofilled ? 'success' : 'info'}>
              {autofilled
                ? 'Filled 8 empty fields without overwriting edits; form waits for your Submit click.'
                : 'Dry-run preview highlights fields on the page before filling.'}
            </LandingFeedbackBadge>
          </>
        ) : (
          <>
            <div className="jobs-check-list">
              <div className="jobs-check-row">
                <div>
                  <p className="font-semibold text-foreground">Weekly goal</p>
                  <p className="text-foreground-light">3-day streak · synced live</p>
                </div>
                <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-accent">
                  <FlameIcon className="size-3.5" aria-hidden="true" />4 / 5 applied
                </span>
              </div>
              <div className="jobs-check-row">
                <div>
                  <p className="font-semibold text-foreground">Next follow-up: Northstar Cloud</p>
                  <p className="text-foreground-light">
                    {snoozed ? 'Snoozed +3 days in Pipeline' : 'Due in 3 days · draft ready'}
                  </p>
                </div>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => setSnoozed((prev) => !prev)}
                  className="jobs-chip-btn is-active"
                >
                  {snoozed ? 'Undo' : '+3d snooze'}
                </button>
              </div>
            </div>

            <LandingFeedbackBadge tone={snoozed ? 'success' : 'info'}>
              {snoozed
                ? 'Follow-up rescheduled for Thursday across web and side panel.'
                : 'Your Chrome panel shares one pipeline and activity log with Linear Jobs.'}
            </LandingFeedbackBadge>
          </>
        )}

        <div className="jobs-workbench__footer">
          <LandingLink
            href={JOBS_PATHS.extensionPrivacy}
            onNavigate={onNavigate}
            className="inline-flex min-h-9 items-center text-xs font-medium text-foreground-light hover:text-foreground"
          >
            Privacy &amp; permissions
          </LandingLink>
          <LandingLink
            href={signedIn ? APPLY_CARDS.extension.to : JOBS_PATHS.extensionSupport}
            onNavigate={onNavigate}
            className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-accent hover:underline"
          >
            {signedIn ? 'Manage browser connections' : 'Extension setup & support'}
            <ArrowRightIcon className="size-3.5" aria-hidden="true" />
          </LandingLink>
        </div>
      </div>
    </div>
  );
}

export function JobsCompanionSection({
  signedIn,
  onNavigate,
}: {
  readonly signedIn: boolean;
  readonly onNavigate: LandingNavigate;
}) {
  const companion = useCompanionBridge();
  const browser = useCompanionBrowser();
  const storeLinks = useExtensionStoreLinks();
  const issue = companionConnectionIssue(companion.state);
  const chromeStoreHref =
    storeLinks.find((link) => link.label === 'Chrome')?.href ??
    trustedStoreHref('chrome', DEFAULT_CHROME_EXTENSION_STORE_URL);
  const primaryStore = storeLinks[0];
  const installHref = primaryStore?.href ?? chromeStoreHref;
  const installLabel =
    !primaryStore || primaryStore.label === 'Chrome'
      ? 'Add to Chrome'
      : `Add to ${primaryStore.label}`;
  const isInstalled = companion.state.installed;
  const isConnected = isInstalled && companion.state.connected && !issue;

  return (
    <section
      id="job-companion"
      className="jobs-band"
      aria-labelledby="jobs-companion-title"
      data-testid="jobs-companion-section"
    >
      <div className="lb-landing__container jobs-companion-split">
        <div>
          <LandingSectionHeader
            eyebrow={
              <span className="inline-flex items-center gap-1.5">
                <PuzzleIcon className="size-3.5" aria-hidden="true" />
                Browser extension · Desktop Chromium &amp; Edge
              </span>
            }
            titleId="jobs-companion-title"
            title="Bring Linear Jobs onto every job board"
            subtitle="Save roles in one click, preview autofill from your vault before anything fills, and run queued AI Apply submissions inside a dedicated browser tab."
          />

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            {isConnected ? (
              <LandingLink
                href={APPLY_CARDS.extension.to}
                onNavigate={onNavigate}
                className="lb-btn lb-btn--primary max-sm:w-full max-sm:justify-center"
              >
                <CheckCircle2Icon className="size-4" aria-hidden="true" />
                <span>Connected in this browser</span>
                <ArrowRightIcon className="size-4" aria-hidden="true" />
              </LandingLink>
            ) : isInstalled ? (
              <LandingLink
                href={APPLY_CARDS.extension.to}
                onNavigate={onNavigate}
                className="lb-btn lb-btn--primary max-sm:w-full max-sm:justify-center"
              >
                <ShieldCheckIcon className="size-4" aria-hidden="true" />
                <span>
                  {issue?.kind === 'other-account' ? 'Switch account' : 'Connect Job Companion'}
                </span>
                <ArrowRightIcon className="size-4" aria-hidden="true" />
              </LandingLink>
            ) : browser !== 'supported' ? (
              <LandingLink
                href={JOBS_PATHS.extensionSupport}
                onNavigate={onNavigate}
                className="lb-btn lb-btn--ghost max-sm:w-full max-sm:justify-center"
              >
                <GlobeIcon className="size-4" aria-hidden="true" />
                <span>
                  Desktop Chrome &amp; Edge ({unsupportedBrowserName(browser)} unsupported)
                </span>
              </LandingLink>
            ) : installHref ? (
              <a
                href={installHref}
                target="_blank"
                rel="noopener noreferrer"
                className="lb-btn lb-btn--primary max-sm:w-full max-sm:justify-center"
              >
                <PuzzleIcon className="size-4" aria-hidden="true" />
                <span>{installLabel} — free</span>
                <ExternalLinkIcon className="size-3.5 opacity-80" aria-hidden="true" />
              </a>
            ) : null}

            {!isConnected && !signedIn ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => openAuthDialog({ tab: 'signup', source: 'jobs-overview-companion' })}
                className="lb-btn lb-btn--ghost max-sm:w-full max-sm:justify-center"
              >
                Sign in to pair
              </button>
            ) : null}
          </div>

          {issue ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-border-default bg-surface-75 px-3 py-2 text-xs text-foreground">
              <ShieldAlertIcon className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
              <span className="flex-1">{issue.title}</span>
              <button
                tabIndex={0}
                type="button"
                onClick={() => navigateToAppUrl(APPLY_CARDS.extension.to)}
                className="font-semibold text-accent hover:underline"
              >
                {issue.action}
              </button>
            </div>
          ) : !isInstalled && browser === 'supported' ? (
            <div className="mt-3">
              <CompanionReloadHint className="inline-flex min-h-9 items-center text-xs font-medium text-foreground-light underline decoration-border-strong underline-offset-4 hover:text-foreground" />
            </div>
          ) : null}

          <ul className="jobs-companion-points">
            {COMPANION_POINTS.map((point) => (
              <li key={point.title}>
                <CheckCircle2Icon
                  className="mt-0.5 size-4 shrink-0 text-accent"
                  aria-hidden="true"
                />
                <span>
                  <strong className="font-semibold text-foreground">{point.title}</strong> —{' '}
                  {point.detail}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <CompanionSidePanelPreview signedIn={signedIn} onNavigate={onNavigate} />
      </div>
    </section>
  );
}
