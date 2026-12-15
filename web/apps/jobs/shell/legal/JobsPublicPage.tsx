import { pageTitle, useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useAppSearch } from '@/lib/navigation/useAppLocation';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { BrowserExtensionPrivacyPage } from './BrowserExtensionPrivacyPage';
import { BrowserExtensionSupportPage } from './BrowserExtensionSupportPage';
import { PublicResumeView } from '@jobs/shell/resumes/share/PublicResumePage';

/**
 * Learn's entry for Jobs' public pages: the Job Companion's privacy and support
 * pages, and résumés shared by link. It renders outside the Jobs router and the
 * admin-preview gate, so it pulls in no Jobs chrome or styles.
 */
export function JobsPublicPage({ subpath }: { subpath: string }) {
  if (subpath.startsWith('/r/')) return <SharedResumePage slug={subpath.slice(3)} />;
  const full = subpath.startsWith('/jobs/') ? subpath : `/jobs${subpath}`;
  return <ExtensionPage support={full === JOBS_PATHS.extensionSupport} />;
}

function SharedResumePage({ slug }: { slug: string }) {
  const search = useAppSearch();
  const preview = new URLSearchParams(search).get('preview') === '1';
  return <PublicResumeView slug={slug} preview={preview} />;
}

function ExtensionPage({ support }: { support: boolean }) {
  useDocumentTitle(pageTitle(support ? 'Extension support' : 'Extension privacy policy'));
  return support ? <BrowserExtensionSupportPage /> : <BrowserExtensionPrivacyPage />;
}
