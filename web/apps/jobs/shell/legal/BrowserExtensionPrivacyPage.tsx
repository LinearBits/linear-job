import type { ReactNode } from 'react';
import {
  Database,
  ExternalLink,
  HardDrive,
  KeyRound,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Workflow,
} from 'lucide-react';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { usePrimaryExtensionStoreHref } from '@jobs/shell/hub/shared/extensionStoreLinks';
import { APPLY_CARDS, jobsHref } from '@jobs/jobsPaths';
import {
  extensionButtonClass,
  ExtensionPublicPage,
  ExtensionSection,
  extensionTextLinkClass,
} from './ExtensionPublicPage';

const DATA_EXPORT_MAILTO =
  'mailto:support@linearbits.com?subject=Extension%20data%20export%20request';
const REVOKE_ALL_MAILTO =
  'mailto:support@linearbits.com?subject=Revoke%20all%20browser%20connections';

const SECTIONS: ReadonlyArray<{ id: string; icon: ReactNode; title: string; body: string }> = [
  {
    id: 'data',
    icon: <Database className="h-4 w-4" />,
    title: 'Data the extension handles',
    body: 'Job details visible on the page (on a LinkedIn hiring post, also the post author’s name, headline, and profile link), locally inferred job signals such as workplace type, pay, deadline, seniority, skills, visa and on-site policy, and posting age, application status, a revocable connection token, queued updates, and applicant-vault fields requested when you choose Autofill.',
  },
  {
    id: 'use',
    icon: <Workflow className="h-4 w-4" />,
    title: 'How the data is used',
    body: 'Before you save, the job’s link, title, company, and location are checked against the LinearBits Jobs catalog so the popup can say whether the posting is already listed; that lookup is not stored. Job and application details sync only to your account for pipeline tracking, ATS keyword gap scoring, tailored cover letters, screening-answer suggestions, and interview prep links. Vault data fills matching fields after your explicit action (with optional dry-run preview and 1-click undo). Submit detection correlates a likely application form with a confirmation page; it never submits a form.',
  },
  {
    id: 'refresh',
    icon: <Workflow className="h-4 w-4" />,
    title: 'Optional job detail refresh',
    body: 'Update job details preserves your application stage, notes, and résumé. Automatic refresh is off by default and resets on reconnection; if enabled, it refreshes tracked jobs while Companion inspects supported Greenhouse, Lever, Ashby, or SmartRecruiters pages. It does not create jobs from browsing or collect form answers or general browsing history. Up to five recent detail observations, with source and time, stay private with your application. Browser captures are not published to the shared catalog; approved employer sources may be independently refreshed for existing catalog matches. Turn automatic refresh off in Settings.',
  },
  {
    id: 'storage',
    icon: <HardDrive className="h-4 w-4" />,
    title: 'Storage and sharing',
    body: 'Until you disconnect, the connection token and a profile summary (name, headline, skills, résumé list, pipeline counts, and the connection’s permissions) stay in extension-local storage. Your saved screening answers are kept only in the browser’s session storage until the browser closes, are never written to disk, and are cleared when you disconnect. Cached status, up to five recent sanitized job summaries, notes, reminders, offline updates, quick-copy snippets you type, and a dated log of roles you saved or applied to (for the weekly goal, exportable as CSV) stay in extension-local storage until you choose Disconnect and erase local data or uninstall, and are never synced. On LinearBits pages the extension shares only counts with the web app (applications this week, your goal and streak, follow-ups due, snippet and queue counts), never role titles, companies, or snippet text, and company icons come from Chrome’s own favicon cache. Synced records stay in your account. LinearBits does not sell extension data, use it for advertising, or share it with unrelated third parties.',
  },
  {
    id: 'security',
    icon: <LockKeyhole className="h-4 w-4" />,
    title: 'Security and control',
    body: 'Production sync uses HTTPS and a scoped bearer token (created via 1-click pairing or manual connection key). Job URLs are stripped of fragments, marketing parameters, and credential-like query values before transmission. You can revoke a browser connection at any time from Jobs.',
  },
];

const CONTENTS = [
  ...SECTIONS.map(({ id, title }) => ({ id, title })),
  { id: 'permissions', title: 'Permissions' },
  { id: 'contact', title: 'Contact and deletion' },
];

export function BrowserExtensionPrivacyPage() {
  const storeHref = usePrimaryExtensionStoreHref();
  return (
    <ExtensionPublicPage
      titleId="browser-extension-privacy-title"
      icon={<ShieldCheck className="h-5 w-5" aria-hidden />}
      title="Browser extension privacy policy"
      detail={
        <>
          Last updated <time dateTime="2026-12-14">December 14, 2026</time>
        </>
      }
      contents={CONTENTS}
    >
      <p className="rounded-xl border border-accent/25 bg-accent/5 px-4 py-3 text-[length:var(--fs-sm)] leading-relaxed text-ink2">
        Linear Job Companion helps you capture job postings, track applications, and explicitly
        autofill application forms through your LinearBits account.
      </p>
      <div className="grid gap-4 xl:grid-cols-2">
        {SECTIONS.map((section) => (
          <ExtensionSection
            key={section.id}
            id={section.id}
            icon={section.icon}
            title={section.title}
          >
            <p>{section.body}</p>
          </ExtensionSection>
        ))}
      </div>
      <ExtensionSection
        id="permissions"
        icon={<KeyRound className="h-4 w-4" />}
        title="Permissions"
      >
        <p>
          The extension reads the active page after you open it. Persistent job-site access is
          optional and limited to the current job site plus any detected embedded application origin
          needed for the same flow. It supports the on-page companion, optional tracked-job detail
          refresh, and submit and confirmation detection across navigation or approved embedded
          frames.
        </p>
      </ExtensionSection>
      <ExtensionSection
        id="contact"
        icon={<Mail className="h-4 w-4" />}
        title="Contact and deletion"
      >
        <p>
          Email{' '}
          <a className={extensionTextLinkClass} href="mailto:support@linearbits.com">
            support@linearbits.com
          </a>{' '}
          for privacy or account-deletion requests. Disconnecting removes the browser token, the
          profile summary, and saved answers. Disconnect and erase local data in the extension’s
          Settings, or uninstalling, clears all local extension storage. Pipeline records remain
          under your account controls until you delete them.
        </p>
        <p>
          To receive a copy of the data tied to your account, request a{' '}
          <a className={extensionTextLinkClass} href={DATA_EXPORT_MAILTO}>
            data export
          </a>
          . To sever every connected browser at once, ask us to{' '}
          <a className={extensionTextLinkClass} href={REVOKE_ALL_MAILTO}>
            revoke all connections
          </a>
          , or manage them yourself below.
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
          {storeHref && (
            <a href={storeHref} target="_blank" rel="noreferrer" className={extensionButtonClass}>
              Chrome Web Store
              <ExternalLink className="h-3.5 w-3.5 opacity-80" aria-hidden />
            </a>
          )}
          <LearnLink href={jobsHref(APPLY_CARDS.extension.to)} className={extensionButtonClass}>
            Manage browser connections
          </LearnLink>
        </div>
      </ExtensionSection>
    </ExtensionPublicPage>
  );
}
