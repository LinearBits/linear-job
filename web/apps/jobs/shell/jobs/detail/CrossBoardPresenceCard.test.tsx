// @vitest-environment happy-dom
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { JobDetail } from '@jobs/lib/types/jobTypes';
import type { JobSourceSighting } from '@jobs/shell/jobs/data/featuresApi';
import { PayVsMarket, PostingBoards } from './CrossBoardPresenceCard';
import { JobSignalsCard } from './JobSignalsCard';

function mockJob(overrides: Partial<JobDetail> = {}): JobDetail {
  return {
    id: 'job-1',
    contentHash: 'fixture',
    description: '',
    events: [],
    ghostScore: 0,
    lastSeenAt: '2026-11-18T10:00:00Z',
    lastChangedAt: '2026-11-18T10:00:00Z',
    companyId: 'c-1',
    companyName: 'Acme Corp',
    companySlug: 'acme',
    companyLogoUrl: '',
    source: 'greenhouse',
    title: 'Senior Software Engineer',
    location: 'Remote — US',
    remote: true,
    department: 'Engineering',
    applyUrl: 'https://boards.greenhouse.io/acme/jobs/12345',
    status: 'active',
    postedAt: '2026-11-18T10:00:00Z',
    firstSeenAt: '2026-11-18T10:00:00Z',
    sources: [
      {
        source: 'greenhouse',
        sourceName: 'Greenhouse Direct',
        applyUrl: 'https://boards.greenhouse.io/acme/jobs/12345',
        isDirectAts: true,
        firstSeenAt: '2026-11-18T10:00:00Z',
        lastSeenAt: '2026-11-18T10:00:00Z',
      },
      {
        source: 'linkedin',
        sourceName: 'LinkedIn',
        applyUrl: 'https://linkedin.com/jobs/view/12345',
        isDirectAts: false,
        firstSeenAt: '2026-11-18T10:00:00Z',
        lastSeenAt: '2026-11-18T10:00:00Z',
      },
      {
        source: 'indeed',
        sourceName: 'Indeed',
        applyUrl: 'https://indeed.com/viewjob?jk=12345',
        isDirectAts: false,
        firstSeenAt: '2026-11-18T10:00:00Z',
        lastSeenAt: '2026-11-18T10:00:00Z',
      },
    ],
    salaryBenchmark: {
      p25: 160000,
      median: 185000,
      p75: 215000,
      currency: 'USD',
      sampleCount: 1420,
      verdict: 'top_percentile',
    },
    ...overrides,
  };
}

function sighting(id: number, source: string, jobStatus = 'active'): JobSourceSighting {
  return {
    id,
    canonicalJobId: 'job-1',
    sourceJobId: `s${id}`,
    source,
    companyName: 'Acme Corp',
    externalId: `x${id}`,
    applyUrl: `https://example.com/${source}/${id}`,
    jobStatus,
    firstSeenAt: '2026-11-18T10:00:00Z',
    lastSeenAt: '2026-11-18T10:00:00Z',
  };
}

function inRouter(node: ReactNode) {
  return render(<MemoryRouter>{node}</MemoryRouter>);
}

describe('PostingBoards', () => {
  it('lists every board once, the direct ATS first', () => {
    inRouter(<PostingBoards job={mockJob()} />);

    expect(screen.getByText('Boards')).toBeDefined();
    expect(screen.getByText(/Found on 3 boards/)).toBeDefined();
    const names = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(names[0]).toContain('Greenhouse Direct');
    expect(screen.getByText('LinkedIn')).toBeDefined();
    expect(screen.getByText('Indeed')).toBeDefined();
    expect(screen.getByText('Direct ATS')).toBeDefined();
    expect(screen.getByRole('link', { name: 'View on LinkedIn' }).getAttribute('href')).toBe(
      'https://linkedin.com/jobs/view/12345',
    );
  });

  it('skips the list when the role is on one board only', () => {
    const single = mockJob();
    single.sources = single.sources!.slice(0, 1);
    const { container } = inRouter(<PostingBoards job={single} />);
    expect(container.firstChild).toBeNull();
  });

  it('counts reposts on the same board once', () => {
    const job = mockJob({ sources: [] });
    const { container } = inRouter(
      <PostingBoards
        job={job}
        sightings={[sighting(1, 'remotely'), sighting(2, 'remotely'), sighting(3, 'remotely')]}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('folds sightings into the board list and marks closed ones', () => {
    const job = mockJob({ sources: [] });
    inRouter(
      <PostingBoards
        job={job}
        sightings={[sighting(1, 'greenhouse'), sighting(2, 'lever', 'closed')]}
      />,
    );
    expect(screen.getByText(/Found on 2 boards/)).toBeDefined();
    expect(screen.getByText('Closed')).toBeDefined();
  });
});

describe('PayVsMarket', () => {
  it('renders the market band and verdict when a benchmark is available', () => {
    inRouter(<PayVsMarket job={mockJob()} />);

    expect(screen.getByText('Pay vs market')).toBeDefined();
    expect(screen.getByText('Top 25% pay')).toBeDefined();
    expect(screen.getByText('1,420 similar roles')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Pay percentiles' })).toBeDefined();
  });

  it('returns null when no benchmark is present', () => {
    const bareJob = mockJob();
    delete bareJob.salaryBenchmark;
    const { container } = inRouter(<PayVsMarket job={bareJob} />);
    expect(container.firstChild).toBeNull();
  });

  it('plots the role pin, % delta vs. median, and switches pay period to Hourly', () => {
    inRouter(<PayVsMarket job={mockJob({ salaryMin: 200000, salaryMax: 220000 })} />);

    expect(screen.getByTestId('salary-benchmark-pin')).toBeTruthy();
    expect(screen.getByText('+14% vs. median')).toBeTruthy();
    expect(screen.getByText('Above median')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hourly' }));
    expect(screen.getByText(/This role offers \$101\/hr/)).toBeTruthy();
  });

  it('never calls a role top-25% when every comparable role pays the same', () => {
    inRouter(
      <PayVsMarket
        job={mockJob({
          salaryMin: 1_040_000,
          salaryMax: 1_040_000,
          salaryBenchmark: {
            p25: 1_040_000,
            median: 1_040_000,
            p75: 1_040_000,
            currency: 'USD',
            sampleCount: 5,
            verdict: 'top_percentile',
          },
        })}
      />,
    );
    expect(screen.queryByText('Top 25% pay')).toBeNull();
    expect(screen.getByText('At market rate')).toBeTruthy();
    expect(screen.queryByTestId('salary-benchmark-pin')).toBeNull();
  });

  it('falls back to country percentiles and says which share of listings the pay beats', () => {
    const job = mockJob({ salaryMin: 90_000, salaryCurrency: 'EUR' });
    delete job.salaryBenchmark;
    inRouter(
      <PayVsMarket
        job={job}
        compBenchmark={{
          country: 'Germany',
          currency: 'EUR',
          sampleSize: 10,
          min: 60_000,
          p25: 75_000,
          p50: 90_000,
          p75: 100_000,
          p90: 110_000,
          max: 120_000,
          offeredPercentile: 80,
        }}
      />,
    );
    expect(screen.getByText('10 similar roles')).toBeTruthy();
    expect(
      screen.getByText('This role’s minimum pay is at or above 80% of comparable listings.'),
    ).toBeTruthy();
  });
});

describe('JobSignalsCard', () => {
  it('combines confidence, pay, boards and visa in one card', () => {
    inRouter(
      <JobSignalsCard
        job={mockJob({ ghostScore: 20 })}
        signals={{
          jobId: 'job-1',
          ghostScore: 20,
          riskTier: 'low',
          freshnessTier: 'fresh',
          ageDays: 2,
          lastSeenHours: 3,
          hasSalary: true,
          isDirectAts: true,
          sourceCount: 3,
          repostedCount: 0,
          status: 'active',
          recommendation: 'Strong active signal — apply soon.',
          factors: [],
        }}
        sponsorship={{
          jobId: 'job-1',
          status: 'yes',
          summary: 'Visa support offered.',
          flags: [],
          usCitizenRequired: false,
          clearanceRequired: false,
          visaSupport: true,
        }}
      />,
    );
    const card = screen.getByRole('region', { name: 'Posting signals' });
    expect(card.textContent).toContain('Posting confidence');
    expect(card.textContent).toContain('80%');
    expect(card.textContent).toContain('Strong active signal — apply soon.');
    expect(card.textContent).toContain('Pay vs market');
    expect(card.textContent).toContain('Found on 3 boards');
    expect(card.textContent).toContain('Visa sponsorship');
    expect(card.textContent).toContain('Offered');
  });
});
