// @vitest-environment happy-dom
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { JobDetail } from '@jobs/lib/types/jobTypes';
import type { JobSourceSighting } from '@jobs/shell/jobs/data/featuresApi';
import { PostingBoards } from './CrossBoardPresenceCard';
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

describe('JobSignalsCard', () => {
  it('combines confidence and boards in one card', () => {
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
      />,
    );
    const card = screen.getByRole('region', { name: 'Posting signals' });
    expect(card.textContent).toContain('Posting confidence');
    expect(card.textContent).toContain('80%');
    expect(card.textContent).toContain('Strong active signal — apply soon.');
    expect(card.textContent).toContain('Found on 3 boards');
  });
});
