import { jobCountry } from '@jobs/shell/jobs/data/jobGeo';
import type {
  JobDetail,
  JobSearchQuery,
  JobStats,
  JobSummary,
  JobsPage,
} from '@jobs/lib/types/jobTypes';
import { extractSkills } from './jobDigest';
import { jobEligibility } from './jobEligibility';

const HOUR_MS = 3_600_000;
const LOCAL_DATE = new Date(Date.now() - 6 * HOUR_MS).toISOString();
const LOCAL_YESTERDAY = new Date(Date.now() - 30 * HOUR_MS).toISOString();
const LOCAL_WEEK = new Date(Date.now() - 6 * 24 * HOUR_MS).toISOString();

const LOCAL_JOB_FIXTURES: JobSummary[] = [
  {
    id: 'local-stripe-backend',
    companyId: 'local-stripe',
    companyName: 'Stripe',
    companySlug: 'stripe',
    source: 'local',
    title: 'Senior Backend Engineer',
    location: 'Remote — US',
    remote: true,
    department: 'Engineering',
    workMode: 'remote',
    employmentType: 'full_time',
    seniority: 'Senior',
    salaryMin: 175_000,
    salaryMax: 215_000,
    salaryCurrency: 'USD',
    sponsorship: true,
    benefits: ['Health insurance', '401(k)', 'Equity'],
    industry: 'Financial technology',
    companySize: '1001-5000',
    applicationChannel: 'external',
    applyUrl: 'https://stripe.com/jobs/search?query=backend',
    status: 'active',
    ghostScore: 8,
    postedAt: LOCAL_DATE,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_DATE,
    lastChangedAt: LOCAL_DATE,
    companyLogoUrl: '',
  },
  {
    id: 'local-figma-platform',
    companyId: 'local-figma',
    companyName: 'Figma',
    companySlug: 'figma',
    source: 'local',
    title: 'Platform Software Engineer',
    location: 'New York, NY',
    remote: false,
    department: 'Infrastructure',
    workMode: 'hybrid',
    employmentType: 'full_time',
    seniority: 'Mid-level',
    sponsorship: true,
    benefits: ['Health insurance', 'Flexible time off'],
    industry: 'Design software',
    companySize: '1001-5000',
    applicationChannel: 'external',
    applyUrl: 'https://www.figma.com/careers/',
    status: 'active',
    ghostScore: 14,
    postedAt: LOCAL_YESTERDAY,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_YESTERDAY,
    lastChangedAt: LOCAL_YESTERDAY,
    companyLogoUrl: '',
  },
  {
    id: 'local-linear-product',
    companyId: 'local-linear',
    companyName: 'Linear',
    companySlug: 'linear',
    source: 'local',
    title: 'Product Engineer',
    location: 'Remote — Americas',
    remote: true,
    department: 'Product Engineering',
    applyUrl: 'https://linear.app/careers',
    status: 'active',
    ghostScore: 22,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_YESTERDAY,
    lastChangedAt: LOCAL_YESTERDAY,
    companyLogoUrl: '',
  },
  {
    id: 'local-vercel-devx',
    companyId: 'local-vercel',
    companyName: 'Vercel',
    companySlug: 'vercel',
    source: 'local',
    title: 'Developer Experience Engineer',
    location: 'Remote — Worldwide',
    remote: true,
    department: 'Developer Experience',
    applyUrl: 'https://vercel.com/careers',
    status: 'active',
    ghostScore: 28,
    postedAt: LOCAL_YESTERDAY,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_YESTERDAY,
    lastChangedAt: LOCAL_YESTERDAY,
    companyLogoUrl: '',
  },
  {
    id: 'local-notion-data',
    companyId: 'local-notion',
    companyName: 'Notion',
    companySlug: 'notion',
    source: 'local',
    title: 'Data Platform Engineer',
    location: 'San Francisco, CA',
    remote: false,
    department: 'Data',
    workMode: 'on_site',
    employmentType: 'full_time',
    seniority: 'Senior',
    sponsorship: false,
    benefits: ['Health insurance', 'Commuter benefits'],
    industry: 'Productivity software',
    companySize: '501-1000',
    applicationChannel: 'external',
    applyUrl: 'https://www.notion.so/careers',
    status: 'active',
    ghostScore: 36,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_YESTERDAY,
    lastChangedAt: LOCAL_YESTERDAY,
    companyLogoUrl: '',
  },
  {
    id: 'local-coinbase-security',
    companyId: 'local-coinbase',
    companyName: 'Coinbase',
    companySlug: 'coinbase',
    source: 'local',
    title: 'Senior Security Engineer',
    location: 'Remote — US',
    remote: true,
    department: 'Security',
    applyUrl: 'https://www.coinbase.com/careers/positions',
    status: 'active',
    ghostScore: 12,
    postedAt: LOCAL_DATE,
    firstSeenAt: LOCAL_YESTERDAY,
    lastSeenAt: LOCAL_DATE,
    lastChangedAt: LOCAL_DATE,
    companyLogoUrl: '',
  },
  {
    id: 'local-datadog-backend',
    companyId: 'local-datadog',
    companyName: 'Datadog',
    companySlug: 'datadog',
    source: 'local',
    title: 'Backend Engineer — Metrics',
    location: 'New York, NY',
    remote: false,
    department: 'Engineering',
    applyUrl: 'https://careers.datadoghq.com/',
    status: 'active',
    ghostScore: 25,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_YESTERDAY,
    lastChangedAt: LOCAL_YESTERDAY,
    companyLogoUrl: '',
  },
  {
    id: 'local-mongodb-advocate',
    companyId: 'local-mongodb',
    companyName: 'MongoDB',
    companySlug: 'mongodb',
    source: 'local',
    title: 'Developer Advocate',
    location: 'Remote — Worldwide',
    remote: true,
    department: 'Developer Relations',
    applyUrl: 'https://www.mongodb.com/careers',
    status: 'active',
    ghostScore: 33,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_YESTERDAY,
    lastChangedAt: LOCAL_YESTERDAY,
    companyLogoUrl: '',
  },
  {
    id: 'local-cloudflare-security',
    companyId: 'local-cloudflare',
    companyName: 'Cloudflare',
    companySlug: 'cloudflare',
    source: 'local',
    title: 'Application Security Engineer',
    location: 'Austin, TX',
    remote: false,
    department: 'Security',
    applyUrl: 'https://www.cloudflare.com/careers/jobs/',
    status: 'active',
    ghostScore: 44,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_YESTERDAY,
    lastChangedAt: LOCAL_YESTERDAY,
    companyLogoUrl: '',
  },
  {
    id: 'local-doordash-frontend',
    companyId: 'local-doordash',
    companyName: 'DoorDash',
    companySlug: 'doordash',
    source: 'local',
    title: 'Frontend Engineer — Consumer',
    location: 'San Francisco, CA',
    remote: false,
    department: 'Engineering',
    applyUrl: 'https://careers.doordash.com/',
    status: 'active',
    ghostScore: 40,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_WEEK,
    lastChangedAt: LOCAL_WEEK,
    companyLogoUrl: '',
  },
  {
    id: 'local-airbnb-fullstack',
    companyId: 'local-airbnb',
    companyName: 'Airbnb',
    companySlug: 'airbnb',
    source: 'local',
    title: 'Full-Stack Software Engineer',
    location: 'Seattle, WA',
    remote: false,
    department: 'Engineering',
    applyUrl: 'https://careers.airbnb.com/positions/',
    status: 'active',
    ghostScore: 61,
    firstSeenAt: LOCAL_WEEK,
    lastSeenAt: LOCAL_WEEK,
    lastChangedAt: LOCAL_WEEK,
    companyLogoUrl: '',
  },
  {
    id: 'local-ashby-recruiting',
    companyId: 'local-ashby',
    companyName: 'Ashby',
    companySlug: 'ashby',
    source: 'local',
    title: 'Solutions Engineer',
    location: 'Remote — US',
    remote: true,
    department: 'Customer Engineering',
    applyUrl: 'https://www.ashbyhq.com/careers',
    status: 'active',
    ghostScore: 18,
    firstSeenAt: LOCAL_YESTERDAY,
    lastSeenAt: LOCAL_DATE,
    lastChangedAt: LOCAL_DATE,
    companyLogoUrl: '',
  },
];

/**
 * Role-appropriate stack + duties for the local preview, keyed by a keyword in
 * the fixture title. Lets the offline board demonstrate the structured job
 * digest (summary / responsibilities / requirements / skills) instead of a canned
 * one-liner. These are illustrative preview postings, not real listings.
 */
const LOCAL_ROLE_BLUEPRINTS: { match: RegExp; stack: string; duties: string[]; reqs: string[] }[] =
  [
    {
      match: /security/i,
      stack: 'Go, AWS, Kubernetes and Terraform',
      duties: [
        'Harden our services and review designs for authentication, authorization, and data handling',
        'Build tooling that automates detection and response across the fleet',
        'Partner with product teams to ship secure-by-default features',
      ],
      reqs: [
        '5+ years in application or infrastructure security',
        'Strong background in cryptography and threat modelling',
        'Experience securing cloud workloads on AWS and Kubernetes',
      ],
    },
    {
      match: /data/i,
      stack: 'Python, SQL, Spark, Airflow and Snowflake',
      duties: [
        'Design and operate the batch and streaming pipelines that power analytics',
        'Model clean, well-documented datasets with dbt',
        'Own data quality, lineage, and freshness end to end',
      ],
      reqs: [
        '4+ years building data platforms at scale',
        'Deep experience with SQL, Spark, and workflow orchestration (Airflow)',
        'Comfort operating warehouses such as Snowflake or BigQuery',
      ],
    },
    {
      match: /frontend|front-end|developer experience|advocate/i,
      stack: 'TypeScript, React, Next.js and GraphQL',
      duties: [
        'Build fast, accessible product surfaces in React and TypeScript',
        'Shape a design system used across every team',
        'Profile and eliminate rendering and bundle-size regressions',
      ],
      reqs: [
        '4+ years shipping production web apps',
        'Expertise in TypeScript, React, and modern build tooling',
        'A strong eye for accessibility and interaction detail',
      ],
    },
    {
      match: /platform|infrastructure|devx/i,
      stack: 'Go, Kubernetes, Terraform and AWS',
      duties: [
        'Own the internal platform that every engineering team builds on',
        'Automate CI/CD, provisioning, and observability',
        'Drive down operational toil with self-service tooling',
      ],
      reqs: [
        '5+ years in platform, infrastructure, or SRE roles',
        'Hands-on experience with Kubernetes, Terraform, and AWS',
        'A track record of improving reliability and developer velocity',
      ],
    },
    {
      match: /.*/,
      stack: 'TypeScript, Go, PostgreSQL and AWS',
      duties: [
        'Design, build, and operate resilient backend services end to end',
        'Own critical APIs from schema through rollout and on-call',
        'Partner with product and design to ship customer-facing features',
      ],
      reqs: [
        '5+ years building and scaling distributed systems',
        'Strong background in PostgreSQL and event-driven architectures',
        'Experience operating services in production on AWS',
      ],
    },
  ];

function buildLocalDescription(job: JobSummary): string {
  const bp =
    LOCAL_ROLE_BLUEPRINTS.find((b) => b.match.test(`${job.title} ${job.department}`)) ??
    LOCAL_ROLE_BLUEPRINTS[LOCAL_ROLE_BLUEPRINTS.length - 1]!;
  const where = job.remote ? 'remotely' : `from ${job.location}`;
  return [
    `${job.companyName} is hiring a ${job.title} to join the ${job.department} team, working ${where}. You'll work primarily with ${bp.stack} on systems used by millions.`,
    '',
    "What you'll do:",
    ...bp.duties.map((d) => `- ${d}`),
    '',
    "What we're looking for:",
    ...bp.reqs.map((r) => `- ${r}`),
    '',
    'Nice to have:',
    '- Experience in a fast-moving product company',
    '- Open-source contributions or a portfolio you can share',
    '',
    'Benefits:',
    '- Competitive salary and meaningful equity',
    '- Top-tier health coverage and flexible time off',
    '',
    'This is an illustrative preview posting shown while the Jobs backend is offline.',
  ].join('\n');
}

const LOCAL_DETAILS = new Map<string, JobDetail>(
  LOCAL_JOB_FIXTURES.map((job) => [
    job.id,
    {
      ...job,
      contentHash: `local-${job.id}`,
      description: buildLocalDescription(job),
      events: [],
    },
  ]),
);

function normalized(value: string): string {
  return value.trim().toLowerCase();
}

function uniqueSorted(values: Array<string | undefined>): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value)))).sort();
}

function countByValues(values: Array<string | undefined>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) if (value) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

function jobWorkMode(job: JobSummary): string {
  return job.workMode ?? (job.remote ? 'remote' : 'on_site');
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function matchesFilter(job: JobSummary, filter: JobSearchQuery): boolean {
  const query = normalized(filter.q ?? '');
  if (
    query &&
    ![job.title, job.companyName, job.location, job.department]
      .join(' ')
      .toLowerCase()
      .includes(query)
  ) {
    return false;
  }
  if (
    filter.company &&
    ![job.companySlug, job.companyName].some((company) =>
      normalized(company).includes(normalized(filter.company!)),
    )
  ) {
    return false;
  }
  const excludedCompanies = new Set(
    (filter.excludedCompanies ?? []).map(normalized).filter(Boolean),
  );
  if (
    excludedCompanies.size > 0 &&
    [job.companySlug, job.companyName].some((candidate) =>
      excludedCompanies.has(normalized(candidate)),
    )
  ) {
    return false;
  }
  if (filter.country && jobCountry(job.location, job.remote) !== filter.country) return false;
  if (filter.remote === 'true' && !job.remote) return false;
  if (filter.remote === 'false' && job.remote) return false;
  if (filter.status && job.status !== filter.status) return false;
  if (filter.source && job.source !== filter.source) return false;
  const nearby =
    filter.lat !== undefined && filter.lng !== undefined && filter.radiusKm !== undefined;
  if (nearby) {
    // Mirror server nearby semantics: geocoded roles must fall inside the
    // radius; ungeocoded roles may match free-text location; remote roles
    // elsewhere stay only when the searcher asked for remote.
    const remoteAsked = filter.remote === 'true' || filter.workMode === 'remote';
    if (!(job.remote && remoteAsked)) {
      if (job.latitude != null && job.longitude != null) {
        const distanceKm = haversineKm(filter.lat!, filter.lng!, job.latitude, job.longitude);
        if (distanceKm > filter.radiusKm!) return false;
      } else if (
        !filter.location ||
        !normalized(job.location).includes(normalized(filter.location))
      ) {
        return false;
      }
    }
  } else if (filter.location && !normalized(job.location).includes(normalized(filter.location))) {
    return false;
  }
  if (filter.department && !normalized(job.department).includes(normalized(filter.department))) {
    return false;
  }
  const workMode = job.workMode ?? (job.remote ? 'remote' : 'on_site');
  if (filter.workMode && workMode !== filter.workMode) return false;
  if (filter.employmentType && job.employmentType !== filter.employmentType) return false;
  if (filter.seniority && normalized(job.seniority ?? '') !== normalized(filter.seniority)) {
    return false;
  }
  if (filter.salaryMin !== undefined) {
    const jobMaximum = job.salaryMax ?? job.salaryMin;
    if (jobMaximum === undefined || jobMaximum < filter.salaryMin) return false;
  }
  if (filter.salaryMax !== undefined) {
    const jobMinimum = job.salaryMin ?? job.salaryMax;
    if (jobMinimum === undefined || jobMinimum > filter.salaryMax) return false;
  }
  if (
    filter.salaryCurrency &&
    normalized(job.salaryCurrency ?? '') !== normalized(filter.salaryCurrency)
  ) {
    return false;
  }
  if (filter.sponsorship && job.sponsorship !== (filter.sponsorship === 'true')) {
    return false;
  }
  if (
    filter.benefits?.length &&
    // Any-match, mirroring the server's benefits filter semantics.
    !filter.benefits.some((benefit) =>
      (job.benefits ?? []).some((candidate) => normalized(candidate) === normalized(benefit)),
    )
  ) {
    return false;
  }
  if (filter.industry && normalized(job.industry ?? '') !== normalized(filter.industry)) {
    return false;
  }
  if (filter.companySize && normalized(job.companySize ?? '') !== normalized(filter.companySize)) {
    return false;
  }
  if (filter.applicationChannel && job.applicationChannel !== filter.applicationChannel) {
    return false;
  }
  if (filter.postedWithinDays) {
    if (!job.postedAt) return false;
    const postedAt = new Date(job.postedAt).getTime();
    if (Date.now() - postedAt > filter.postedWithinDays * 86_400_000) return false;
  }
  if (filter.changedWithinDays) {
    const changedAt = new Date(job.lastChangedAt).getTime();
    if (Date.now() - changedAt > filter.changedWithinDays * 86_400_000) return false;
  }
  if (filter.ghostRisk === 'fresh' && job.ghostScore >= 30) return false;
  if (filter.ghostRisk === 'aging' && (job.ghostScore < 30 || job.ghostScore >= 60)) return false;
  if (filter.ghostRisk === 'stale' && job.ghostScore < 60) return false;
  if (filter.skills?.length) {
    const description = LOCAL_DETAILS.get(job.id)?.description ?? '';
    const jobSkills = new Set(
      extractSkills(`${job.title} ${description}`).map((skill) => normalized(skill)),
    );
    const requestedSkills = filter.skills.flatMap((skill) => {
      const canonical = extractSkills(skill);
      return canonical.length > 0 ? canonical : [skill];
    });
    if (!requestedSkills.some((skill) => jobSkills.has(normalized(skill)))) return false;
  }
  if (filter.excludedSkills?.length) {
    const description = LOCAL_DETAILS.get(job.id)?.description ?? '';
    const jobSkills = new Set(
      extractSkills(`${job.title} ${description}`).map((skill) => normalized(skill)),
    );
    const excludedSkills = filter.excludedSkills.flatMap((skill) => {
      const canonical = extractSkills(skill);
      return canonical.length > 0 ? canonical : [skill];
    });
    if (excludedSkills.some((skill) => jobSkills.has(normalized(skill)))) return false;
  }
  if (
    filter.resumeId &&
    filter.matchFloor !== undefined &&
    (job.matchScore === undefined || job.matchScore < filter.matchFloor)
  ) {
    return false;
  }
  return true;
}

export function localJobsPage(filter: JobSearchQuery = {}): JobsPage {
  const now = Date.now();
  const nearby =
    filter.lat !== undefined && filter.lng !== undefined && filter.radiusKm !== undefined;
  const jobs = LOCAL_JOB_FIXTURES.filter((job) => matchesFilter(job, filter))
    .map((job) => {
      if (!nearby || job.latitude == null || job.longitude == null) return job;
      return {
        ...job,
        distanceKm: haversineKm(filter.lat!, filter.lng!, job.latitude, job.longitude),
      };
    })
    .sort((a, b) => {
      const availability =
        Number(!jobEligibility(a, now).canApply) - Number(!jobEligibility(b, now).canApply);
      if (availability) return availability;
      if (filter.sort === 'distance') {
        const gap = (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
        return gap || b.lastChangedAt.localeCompare(a.lastChangedAt);
      }
      if (filter.sort === 'ghost') return a.ghostScore - b.ghostScore;
      if (filter.sort === 'company') {
        return a.companyName.localeCompare(b.companyName) || a.title.localeCompare(b.title);
      }
      if (filter.sort === 'posted') {
        return (
          (b.postedAt ?? '').localeCompare(a.postedAt ?? '') ||
          b.firstSeenAt.localeCompare(a.firstSeenAt)
        );
      }
      if (filter.sort === 'salary') {
        return (
          (b.salaryMax ?? b.salaryMin ?? -1) - (a.salaryMax ?? a.salaryMin ?? -1) ||
          b.lastChangedAt.localeCompare(a.lastChangedAt)
        );
      }
      if (filter.sort === 'match') {
        return (
          (b.matchScore ?? -1) - (a.matchScore ?? -1) ||
          b.lastChangedAt.localeCompare(a.lastChangedAt)
        );
      }
      if (filter.sort === 'relevance') {
        const query = normalized(filter.q ?? '');
        const score = (job: JobSummary) => {
          if (!query) return 0;
          const title = normalized(job.title);
          const company = normalized(job.companyName);
          if (title === query) return 100;
          if (title.startsWith(query)) return 80;
          if (title.includes(query)) return 60;
          if (company === query) return 40;
          if (company.startsWith(query)) return 30;
          return 10;
        };
        return score(b) - score(a) || b.lastChangedAt.localeCompare(a.lastChangedAt);
      }
      return (
        b.lastChangedAt.localeCompare(a.lastChangedAt) || b.firstSeenAt.localeCompare(a.firstSeenAt)
      );
    });
  const offset = Math.max(0, filter.offset ?? 0);
  const limit = Math.max(1, filter.limit ?? 30);
  // A facet counts across every other active filter, ignoring its own.
  const facetJobs = (without: keyof JobSearchQuery) => {
    const scoped: JobSearchQuery = { ...filter };
    delete scoped[without];
    return LOCAL_JOB_FIXTURES.filter((job) => matchesFilter(job, scoped));
  };
  const sourceJobs = facetJobs('source');
  const departmentJobs = facetJobs('department');
  const workModeJobs = facetJobs('workMode');
  const employmentTypeJobs = facetJobs('employmentType');
  const seniorityJobs = facetJobs('seniority');
  const salaryCurrencyJobs = facetJobs('salaryCurrency');
  const benefitJobs = facetJobs('benefits');
  const industryJobs = facetJobs('industry');
  const companySizeJobs = facetJobs('companySize');
  const applicationChannelJobs = facetJobs('applicationChannel');
  const facets = {
    sources: uniqueSorted(sourceJobs.map(({ source }) => source)),
    departments: uniqueSorted(departmentJobs.map(({ department }) => department)),
    workModes: uniqueSorted(workModeJobs.map(jobWorkMode)),
    employmentTypes: uniqueSorted(employmentTypeJobs.map(({ employmentType }) => employmentType)),
    seniorities: uniqueSorted(seniorityJobs.map(({ seniority }) => seniority)),
    salaryCurrencies: uniqueSorted(salaryCurrencyJobs.map(({ salaryCurrency }) => salaryCurrency)),
    benefits: uniqueSorted(benefitJobs.flatMap(({ benefits }) => benefits ?? [])),
    industries: uniqueSorted(industryJobs.map(({ industry }) => industry)),
    companySizes: uniqueSorted(companySizeJobs.map(({ companySize }) => companySize)),
    applicationChannels: uniqueSorted(
      applicationChannelJobs.map(({ applicationChannel }) => applicationChannel),
    ),
    counts: {
      sources: countByValues(sourceJobs.map(({ source }) => source)),
      departments: countByValues(departmentJobs.map(({ department }) => department)),
      workModes: countByValues(workModeJobs.map(jobWorkMode)),
      employmentTypes: countByValues(
        employmentTypeJobs.map(({ employmentType }) => employmentType),
      ),
      seniorities: countByValues(seniorityJobs.map(({ seniority }) => seniority)),
      salaryCurrencies: countByValues(
        salaryCurrencyJobs.map(({ salaryCurrency }) => salaryCurrency),
      ),
      benefits: countByValues(benefitJobs.flatMap(({ benefits }) => benefits ?? [])),
      industries: countByValues(industryJobs.map(({ industry }) => industry)),
      companySizes: countByValues(companySizeJobs.map(({ companySize }) => companySize)),
      applicationChannels: countByValues(
        applicationChannelJobs.map(({ applicationChannel }) => applicationChannel),
      ),
    },
  };
  return {
    jobs: jobs.slice(offset, offset + limit),
    total: jobs.length,
    limit,
    offset,
    facets,
    preview: true,
  };
}

export function localJobDetail(id: string): JobDetail | null {
  return LOCAL_DETAILS.get(id) ?? null;
}

export const LOCAL_JOB_STATS: JobStats = {
  preview: true,
  newToday: 3,
  updatedToday: 6,
  activeTotal: LOCAL_JOB_FIXTURES.length,
  highGhost: LOCAL_JOB_FIXTURES.filter((job) => job.ghostScore >= 60).length,
};
