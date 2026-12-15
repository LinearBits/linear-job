import {
  ArrowRight,
  CircleHelp,
  ExternalLink,
  Mail,
  Puzzle,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { usePrimaryExtensionStoreHref } from '@jobs/shell/hub/shared/extensionStoreLinks';
import { APPLY_CARDS, jobsHref, JOBS_PATHS } from '@jobs/jobsPaths';
import {
  extensionButtonClass,
  ExtensionIcon,
  ExtensionPublicPage,
  ExtensionSection,
  extensionTextLinkClass,
} from './ExtensionPublicPage';

/** Pre-fill the browser diagnostics the app can already read so users don't hand-type them. */
function diagnosticsSupportMailto(): string {
  const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const body = [
    'What did you expect to happen?',
    '',
    '',
    '--- Diagnostics (auto-filled, safe to send) ---',
    `Browser: ${userAgent}`,
    'Extension version: (open the extension to copy this)',
    'Do not include your connection key.',
  ].join('\n');
  return `mailto:support@linearbits.com?subject=${encodeURIComponent(
    'Linear Job Companion support',
  )}&body=${encodeURIComponent(body)}`;
}

const GUIDES = [
  {
    id: 'connect',
    icon: Puzzle,
    title: 'Connect or reconnect',
    body: 'Install Linear Job Companion from the Chrome Web Store, open Jobs → AI Apply → Setup, and click Connect this Chrome to pair in one click (or create a connection key and paste it into the extension settings). Revoke old browsers from the same screen.',
  },
  {
    id: 'queued-updates',
    icon: WifiOff,
    title: 'Recover queued updates',
    body: 'Keep the extension installed and reconnect to the internet. Queued saves and application updates retry automatically; Refresh status confirms the result.',
  },
  {
    id: 'site-access',
    icon: ShieldCheck,
    title: 'Manage site access',
    body: 'Submit detection, in-page companion controls, and feed duplicate badges are limited to supported job boards plus any additional job site or embedded application origin you explicitly grant. Change or remove that access whenever you want.',
  },
  {
    id: 'smart-capture',
    icon: Sparkles,
    title: 'Review smart capture',
    body: 'Pay, deadline, workplace, seniority, and skill signals come from the job page alongside keyword gap scores, autofill previews you check before anything is filled, and tailored answers. Check capture completeness and source details, then correct key fields before saving when a posting is ambiguous.',
  },
];

export function BrowserExtensionSupportPage() {
  const storeHref = usePrimaryExtensionStoreHref();
  return (
    <ExtensionPublicPage
      titleId="browser-extension-support-title"
      icon={<CircleHelp className="h-5 w-5" aria-hidden />}
      title="Browser extension support"
      detail="Connection, sync, permission, and account help for the browser extension."
    >
      <div className="grid gap-4 md:grid-cols-2">
        {GUIDES.map(({ id, icon: Icon, title, body }) => (
          <ExtensionSection key={id} id={id} icon={<Icon className="h-4 w-4" />} title={title}>
            <p>{body}</p>
          </ExtensionSection>
        ))}
      </div>

      <section
        aria-labelledby="extension-support-contact"
        className="flex flex-col gap-4 rounded-xl border border-accent/25 bg-accent/5 p-4 sm:flex-row sm:items-center sm:p-5"
      >
        <ExtensionIcon>
          <Mail className="h-5 w-5" />
        </ExtensionIcon>
        <div className="min-w-0 flex-1">
          <h2 id="extension-support-contact" className="text-base font-semibold text-ink">
            Still need help?
          </h2>
          <p className="mt-1 max-w-[70ch] text-[length:var(--fs-sm)] leading-6 text-ink2">
            Email{' '}
            <a className={extensionTextLinkClass} href="mailto:support@linearbits.com">
              support@linearbits.com
            </a>{' '}
            — or use the button to open a message with your browser details already filled in, then
            add what you expected to happen. Never include your connection key.
          </p>
        </div>
        <a href={diagnosticsSupportMailto()} className={`${extensionButtonClass} shrink-0`}>
          <Mail className="h-4 w-4" aria-hidden />
          Compose a support email with diagnostics
        </a>
      </section>

      <nav
        aria-label="Extension help links"
        className="flex flex-wrap items-center gap-2 border-t border-edge pt-4"
      >
        {storeHref && (
          <a href={storeHref} target="_blank" rel="noreferrer" className={extensionButtonClass}>
            Install from Chrome Web Store
            <ExternalLink className="h-3.5 w-3.5 opacity-80" aria-hidden />
          </a>
        )}
        <LearnLink href={jobsHref(APPLY_CARDS.extension.to)} className={extensionButtonClass}>
          Manage browser connections
          <ArrowRight className="h-3.5 w-3.5 opacity-80" aria-hidden />
        </LearnLink>
        <LearnLink href={jobsHref(JOBS_PATHS.extensionPrivacy)} className={extensionButtonClass}>
          <ShieldCheck className="h-3.5 w-3.5 opacity-80" aria-hidden />
          Privacy &amp; permissions
        </LearnLink>
      </nav>
    </ExtensionPublicPage>
  );
}
