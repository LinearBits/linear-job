import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { BookmarkPlusIcon, MailIcon, MonitorSmartphoneIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { getApplicantProfile } from '../auto-apply/autoApplyApi';
import { buildAutofillBookmarklet, hasAutofillData } from '../resume-lab/autofillBookmarklet';
import { unsupportedBrowserName, type CompanionBrowser } from './browserSupport';

const LINK = 'font-semibold text-accent hover:underline';

/**
 * What a browser that cannot run the Job Companion (Firefox, Safari, phones)
 * gets instead of a store link that dead-ends: the autofill bookmarklet on a
 * computer, and Email Apply everywhere.
 */
export function CompanionBrowserFallback({
  browser,
}: {
  browser: Exclude<CompanionBrowser, 'supported'>;
}) {
  const { queryClient } = useAppRuntime();
  const signedIn = useSignedIn();
  const profileEnabled = useFeatureFlag('jobs_writing_kit');
  const desktop = browser !== 'mobile';

  const profileQuery = useQuery(
    {
      queryKey: ['jobs', 'applicant-profile'],
      enabled: signedIn && desktop && profileEnabled,
      queryFn: () => getApplicantProfile().catch(() => null),
      retry: false,
    },
    queryClient,
  );
  const profile = signedIn && desktop && profileEnabled ? (profileQuery.data ?? null) : null;

  return (
    <div
      className="mt-3 rounded-theme border border-edge bg-panel2/50 p-3"
      role="note"
      aria-label="Apply without the Companion"
    >
      <p className="flex items-center gap-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
        <MonitorSmartphoneIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
        Job Companion isn’t available {desktop ? 'in' : 'on'} {unsupportedBrowserName(browser)}
      </p>
      <p className="mt-1 text-xs text-ink2">
        Open Jobs in Chrome or Edge on a computer to connect the extension. You can still search and
        apply manually here.
      </p>
      <ul className="mt-2 flex flex-col gap-2 text-[length:var(--fs-2xs)] text-ink2">
        {desktop && profileEnabled && (
          <li className="flex flex-wrap items-center gap-2">
            {profile && hasAutofillData(profile) ? (
              <a
                // React 19 swaps a javascript: href for one that only throws; set it on the element.
                ref={(el) => el?.setAttribute('href', buildAutofillBookmarklet(profile))}
                onClick={(event) => event.preventDefault()}
                title="Drag this to your bookmarks bar, then click it on the employer's apply page to fill known fields from your Vault. It never submits anything for you."
                className="flex h-8 cursor-grab items-center gap-1.5 rounded-theme border border-dashed border-edge px-2.5 font-medium text-ink"
              >
                <BookmarkPlusIcon className="h-3.5 w-3.5" aria-hidden />
                Autofill bookmarklet
              </a>
            ) : (
              <BookmarkPlusIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
            )}
            <span>
              {profile && hasAutofillData(profile) ? (
                'Drag it to your bookmarks bar, then click it on an employer’s apply page to fill in your details.'
              ) : (
                <>
                  <Link to={JOBS_PATHS.applyProfile} className={LINK}>
                    Fill in your profile
                  </Link>{' '}
                  to get an autofill bookmarklet that fills in employer forms.
                </>
              )}
            </span>
          </li>
        )}
        <li className="flex flex-wrap items-center gap-2">
          <MailIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
          <span>
            <strong className="font-semibold text-ink">Email Apply</strong> is available on postings
            that accept applications by email.{' '}
            <Link to={JOBS_PATHS.search} className={LINK}>
              Find roles
            </Link>
          </span>
        </li>
      </ul>
    </div>
  );
}
