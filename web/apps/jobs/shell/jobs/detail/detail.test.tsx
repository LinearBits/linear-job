// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));

import type { JobDetail, JobEvent, JobRequirementVerdict } from '@jobs/lib/types/jobTypes';
import { setLiveTechSkills } from '@/content/techSkillsLive';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { JobFactsRail, resolveCompensation, resolveCompProvenance } from './JobFactsRail';
import { JobLifeTimeline } from './JobLifeTimeline';
import { JobSectionList } from './JobSectionList';
import { PostingConfidence } from './PostingConfidenceCard';
import { RequirementChecklist } from './RequirementChecklist';
import { hasStructuredContent, resolveJobIntel } from './jobIntel';

const runtime = createTestRuntime();
afterEach(() => {
  setLiveTechSkills(null, runtime);
});

const POSTING = `Ashby is hiring a Solutions Engineer to join the Customer Engineering team, working remotely. You'll work primarily with TypeScript, Go, PostgreSQL and AWS on systems used by millions.

What you'll do:
- Design, build, and operate resilient backend services end to end
- Own critical APIs from schema through rollout and on-call

What we're looking for:
- 5+ years building and scaling distributed systems
- Strong background in PostgreSQL and event-driven architectures

Nice to have:
- Familiarity with Kubernetes
`;

function job(overrides: Partial<JobDetail> = {}): JobDetail {
  return {
    id: 'job-1',
    companyId: 'c-1',
    companyName: 'Ashby',
    companySlug: 'ashby',
    companyLogoUrl: '',
    source: 'ashby',
    title: 'Solutions Engineer',
    location: 'Remote — US',
    remote: true,
    department: 'Customer Engineering',
    applyUrl: 'https://example.com/apply',
    status: 'active',
    ghostScore: 18,
    firstSeenAt: '2026-07-27T00:00:00Z',
    lastSeenAt: '2026-07-28T00:00:00Z',
    lastChangedAt: '2026-07-28T00:00:00Z',
    contentHash: 'hash',
    description: POSTING,
    events: [],
    ...overrides,
  };
}

describe('resolveJobIntel', () => {
  it('parses a real posting into sections and unions server skills with text hits', () => {
    const intel = resolveJobIntel(job({ skills: ['go', 'postgresql'] }));
    expect(intel).not.toBeNull();
    expect(intel!.sparse).toBe(false);
    expect(intel!.responsibilities.length).toBeGreaterThan(0);
    expect(intel!.requirements.length).toBeGreaterThan(0);
    expect(intel!.niceToHave.length).toBeGreaterThan(0);
    // Server tokens stay, and client lexicon adds skills found in the posting body.
    expect(intel!.skills.map((s) => s.toLowerCase())).toEqual(
      expect.arrayContaining(['go', 'postgresql', 'typescript', 'aws']),
    );
    expect(intel!.skillsSource).toBe('server+client');
  });

  it('falls back to text-extracted skills when the row has none', () => {
    const intel = resolveJobIntel(job());
    expect(intel!.skills).toContain('TypeScript');
    expect(intel!.skillsSource).toBe('client');
  });

  it('keeps server-only provenance when text adds nothing new', () => {
    const intel = resolveJobIntel(
      job({
        title: 'Warehouse Associate',
        description: 'Move boxes in a warehouse. No software required.',
        skills: ['salesforce'],
      }),
    );
    expect(intel!.skills.map((s) => s.toLowerCase())).toContain('salesforce');
    expect(intel!.skillsSource).toBe('server');
  });

  it('unions encyclopedia-only catalog hits into the stack', () => {
    setLiveTechSkills(
      {
        skills: [
          {
            id: 'pinecone',
            name: 'Pinecone',
            lexiconName: 'Pinecone',
            kind: 'tool',
            categoryIds: [],
            aliases: ['pinecone db'],
            summary: 'Vector database',
          },
        ],
        categories: [],
      },
      runtime,
    );
    const intel = resolveJobIntel(
      job({
        title: 'ML Engineer',
        description: `${'x'.repeat(420)} Experience with Pinecone db required.`,
        skills: ['java'],
      }),
      runtime,
    );
    expect(intel!.skills.map((s) => s.toLowerCase())).toEqual(
      expect.arrayContaining(['java', 'pinecone']),
    );
    expect(intel!.skillsSource).toBe('server+client');
  });

  it('marks aggregator stubs sparse so they are not rendered as fake structure', () => {
    // Short postings parse into a one-line summary and a bullet or two, which
    // reads worse than the original text.
    const intel = resolveJobIntel(job({ description: 'Backend engineer wanted. Apply now.' }));
    expect(intel!.sparse).toBe(true);
    expect(hasStructuredContent(intel)).toBe(false);
  });

  it('reports structured content only when the posting is rich enough', () => {
    const intel = resolveJobIntel(job());
    expect(hasStructuredContent(intel)).toBe(true);
  });

  it('returns null without a job', () => {
    expect(resolveJobIntel(null)).toBeNull();
  });
});

describe('JobSectionList', () => {
  it('renders headed sections rather than a raw dump', () => {
    const intel = resolveJobIntel(job())!;
    render(
      <JobSectionList
        summary={intel.summary}
        responsibilities={intel.responsibilities}
        requirements={intel.requirements}
        niceToHave={intel.niceToHave}
        rawFallback={POSTING}
      />,
    );
    expect(screen.getByRole('heading', { name: /What you.ll do/i })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /What they.re looking for/i })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Nice to have/i })).toBeTruthy();
    expect(screen.getByText(/Design, build, and operate/i)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Description/i })).toBeNull();
  });

  it('highlights skill mentions when highlightSkills is enabled', () => {
    const { container } = render(
      <JobSectionList
        responsibilities={[]}
        requirements={['Strong background in PostgreSQL and Kubernetes']}
        niceToHave={[]}
        highlightSkills
      />,
    );
    const keys = Array.from(container.querySelectorAll('[data-entity="skill"]')).map((el) =>
      el.getAttribute('data-entity-key'),
    );
    expect(keys).toEqual(expect.arrayContaining(['PostgreSQL', 'Kubernetes']));
  });

  it('shows the raw description only when nothing parsed', () => {
    render(
      <JobSectionList
        responsibilities={[]}
        requirements={[]}
        niceToHave={[]}
        rawFallback="Just some unstructured prose."
      />,
    );
    expect(screen.getByText('Description')).toBeTruthy();
    expect(screen.getByText('Just some unstructured prose.')).toBeTruthy();
  });

  it('renders nothing when there is neither structure nor a fallback', () => {
    const { container } = render(
      <JobSectionList responsibilities={[]} requirements={[]} niceToHave={[]} />,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe('RequirementChecklist', () => {
  const verdicts: JobRequirementVerdict[] = [
    {
      label: 'PostgreSQL',
      kind: 'skill',
      required: true,
      covered: true,
      basis: 'literal',
      evidence: 'postgresql',
    },
    { label: 'Kubernetes', kind: 'skill', required: false, covered: false, basis: 'literal' },
    {
      label: '5+ years of experience',
      kind: 'experience',
      required: true,
      covered: false,
      basis: 'unevaluable',
    },
  ];

  it('counts only evaluable requirements', () => {
    render(<RequirementChecklist verdicts={verdicts} />);
    // The unevaluable row is excluded from both numerator and denominator —
    // counting it as a gap would be a claim the data cannot support.
    expect(screen.getByText('1 of 2 evidenced')).toBeTruthy();
  });

  it('explains why an unevaluable requirement has no verdict', () => {
    render(<RequirementChecklist verdicts={verdicts} />);
    expect(screen.getByText(/can.t be checked from a r/i)).toBeTruthy();
  });

  it('names the evidence behind a covered requirement', () => {
    render(<RequirementChecklist verdicts={verdicts} />);
    expect(screen.getByText('postgresql')).toBeTruthy();
  });

  it('renders nothing when there are no requirements', () => {
    const { container } = render(<RequirementChecklist verdicts={[]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('resolveCompensation', () => {
  it('formats a range with midpoint and never invents pay when absent', () => {
    expect(resolveCompensation(job())).toBeNull();

    const range = resolveCompensation(
      job({ salaryMin: 100_000, salaryMax: 110_000, salaryCurrency: 'USD' }),
    );
    expect(range?.headline).toBe('$100K–$110K');
    expect(range?.mid).toBe(105_000);
    expect(range?.hasRange).toBe(true);

    const floor = resolveCompensation(job({ salaryMin: 120_000, salaryCurrency: 'USD' }));
    expect(floor?.headline).toBe('$120K+');
    expect(floor?.hasRange).toBe(false);
  });
});

describe('resolveCompProvenance', () => {
  it('keeps employer-stated and candidate-reported visually distinct', () => {
    expect(resolveCompProvenance('posting').short).toBe('Employer stated');
    expect(resolveCompProvenance('extension').tone).toBe('candidate');
  });
});

describe('JobFactsRail', () => {
  it('renders compensation as a provenance-backed hero, not a flat chip', () => {
    const { container } = render(
      <JobFactsRail
        job={job({
          salaryMin: 100_000,
          salaryMax: 110_000,
          salaryCurrency: 'USD',
          compSource: 'posting',
          workMode: 'remote',
        })}
        skills={['go', 'typescript']}
      />,
    );

    expect(screen.getByText('Compensation')).toBeTruthy();
    expect(screen.getByText('$100K–$110K')).toBeTruthy();
    expect(screen.getByText('/ yr')).toBeTruthy();
    expect(screen.getByText('Employer stated')).toBeTruthy();
    expect(screen.queryByText(/disclosed pay, not an estimate/i)).toBeNull();
    expect(screen.getByLabelText(/Employer stated\. Pulled from the employer/i)).toBeTruthy();
    expect(screen.getByText(/Mid \$105K/i)).toBeTruthy();
    const stackKeys = Array.from(container.querySelectorAll('[data-entity="skill"]')).map((el) =>
      el.getAttribute('data-entity-key'),
    );
    expect(stackKeys).toEqual(expect.arrayContaining(['go', 'typescript']));
  });

  it('renders nothing when there are no facts, skills, or pay', () => {
    const { container } = render(
      <JobFactsRail
        job={job({ remote: false, location: 'United States', department: '' })}
        skills={[]}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('expands a long stack from the "+N more" control', () => {
    const skills = Array.from({ length: 30 }, (_, index) => `skill-${index}`);
    const { container } = render(<JobFactsRail job={job()} skills={skills} />);
    const count = () => container.querySelectorAll('[data-entity="skill"]').length;
    expect(count()).toBe(24);
    const more = screen.getByRole('button', { name: '+6 more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(count()).toBe(30);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(count()).toBe(24);
  });

  it('renders benefits, department, team size, and multi-location places in Key facts', () => {
    render(
      <JobFactsRail
        job={job({
          department: 'Platform Engineering',
          companySize: '50-200',
          benefits: ['Health care', 'Remote budget'],
          location: 'Austin, TX; London, UK',
        })}
        skills={[]}
      />,
    );
    expect(screen.getByText('Platform Engineering')).toBeTruthy();
    expect(screen.getByText('50–200 people')).toBeTruthy();
    expect(screen.getByText('Health care')).toBeTruthy();
    expect(screen.getByText('Austin, TX')).toBeTruthy();
    expect(screen.getByText('London')).toBeTruthy();
  });

  it('labels server work mode, level, and employment values cleanly', () => {
    render(
      <JobFactsRail
        job={job({ workMode: 'on_site', seniority: 'mid', employmentType: 'full_time' })}
        skills={[]}
      />,
    );
    expect(screen.getByText('On-site')).toBeTruthy();
    expect(screen.getByText('Mid-level')).toBeTruthy();
    expect(screen.getByText('Full-time')).toBeTruthy();
  });
});

describe('JobSectionList', () => {
  it('allows expanding the full posting text alongside structured sections', () => {
    render(
      <JobSectionList
        responsibilities={['Build APIs']}
        requirements={[]}
        niceToHave={[]}
        rawFallback="Full detailed legal and benefits section that would otherwise be hidden."
      />,
    );
    const toggle = screen.getByRole('button', { name: /View full posting text/i });
    expect(screen.queryByText(/Full detailed legal/i)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText(/Full detailed legal and benefits section/i)).toBeTruthy();
  });

  it('renders repeated bullets without collapsing them', () => {
    render(
      <JobSectionList
        responsibilities={['Ship features', 'Ship features']}
        requirements={[]}
        niceToHave={[]}
      />,
    );
    expect(screen.getAllByText('Ship features')).toHaveLength(2);
  });
});

describe('PostingConfidence', () => {
  it('reads the posting age in days, and "today" for a fresh one', () => {
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    const base = {
      ghostScore: 10,
      firstSeenAt: at(0),
      lastSeenAt: at(0),
      lastChangedAt: at(0),
      remote: true,
    };
    const first = render(<PostingConfidence job={{ ...base, postedAt: at(0) }} />);
    expect(screen.getByText(/Posted today\./)).toBeTruthy();
    first.unmount();
    render(<PostingConfidence job={{ ...base, postedAt: at(1.2) }} />);
    expect(screen.getByText(/Posted 1 day ago\./)).toBeTruthy();
  });

  it('keeps the lifecycle dates and score factors in the details popover', () => {
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    render(
      <PostingConfidence
        job={{
          ghostScore: 40,
          firstSeenAt: at(30),
          lastSeenAt: at(1),
          lastChangedAt: at(20),
          postedAt: at(30),
          remote: false,
        }}
        signals={{
          freshnessTier: 'aging',
          recommendation: 'Apply soon or skip.',
          factors: [{ key: 'age', label: 'Older posting', detail: '30 days', impact: 10 }],
        }}
      />,
    );
    expect(screen.getByText('60%')).toBeTruthy();
    expect(screen.getByText(/Apply soon or skip\./)).toBeTruthy();
    expect(screen.queryByText('Older posting')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Posting details' }));
    expect(screen.getByText('Older posting')).toBeTruthy();
    expect(screen.getByText('First seen')).toBeTruthy();
    expect(screen.getAllByText(/30 days/).length).toBeGreaterThan(0);
  });
});

describe('JobLifeTimeline', () => {
  it('names an event kind it has no label for instead of printing the raw key', () => {
    const fromNewerServer: string = 'salary_changed';
    render(
      <JobLifeTimeline
        events={[
          {
            id: 0,
            jobId: 'job-1',
            kind: 'new' as JobEvent['kind'],
            occurredAt: '2026-07-20T00:00:00Z',
          },
          {
            id: 1,
            jobId: 'job-1',
            kind: fromNewerServer as JobEvent['kind'],
            occurredAt: '2026-07-28T00:00:00Z',
          },
        ]}
      />,
    );
    expect(screen.getByText('Salary changed')).toBeTruthy();
  });

  it('stays out of the way for a lone "new" event (the facts rail has the posted date)', () => {
    const { container } = render(
      <JobLifeTimeline
        events={[
          {
            id: 0,
            jobId: 'job-1',
            kind: 'new' as JobEvent['kind'],
            occurredAt: '2026-07-20T00:00:00Z',
          },
        ]}
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});
