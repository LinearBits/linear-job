import { useState } from 'react';
import {
  ArrowRightIcon,
  BookmarkCheckIcon,
  CheckIcon,
  ChromeIcon,
  ExternalLinkIcon,
  FileCheck2Icon,
  Globe2Icon,
  PanelRightOpenIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TargetIcon,
  ZapIcon,
} from 'lucide-react';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import {
  LandingFeedbackBadge,
  LandingLink,
  LandingSegmentedTabs,
  type SegmentedTabItem,
} from '@/shell/landing/LandingPrimitives';
import type { LandingNavigate } from '@/shell/landing/landingNav';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { unsupportedBrowserName } from '@jobs/shell/hub/shared/browserSupport';
import { companionConnectionIssue } from '@jobs/shell/hub/shared/companionConnectionIssue';
import { CompanionReloadHint } from '@jobs/shell/hub/shared/CompanionReloadHint';
import {
  useCompanionBrowser,
  useExtensionStoreLinks,
  type ExtensionStoreLink,
} from '@jobs/shell/hub/shared/extensionStoreLinks';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import companionPanelArt from './art/jobs-companion-panel.webp';

type PreviewTab = 'role' | 'apply' | 'track';

const PREVIEW_TABS: readonly SegmentedTabItem<PreviewTab>[] = [
  { id: 'role', label: 'Role' },
  { id: 'apply', label: 'Apply' },
  { id: 'track', label: 'Track' },
];

const EXTENSION_HIGHLIGHTS = [
  {
    id: 'capture',
    title: '26+ ATS platforms & LinkedIn',
    detail:
      'Capture roles from Greenhouse, Lever, Ashby, Workday, and LinkedIn in one click.',
    icon: BookmarkCheckIcon,
  },
  {
    id: 'credibility',
    title: 'ATS fit & posting credibility',
    detail:
      'Inspect keyword gaps, visa and workplace signals, and independent catalog corroboration before applying.',
    icon: ShieldCheckIcon,
  },
  {
    id: 'autofill',
    title: 'Explicit autofill with preview & undo',
    detail:
      'Fill forms from your applicant vault with a dry-run diff preview and 1-click undo. Never submits without you.',
    icon: FileCheck2Icon,
  },
  {
    id: 'sidepanel',
    title: 'Docked Side Panel & opt-in AI Apply',
    detail:
      'Switch résumé versions, copy apply inbox OTP codes, track follow-ups, or opt in to queued AI Apply.',
    icon: PanelRightOpenIcon,
  },
] as const;

const AUTOFILL_PREVIEW_FIELDS = [
  { label: 'Full name & email', value: 'Synced from applicant vault' },
  { label: 'Work history & education', value: '3 roles · 1 degree matched' },
  { label: 'Attached résumé', value: 'Backend-Staff-Northstar.pdf' },
] as const;

function CompanionSidePanelPreview({
  signedIn,
  onNavigate,
}: {
  readonly signedIn: boolean;
  readonly onNavigate: LandingNavigate;
}) {
  const [tab, setTab] = useState<PreviewTab>('role');
  const [saved, setSaved] = useState(false);
  const [filled, setFilled] = useState(false);

  return (
    <div className="lb-stage" data-testid="jobs-companion-preview">
      <div className="jobs-browser-chrome" aria-hidden="true">
        <span className="jobs-browser-dots">
          <span className="jobs-browser-dot" />
          <span className="jobs-browser-dot" />
          <span className="jobs-browser-dot" />
        </span>
        <span className="jobs-browser-url">boards.greenhouse.io/northstar/jobs/4812</span>
        <span className="font-mono text-xs text-foreground-lighter">Alt+Shift+K</span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-muted bg-surface-75 px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <span className="lb-tint-icon--sky grid size-6 place-items-center rounded-md border">
            <ChromeIcon className="size-3.5" aria-hidden="true" />
          </span>
          <span>Job Companion</span>
          <span className="rounded border border-border-default bg-surface-100 px-1.5 py-0.5 font-mono text-xs font-medium text-foreground-light">
            Side Panel
          </span>
        </div>
        <LandingSegmentedTabs
          ariaLabel="Job Companion tabs"
          items={PREVIEW_TABS}
          value={tab}
          onChange={setTab}
          panelId="jobs-companion-preview-panel"
        />
      </div>

      <div className="space-y-3.5 p-4 sm:p-5">
        <div id="jobs-companion-preview-panel" role="tabpanel" className="space-y-3">
          {tab === 'role' && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-foreground-light">
                    boards.greenhouse.io · Detected posting
                  </p>
                  <h3 className="mt-0.5 text-sm font-bold text-foreground">
                    Senior Backend Engineer — Northstar Cloud
                  </h3>
                </div>
                <span className="lb-tint-pill lb-tint-pill--emerald font-semibold tabular-nums">
                  <TargetIcon className="size-3" aria-hidden="true" />
                  91% ATS fit
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <span className="lb-tint-pill lb-tint-pill--emerald">
                  <ShieldCheckIcon className="size-3" aria-hidden="true" />
                  Supported by records
                </span>
                <span className="lb-tint-pill">Remote · US</span>
                <span className="lb-tint-pill">$175k–$210k</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => setSaved((curr) => !curr)}
                  className="lb-btn lb-btn--primary lb-btn--sm"
                >
                  {saved ? (
                    <>
                      <CheckIcon className="size-3.5" aria-hidden="true" />
                      Saved to pipeline
                    </>
                  ) : (
                    <>
                      <BookmarkCheckIcon className="size-3.5" aria-hidden="true" />
                      Save to pipeline
                    </>
                  )}
                </button>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => setTab('apply')}
                  className="lb-btn lb-btn--ghost lb-btn--sm"
                >
                  Inspect autofill
                </button>
              </div>

              <LandingFeedbackBadge className="w-full" tone={saved ? 'success' : 'info'}>
                {saved
                  ? 'Synced to Linear Jobs pipeline with ATS keywords and catalog check.'
                  : 'Checked against Linear Jobs catalog before saving — no duplicate entry.'}
              </LandingFeedbackBadge>
            </>
          )}

          {tab === 'apply' && (
            <>
              <div className="space-y-1.5">
                {AUTOFILL_PREVIEW_FIELDS.map((field) => (
                  <div
                    key={field.label}
                    className="flex items-center justify-between gap-2 rounded-md border border-border-muted bg-surface-75 px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-foreground">{field.label}</span>
                    <span className="truncate text-foreground-light">{field.value}</span>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => setFilled((curr) => !curr)}
                  className="lb-btn lb-btn--primary lb-btn--sm"
                >
                  {filled ? (
                    <>
                      <RotateCcwIcon className="size-3.5" aria-hidden="true" />
                      Undo autofill
                    </>
                  ) : (
                    <>
                      <ZapIcon className="size-3.5" aria-hidden="true" />
                      Smart Fill &amp; Attach
                    </>
                  )}
                </button>
                <span className="text-xs text-foreground-light">
                  Never submits without your click
                </span>
              </div>

              <LandingFeedbackBadge className="w-full" tone={filled ? 'success' : 'info'}>
                {filled
                  ? 'Filled 8 empty fields and attached tailored résumé — 1-click undo ready.'
                  : 'Dry-run preview shows every field before anything is written to the form.'}
              </LandingFeedbackBadge>
            </>
          )}

          {tab === 'track' && (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-md border border-border-muted bg-surface-75 p-3">
                  <p className="text-xs font-medium text-foreground-light">Weekly goal</p>
                  <p className="mt-1 text-base font-bold tabular-nums text-foreground">
                    4 / 5 applied
                  </p>
                  <p className="mt-0.5 text-xs text-foreground-lighter">
                    3-day streak · synced live
                  </p>
                </div>
                <div className="rounded-md border border-border-muted bg-surface-75 p-3">
                  <p className="text-xs font-medium text-foreground-light">Next follow-up</p>
                  <p className="mt-1 text-sm font-semibold text-foreground">Northstar Cloud</p>
                  <p className="mt-0.5 text-xs text-foreground-lighter">
                    Due in 3 days · +3d snooze
                  </p>
                </div>
              </div>

              <LandingFeedbackBadge className="w-full" tone="info">
                Offline edits queue safely and sync to Linear Jobs when Chrome reconnects.
              </LandingFeedbackBadge>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-muted pt-3 text-xs">
          <LandingLink
            href={JOBS_PATHS.extensionPrivacy}
            onNavigate={onNavigate}
            className="font-medium text-foreground-light hover:text-foreground"
          >
            Privacy &amp; permissions
          </LandingLink>
          <LandingLink
            href={signedIn ? APPLY_CARDS.extension.to : JOBS_PATHS.extensionSupport}
            onNavigate={onNavigate}
            className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
          >
            <span>{signedIn ? 'Manage browser pairing' : 'Extension setup & support'}</span>
            <ArrowRightIcon className="size-3.5" aria-hidden="true" />
          </LandingLink>
        </div>
      </div>
    </div>
  );
}

function storeButtonLabel(store: ExtensionStoreLink): string {
  return store.label === 'Chrome' ? 'Add to Chrome — Free' : `Get for ${store.label}`;
}

export function JobsCompanionSection({
  signedIn,
  onNavigate,
}: {
  readonly signedIn: boolean;
  readonly onNavigate: LandingNavigate;
}) {
  const storeLinks = useExtensionStoreLinks();
  const browser = useCompanionBrowser();
  const { state: bridge } = useCompanionBridge();
  const issue = companionConnectionIssue(bridge);

  const chromeStore = storeLinks.find((link) => link.label === 'Chrome');
  const primaryStore = chromeStore ?? storeLinks[0];
  const secondaryStores = storeLinks.filter((link) => link !== primaryStore);

  const connectedHere = bridge.installed && bridge.connected && !issue;
  const installedUnpaired = bridge.installed && !connectedHere;

  return (
    <section
      id="job-companion"
      className="lb-band lb-band--surface"
      aria-labelledby="jobs-companion-title"
      data-testid="jobs-companion-section"
    >
      <div className="lb-landing__container space-y-8">
        <div className="jobs-spread jobs-spread--reverse">
          <div className="space-y-4">
            <p className="lb-tint-pill lb-tint-pill--sky">
              <ChromeIcon className="size-3.5" aria-hidden="true" />
              <span>Job Companion · Chrome Extension</span>
            </p>
            <h2 id="jobs-companion-title" className="lb-sechead__title">
              Bring Linear Jobs onto every job board
            </h2>
            <p className="lb-sechead__sub">
              Save roles across 26+ ATS platforms and LinkedIn, verify posting credibility and ATS
              keyword fit, and autofill applications with explicit dry-run preview—right from your
              own Chrome Side Panel.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {connectedHere ? (
                <LandingLink
                  href={APPLY_CARDS.extension.to}
                  onNavigate={onNavigate}
                  className="lb-btn lb-btn--primary"
                >
                  <CheckIcon className="size-4" aria-hidden="true" />
                  <span>Connected in this browser</span>
                  <ArrowRightIcon className="size-4" aria-hidden="true" />
                </LandingLink>
              ) : installedUnpaired ? (
                signedIn ? (
                  <LandingLink
                    href={APPLY_CARDS.extension.to}
                    onNavigate={onNavigate}
                    className="lb-btn lb-btn--primary"
                  >
                    <SparklesIcon className="size-4" aria-hidden="true" />
                    <span>
                      {!issue
                        ? 'Connect Job Companion'
                        : issue.kind === 'pending'
                          ? issue.action
                          : 'Reconnect Job Companion'}
                    </span>
                    <ArrowRightIcon className="size-4" aria-hidden="true" />
                  </LandingLink>
                ) : (
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() =>
                      openAuthDialog({
                        tab: 'signup',
                        source: 'jobs-overview-companion',
                      })
                    }
                    className="lb-btn lb-btn--primary"
                  >
                    <SparklesIcon className="size-4" aria-hidden="true" />
                    <span>Sign in to connect extension</span>
                  </button>
                )
              ) : primaryStore ? (
                <a
                  href={primaryStore.href}
                  target="_blank"
                  rel="noreferrer"
                  className="lb-btn lb-btn--primary"
                >
                  {primaryStore.label === 'Chrome' ? (
                    <ChromeIcon className="size-4" aria-hidden="true" />
                  ) : (
                    <Globe2Icon className="size-4" aria-hidden="true" />
                  )}
                  <span>{storeButtonLabel(primaryStore)}</span>
                  <ExternalLinkIcon className="size-3.5 opacity-80" aria-hidden="true" />
                </a>
              ) : null}

              {!connectedHere &&
                !installedUnpaired &&
                secondaryStores.map((store) => (
                  <a
                    key={store.label}
                    href={store.href}
                    target="_blank"
                    rel="noreferrer"
                    className="lb-btn lb-btn--ghost"
                  >
                    <Globe2Icon className="size-4" aria-hidden="true" />
                    <span>{storeButtonLabel(store)}</span>
                    <ExternalLinkIcon className="size-3.5 opacity-75" aria-hidden="true" />
                  </a>
                ))}

              {!connectedHere && !installedUnpaired && signedIn && primaryStore ? (
                <CompanionReloadHint />
              ) : null}

              {!connectedHere && (
                <LandingLink
                  href={signedIn ? APPLY_CARDS.extension.to : JOBS_PATHS.extensionSupport}
                  onNavigate={onNavigate}
                  className={
                    !installedUnpaired && !primaryStore
                      ? 'lb-btn lb-btn--primary'
                      : 'lb-btn lb-btn--ghost'
                  }
                >
                  <span>{signedIn ? 'Pair & setup' : 'How pairing works'}</span>
                  <ArrowRightIcon className="size-3.5" aria-hidden="true" />
                </LandingLink>
              )}
            </div>

            <p className="text-xs leading-relaxed text-foreground-lighter">
              {browser !== 'supported' ? (
                <>
                  Job Companion runs in desktop Chrome and Edge (not{' '}
                  {unsupportedBrowserName(browser)}).{' '}
                </>
              ) : (
                <>Works in desktop Chrome and Edge · 1-click account pairing · Revoke anytime. </>
              )}
              <LandingLink
                href={JOBS_PATHS.extensionPrivacy}
                onNavigate={onNavigate}
                className="font-medium text-foreground-light underline decoration-border-strong underline-offset-2 hover:text-foreground"
              >
                Read privacy &amp; permissions
              </LandingLink>
              .
            </p>
          </div>

          <figure className="jobs-plate m-0">
            <div className="jobs-plate__media">
              <img
                src={companionPanelArt}
                alt="Job Companion Chrome Side Panel docked beside an employer application form, streaming dry-run autofill previews with an ATS credibility shield and one-click undo medallion"
                width={1440}
                height={810}
                loading="lazy"
                decoding="async"
                className="jobs-plate__img"
              />
            </div>
            <figcaption className="jobs-plate__bar">
              <span className="text-xs font-semibold text-foreground">
                26+ ATS · Dry-run autofill preview · 1-click undo
              </span>
              <span className="lb-tint-pill lb-tint-pill--sky">Runs in your Chrome</span>
            </figcaption>
          </figure>
        </div>

        <div className="jobs-companion-showcase">
          <ul className="grid gap-3 sm:grid-cols-2">
            {EXTENSION_HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.id} className="lb-card flex items-start gap-2.5 p-4">
                  <span className="lb-tint-icon--sky grid size-8 shrink-0 place-items-center rounded-lg border">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-foreground">{item.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-foreground-light">
                      {item.detail}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>

          <CompanionSidePanelPreview signedIn={signedIn} onNavigate={onNavigate} />
        </div>
      </div>
    </section>
  );
}
