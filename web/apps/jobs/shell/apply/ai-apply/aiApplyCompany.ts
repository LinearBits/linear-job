const ATS_HOST_SUFFIXES = [
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'myworkdayjobs.com',
  'myworkdaysite.com',
  'workday.com',
  'smartrecruiters.com',
  'workable.com',
  'bamboohr.com',
  'breezy.hr',
  'icims.com',
  'taleo.net',
  'successfactors.com',
  'successfactors.eu',
  'oraclecloud.com',
  'rippling.com',
  'recruitee.com',
  'personio.de',
  'personio.com',
  'eightfold.ai',
  'jobvite.com',
  'gem.com',
  'amazon.jobs',
  'pinpointhq.com',
  'teamtailor.com',
  'dover.com',
  'dover.io',
  'applytojob.com',
  'comeet.com',
] as const;

const RESERVED_BOARD_SLUGS =
  /^(?:jobs|careers|apply|boards|job-boards|www|app|embed|o|j|p|api|v1|wday|view)$/i;

/** True when `value` is a bare ATS hostname or URL rather than an employer name (keeps "Programmers.io"). */
export function isAtsCompanyHostname(value?: string): boolean {
  const trimmed = (value ?? '').trim();
  if (!trimmed || !trimmed.includes('.') || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase();
    return (
      host.includes('.') &&
      ATS_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
    );
  } catch {
    return false;
  }
}

function companyFromAtsUrl(rawUrl?: string): string {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const parts = parsed.pathname.split('/').filter(Boolean);
    let slug = '';
    if (host.endsWith('.greenhouse.io')) {
      slug = parts[0] === 'embed' ? (parsed.searchParams.get('for') ?? '') : (parts[0] ?? '');
      if (slug === 'v1' && parts[1] === 'boards') slug = parts[2] ?? '';
    } else if (
      host === 'jobs.lever.co' ||
      host === 'jobs.ashbyhq.com' ||
      host === 'jobs.gem.com' ||
      host === 'jobs.jobvite.com' ||
      host === 'ats.rippling.com' ||
      host === 'jobs.smartrecruiters.com' ||
      host === 'careers.smartrecruiters.com'
    ) {
      slug = parts[0] ?? '';
    } else if (host.endsWith('.workable.com')) {
      const sub = host.split('.')[0] ?? '';
      slug = /^(?:apply|jobs)$/.test(sub) ? (parts[0] ?? '') : sub;
    } else if (host.endsWith('.icims.com')) {
      slug = (host.split('.')[0] ?? '').replace(/^(?:careers|jobs)-/, '');
    } else if (
      host.endsWith('.myworkdayjobs.com') ||
      host.endsWith('.recruitee.com') ||
      host.endsWith('.breezy.hr') ||
      host.endsWith('.bamboohr.com') ||
      host.endsWith('.applytojob.com') ||
      host.endsWith('.pinpointhq.com') ||
      host.endsWith('.personio.de') ||
      host.endsWith('.personio.com')
    ) {
      slug = host.split('.')[0] ?? '';
    } else if (host.endsWith('.teamtailor.com')) {
      slug = host.replace(/^(?:careers|jobs)\./, '').split('.')[0] ?? '';
    } else if (host === 'app.dover.com' || host === 'app.dover.io') {
      slug = parts[0] === 'apply' || parts[0] === 'jobs' ? (parts[1] ?? '') : '';
    } else if (host === 'comeet.com' && parts[0] === 'jobs') {
      slug = parts[2] ?? '';
    }
    const decoded = decodeURIComponent(slug).trim();
    if (!decoded || RESERVED_BOARD_SLUGS.test(decoded)) return '';
    return decoded
      .replace(/[-_.]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : ''))
      .join(' ')
      .slice(0, 80);
  } catch {
    return '';
  }
}

/**
 * Picks a displayable employer name for a run, refusing raw ATS hostnames such
 * as "job-boards.greenhouse.io" and recovering the board slug when possible.
 */
export function displayRunCompany(
  runCompany?: string,
  applicationCompany?: string,
  applyUrl?: string,
): string {
  for (const raw of [runCompany, applicationCompany]) {
    const trimmed = (raw ?? '').trim();
    if (trimmed && !isAtsCompanyHostname(trimmed)) return trimmed;
  }
  return (
    companyFromAtsUrl(applyUrl) ||
    (isAtsCompanyHostname(runCompany) ? companyFromAtsUrl(runCompany) : '') ||
    (isAtsCompanyHostname(applicationCompany) ? companyFromAtsUrl(applicationCompany) : '')
  );
}

/** Deterministic refresh key for analytics across run-count updates. */
export function aiApplyCountsKey(counts: Record<string, number | undefined>): string {
  return [
    counts.queued ?? 0,
    counts.running ?? 0,
    counts.needs_user ?? 0,
    counts.submitted ?? 0,
    counts.failed ?? 0,
    counts.canceled ?? 0,
  ].join(':');
}
