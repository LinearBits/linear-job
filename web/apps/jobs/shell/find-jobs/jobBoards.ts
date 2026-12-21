/** Job boards the Job Companion reads, with the search URL each one takes. */
export interface JobBoard {
  id: string;
  name: string;
  url: (role: string, place: string) => string;
}

function withParams(base: string, params: Record<string, string>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

export const JOB_BOARDS: readonly JobBoard[] = [
  {
    id: 'linkedin',
    name: 'LinkedIn',
    url: (role, place) =>
      withParams('https://www.linkedin.com/jobs/search/', { keywords: role, location: place }),
  },
  {
    id: 'indeed',
    name: 'Indeed',
    url: (role, place) => withParams('https://www.indeed.com/jobs', { q: role, l: place }),
  },
  {
    id: 'glassdoor',
    name: 'Glassdoor',
    url: (role, place) =>
      withParams('https://www.glassdoor.com/Job/jobs.htm', {
        'sc.keyword': [role, place].filter(Boolean).join(' '),
      }),
  },
  {
    id: 'ziprecruiter',
    name: 'ZipRecruiter',
    url: (role, place) =>
      withParams('https://www.ziprecruiter.com/jobs-search', { search: role, location: place }),
  },
  {
    id: 'google',
    name: 'Google Jobs',
    url: (role, place) =>
      withParams('https://www.google.com/search', {
        q: [role || 'software', 'jobs', place].filter(Boolean).join(' '),
        udm: '8',
      }),
  },
  {
    id: 'dice',
    name: 'Dice',
    url: (role, place) => withParams('https://www.dice.com/jobs', { q: role, location: place }),
  },
  {
    id: 'builtin',
    name: 'Built In',
    url: (role) => withParams('https://builtin.com/jobs', { search: role }),
  },
  {
    id: 'wellfound',
    name: 'Wellfound',
    url: () => 'https://wellfound.com/jobs',
  },
];
