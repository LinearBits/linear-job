import { safeExternalUrl } from '@jobs/lib/utils/url';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { linkHost } from './applicationText';

/** The same names Job Companion shows (its `jobSiteName`). */
const SITE_NAMES: readonly (readonly [RegExp, string])[] = [
  [/(^|\.)linkedin\.com$/, 'LinkedIn'],
  [/(^|\.)indeed\.[a-z.]+$/, 'Indeed'],
  [/(^|\.)glassdoor\.[a-z.]+$/, 'Glassdoor'],
  [/(^|\.)ziprecruiter\.[a-z.]+$/, 'ZipRecruiter'],
  [/(^|\.)joinhandshake\.com$/, 'Handshake'],
  [/(^|\.)monster\.[a-z.]+$/, 'Monster'],
  [/(^|\.)dice\.com$/, 'Dice'],
  [/(^|\.)builtin[a-z]*\.com$/, 'Built In'],
  [/(^|\.)wellfound\.com$/, 'Wellfound'],
  [/(^|\.)simplyhired\.[a-z.]+$/, 'SimplyHired'],
  [/(^|\.)greenhouse\.io$/, 'Greenhouse'],
  [/(^|\.)lever\.co$/, 'Lever'],
  [/(^|\.)ashbyhq\.com$/, 'Ashby'],
  [/(^|\.)(myworkdayjobs|myworkdaysite)\.com$/, 'Workday'],
  [/(^|\.)smartrecruiters\.com$/, 'SmartRecruiters'],
  [/(^|\.)workable\.com$/, 'Workable'],
  [/(^|\.)icims\.com$/, 'iCIMS'],
];

export interface ApplicationSource {
  /** "LinkedIn", or the host ("careers.acme.com") of a site without a known name. */
  site: string;
  url: string;
}

/** The website a posting link belongs to; '' when it is not a web link. */
export function jobSiteName(url: string | null | undefined): string {
  const safe = safeExternalUrl(url ?? '');
  if (!safe) return '';
  const host = linkHost(safe).toLowerCase();
  return SITE_NAMES.find(([pattern]) => pattern.test(host))?.[1] ?? host;
}

/** Every website this job was found on, the one it was saved from first. */
export function applicationSources(app: Application): ApplicationSource[] {
  const sources: ApplicationSource[] = [];
  const links = [app.sourceUrl || app.canonicalUrl, ...(app.seenOn ?? []).map(({ url }) => url)];
  for (const link of links) {
    const url = safeExternalUrl(link ?? '');
    const site = jobSiteName(url);
    if (url && site && !sources.some((source) => source.site === site)) sources.push({ site, url });
  }
  return sources;
}

/** "Go, Kubernetes and 3 more": the skills the résumé shares with the posting; '' without any. */
export function matchReason(fit: Application['fit'], limit = 3): string {
  const skills = (fit?.matchedSkills ?? []).map((name) => skillLabel(name));
  if (skills.length === 0) return '';
  const rest = skills.length - limit;
  if (rest > 0) return `${skills.slice(0, limit).join(', ')} and ${rest} more`;
  return skills.join(', ');
}
