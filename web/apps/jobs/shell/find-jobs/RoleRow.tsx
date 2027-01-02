import { BookmarkPlusIcon, ExternalLinkIcon } from 'lucide-react';
import { relativeTime } from '@jobs/lib/utils/relativeTime';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import type { Opening } from './openings';

/** One open role: the title opens on the employer's own site. */
export function RoleRow({
  role,
  company,
  onOpenCompany,
  onSave,
}: {
  role: Opening;
  /** The employer's name, where the list mixes employers. */
  company?: string | undefined;
  onOpenCompany?: (() => void) | undefined;
  onSave: () => void;
}) {
  const posted = relativeTime(role.postedAt);
  const href = safeExternalUrl(role.url);
  const facts = [
    role.location,
    role.remote && !/remote/i.test(role.location) ? 'Remote' : '',
    posted ? `Posted ${posted}` : '',
  ].filter(Boolean);
  return (
    <li className="flex items-start gap-3 px-3 py-2.5">
      {company ? (
        <CompanyAvatar
          name={company}
          slug={role.companySlug}
          lookupMissing={false}
          className="size-8"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="wrap-anywhere text-[14px] font-medium text-ink hover:text-[var(--accent-text)] hover:underline"
          >
            {role.title}
            <ExternalLinkIcon className="ms-1 inline size-3 align-baseline text-ink3" aria-hidden />
            <span className="sr-only"> (opens the employer’s site)</span>
          </a>
        ) : (
          <span className="wrap-anywhere text-[14px] font-medium text-ink">{role.title}</span>
        )}
        <p className="mt-0.5 text-[12px] text-ink3">
          {company ? (
            <>
              <button
                tabIndex={0}
                type="button"
                onClick={onOpenCompany}
                className="font-medium text-ink2 hover:text-accent hover:underline"
              >
                {company}
              </button>
              {facts.length ? ' · ' : null}
            </>
          ) : null}
          {facts.join(' · ')}
        </p>
      </div>
      <button
        tabIndex={0}
        type="button"
        onClick={onSave}
        aria-label={`Save ${role.title} to pipeline`}
        className="jobs-btn-soft shrink-0 text-[12px] max-sm:!h-11"
      >
        <BookmarkPlusIcon className="size-3.5" aria-hidden />
        Save
      </button>
    </li>
  );
}
