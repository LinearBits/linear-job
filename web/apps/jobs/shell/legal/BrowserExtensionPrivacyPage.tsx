import type { ReactNode } from 'react';
import {
  BotIcon,
  DatabaseIcon,
  ExternalLinkIcon,
  GlobeIcon,
  HardDriveIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  MailIcon,
  ShieldCheckIcon,
  WorkflowIcon,
} from 'lucide-react';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { useExtensionStoreListing } from '@jobs/shell/hub/shared/extensionStoreLinks';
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
    icon: <DatabaseIcon className="h-4 w-4" />,
    title: 'Data the extension handles',
    body: 'Job details visible on the page (on a LinkedIn hiring post, also the post author’s name, headline, and profile link, saved only when you save the job), the employer’s website when the page names it, locally inferred job signals such as workplace type, pay, deadline, seniority, skills, visa and on-site policy, and posting age, application status, a revocable connection token, queued updates, and applicant-vault fields requested when you choose Autofill. While AI Apply is on, it also handles the queued job, your applicant vault, saved and generated screening answers, the cover letter, your résumé file, employer-site account credentials issued by Linear Jobs, and email verification codes or links read from your apply inbox.',
  },
  {
    id: 'use',
    icon: <WorkflowIcon className="h-4 w-4" />,
    title: 'How the data is used',
    body: 'Before you save, the job’s link, title, company, and location are checked against the LinearBits Jobs catalog so the popup can say whether the posting is already listed; that lookup is not stored. Job and application details sync only to your account for pipeline tracking, ATS keyword gap scoring, and opening Linear Jobs for full workflows such as cover letters, answer library, network CRM, and interview prep. Vault data fills matching fields after your explicit action (with optional dry-run preview and 1-click undo). Submit detection correlates a likely application form with a confirmation page; autofill and submit detection never submit a form.',
  },
  {
    id: 'refresh',
    icon: <WorkflowIcon className="h-4 w-4" />,
    title: 'Optional job detail refresh',
    body: 'Update job details preserves your application stage, notes, and résumé. Automatic refresh is off by default and resets on reconnection; if enabled, it refreshes tracked jobs while Companion inspects supported Greenhouse, Lever, Ashby, or SmartRecruiters pages. It does not create jobs from browsing or collect form answers or general browsing history. Up to five recent detail observations, with source and time, stay private with your application. Browser captures are not published to the shared catalog; approved employer sources may be independently refreshed for existing catalog matches. Turn automatic refresh off in Settings.',
  },
  {
    id: 'job-sites',
    icon: <GlobeIcon className="h-4 w-4" />,
    title: 'Job sites and searches',
    body: 'The job sites you choose, their order, the searches you save, the sites you opened today, your reminder, and the jobs you compare stay in the browser. When you open a job site from the extension, the search you typed becomes part of that site’s address, as if you had typed it there. The extension does not read the results or send that search to Linear Jobs. When you skip a company, its name is added to the excluded companies in your job preferences. When you save the job pages you have open, the extension lists the titles and site names of the open tabs that look like job pages, sends those pages’ addresses to Linear Jobs to show which are already in your pipeline, and reads only the ones you tick. Tabs in private windows are left out.',
  },
  {
    id: 'share-roles',
    icon: <WorkflowIcon className="h-4 w-4" />,
    title: 'Sharing open roles (optional)',
    body: '“Share open roles” is off by default and turns off again when you disconnect, connect another account, or change servers. While it is on, browsing an employer’s own careers page adds the listed jobs’ titles, locations, and links to that company on Companies & Jobs, where every Linear Jobs user can see them. Listings on LinkedIn, Indeed, and other sites that carry many employers are not kept. Job descriptions are never sent, and the shared listings are stored without your name or account. Turn it off in Settings.',
  },
  {
    id: 'ai-apply',
    icon: <BotIcon className="h-4 w-4" />,
    title: 'AI Apply (optional)',
    body: 'AI Apply is off until you turn it on. While it is on, the extension checks your AI Apply queue once a minute, claims one application at a time, and fills and submits it in a background tab it opens, signing into the employer site only with the credentials Linear Jobs issued for that site. It sends Linear Jobs progress steps, page addresses without query strings, required questions it could not fill, the employer-site account status, and the outcome. Answers you approved in Linear Jobs are typed exactly as approved. If you turn on proof screenshots (off by default), it uploads a screenshot of its own tab just before Submit and of the confirmation page, only while that tab is the visible tab of the focused window, and sends them only to your account. It opens emailed verification links only on the employer’s own site, never solves CAPTCHAs, never sends passwords or codes back, and stops and asks you when it cannot finish. The run’s data is kept in memory for that run only.',
  },
  {
    id: 'storage',
    icon: <HardDriveIcon className="h-4 w-4" />,
    title: 'Storage and sharing',
    body: 'Until you disconnect, the connection token (encrypted) and a profile summary (name, headline, skills, résumé list, pipeline counts, and the connection’s permissions) stay in extension-local storage. Your saved screening answers are kept only in the browser’s session storage until the browser closes, are never written to disk, and are cleared when you disconnect. Cached status, up to five recent sanitized job summaries, notes, reminders, offline updates, and a dated log of roles you saved or applied to (for the weekly goal ring and streak) stay in extension-local storage until you choose Disconnect and erase local data or uninstall; the activity log is never synced. On LinearBits pages the extension shares only counts with the web app (applications this week, your goal and streak, follow-ups due, and queue counts), never role titles or companies. To import jobs, a Linear Jobs page can ask for the title and site name (not the address) of up to 20 open tabs that look like job pages; only after you click to import from one does the extension read that tab’s listings and send them to your account. After a sync it tells open Linear Jobs pages which of your applications changed, by ID only. Company icons come from Chrome’s own favicon cache. Synced records stay in your account. LinearBits does not sell extension data, use it for advertising, or share it with unrelated third parties.',
  },
  {
    id: 'security',
    icon: <LockKeyholeIcon className="h-4 w-4" />,
    title: 'Security and control',
    body: 'Production sync uses HTTPS and a scoped bearer token. Each request names the extension version and build type (for example 0.9.0 and store) so Linear Jobs can ask for an update; that identifies no person or device. The token is stored encrypted with AES-GCM under a key the browser creates as non-extractable and keeps in the extension’s own IndexedDB, so the stored settings alone do not reveal it. Pairing from Linear Jobs needs a click, uses a single-use pairing code, and asks you to confirm a first connection or a different account in the extension’s own window, which shows that account’s email. Disconnecting or connecting again revokes the old token, and long-lived connections are replaced with a fresh token. Job URLs are stripped of fragments, marketing parameters, and credential-like query values before transmission. You can revoke a browser connection at any time from Jobs.',
  },
];

const CONTENTS = [
  ...SECTIONS.map(({ id, title }) => ({ id, title })),
  { id: 'permissions', title: 'Permissions' },
  { id: 'contact', title: 'Contact and deletion' },
];

export function BrowserExtensionPrivacyPage() {
  const store = useExtensionStoreListing();
  return (
    <ExtensionPublicPage
      titleId="browser-extension-privacy-title"
      icon={<ShieldCheckIcon className="h-5 w-5" aria-hidden />}
      title="Browser extension privacy policy"
      detail={
        <>
          Last updated <time dateTime="2026-12-23">December 23, 2026</time>
        </>
      }
      contents={CONTENTS}
    >
      <div className="max-w-[68ch] space-y-6">
        <p className="border-l-2 border-accent/60 pl-4 text-[length:var(--fs-sm)] leading-relaxed text-ink2">
          Job Companion helps you capture job postings, track applications, explicitly autofill
          application forms, and, only if you turn on AI Apply, submit queued applications for you
          through your LinearBits account.
        </p>
        <div>
          {SECTIONS.map((section) => (
            <ExtensionSection
              key={section.id}
              id={section.id}
              icon={section.icon}
              title={section.title}
              variant="flow"
            >
              <p>{section.body}</p>
            </ExtensionSection>
          ))}
          <ExtensionSection
            id="permissions"
            icon={<KeyRoundIcon className="h-4 w-4" />}
            title="Permissions"
            variant="flow"
          >
            <p>
              The extension reads the active page after you open it. Persistent job-site access is
              optional and limited to the current job site plus any detected embedded application
              origin needed for the same flow. It supports the on-page companion, optional
              tracked-job detail refresh, and submit and confirmation detection across navigation or
              approved embedded frames.
            </p>
            <p>
              Turning on AI Apply requests access to HTTPS sites, used only in the tab AI Apply
              opens. Turning on proof screenshots requests access to all sites, because Chrome lets
              an extension capture a tab it opened only with that permission; it is used only to
              capture the AI Apply tab, and screenshots stop if you remove it. Access is requested
              only from your action and can be revoked from the popup or Chrome’s extension
              settings.
            </p>
          </ExtensionSection>
          <ExtensionSection
            id="contact"
            icon={<MailIcon className="h-4 w-4" />}
            title="Contact and deletion"
            variant="flow"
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
              {store && (
                <a
                  href={store.href}
                  target="_blank"
                  rel="noreferrer"
                  className={extensionButtonClass}
                >
                  {store.name}
                  <ExternalLinkIcon className="h-3.5 w-3.5 opacity-80" aria-hidden />
                </a>
              )}
              <LearnLink href={jobsHref(APPLY_CARDS.extension.to)} className={extensionButtonClass}>
                Manage browser connections
              </LearnLink>
            </div>
          </ExtensionSection>
        </div>
      </div>
    </ExtensionPublicPage>
  );
}
