import { ExternalLink, FileText } from 'lucide-react';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';

const SOURCE_NAMES: Record<string, string> = {
  'builtin.com': 'Built In',
  'linkedin.com': 'LinkedIn',
  'indeed.com': 'Indeed',
  'glassdoor.com': 'Glassdoor',
  'ziprecruiter.com': 'ZipRecruiter',
  'google.com': 'Google Jobs',
};

/** The site a link-out posting lives on, named for people: "Built In", "acme.com". */
export function linkOutSourceName(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    const known = Object.keys(SOURCE_NAMES).find(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    );
    return known ? SOURCE_NAMES[known]! : host;
  } catch {
    return 'the source site';
  }
}

/**
 * A posting whose source may not be republished shows only an excerpt; this
 * sends the reader to the original.
 */
export function LinkOutNotice({ url }: { url: string }) {
  if (!isSafeHttpUrl(url)) return null;
  const source = linkOutSourceName(url);
  return (
    <div className="jobs-card mb-4 flex items-start gap-2.5 p-4">
      <FileText className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold tracking-[-0.01em] text-ink">
          This is an excerpt of the posting
        </p>
        <a href={url} target="_blank" rel="noopener noreferrer" className="jobs-card__link mt-2">
          Read the full posting on {source}
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      </div>
    </div>
  );
}
