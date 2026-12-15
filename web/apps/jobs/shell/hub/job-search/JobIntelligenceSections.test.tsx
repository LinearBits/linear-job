/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobDetail } from '@jobs/lib/types/jobTypes';
import type { JobSourceSighting } from '@jobs/shell/jobs/data/featuresApi';

const { sightingsMock, benchmarkMock, similarMock } = vi.hoisted(() => ({
  sightingsMock: vi.fn(),
  benchmarkMock: vi.fn().mockResolvedValue(null),
  similarMock: vi.fn().mockResolvedValue([]),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => ({
  listJobSourceSightings: sightingsMock,
  getJobSignals: vi.fn().mockResolvedValue(null),
  getJobSponsorship: vi.fn().mockResolvedValue(null),
  listSimilarJobs: similarMock,
  getCompBenchmark: benchmarkMock,
  runJobSkillGap: vi.fn(),
  upsertJobBookmark: vi.fn(),
  deleteJobBookmark: vi.fn(),
  upsertCompanyWatch: vi.fn(),
  deleteCompanyWatch: vi.fn(),
  upsertJobMute: vi.fn(),
}));

import { MemoryRouter } from 'react-router-dom';
import { JobSignalsCard } from '@jobs/shell/jobs/detail';
import { JobIntelligenceSections } from './JobIntelligenceSections';
import { useJobIntelligence } from './useJobIntelligence';

/** The dialog's rail: the evidence hook feeding the signals card. */
function Rail({ job }: { job: JobDetail }) {
  const intel = useJobIntelligence(job);
  return (
    <MemoryRouter>
      <JobSignalsCard
        job={job}
        signals={intel.signals}
        sponsorship={intel.sponsorship}
        sightings={intel.sightings}
        compBenchmark={intel.compBenchmark}
      />
    </MemoryRouter>
  );
}

afterEach(cleanup);

function detail(id: string): JobDetail {
  return {
    id,
    companyId: `c-${id}`,
    companyName: 'Acme',
    companySlug: 'acme',
    companyLogoUrl: '',
    source: 'greenhouse',
    title: `Role ${id}`,
    location: 'Berlin',
    remote: false,
    department: 'Engineering',
    applyUrl: `https://example.com/${id}`,
    status: 'active',
    ghostScore: 10,
    firstSeenAt: '2026-11-01T00:00:00Z',
    lastSeenAt: '2026-11-10T00:00:00Z',
    lastChangedAt: '2026-11-10T00:00:00Z',
    contentHash: 'h',
    description: '',
    events: [],
  };
}

function sighting(id: number, source: string, applyUrl: string): JobSourceSighting {
  return {
    id,
    canonicalJobId: 'j1',
    sourceJobId: `s${id}`,
    source,
    companyName: 'Acme',
    externalId: `x${id}`,
    applyUrl,
    jobStatus: 'active',
    firstSeenAt: '2026-11-01T00:00:00Z',
    lastSeenAt: '2026-11-10T00:00:00Z',
  };
}

describe('JobIntelligenceSections', () => {
  it('shows available evidence while another request is pending and compares minimum pay by country', async () => {
    sightingsMock.mockReturnValueOnce(new Promise(() => {}));
    benchmarkMock.mockResolvedValueOnce({
      country: 'Germany',
      currency: 'EUR',
      sampleSize: 10,
      p25: 75_000,
      p50: 90_000,
      p75: 100_000,
      p90: 110_000,
      offeredPercentile: 80,
    });
    render(
      <Rail
        job={{ ...detail('j1'), country: 'Germany', salaryCurrency: 'EUR', salaryMin: 105_000 }}
      />,
    );

    expect(
      await screen.findByText('This role’s minimum pay is at or above 80% of comparable listings.'),
    ).toBeTruthy();
    expect(benchmarkMock).toHaveBeenLastCalledWith(
      {
        country: 'Germany',
        currency: 'EUR',
        offered: 105_000,
      },
      expect.any(AbortSignal),
    );
  });

  it('links only safe sightings and clears them when the next role cannot load its own', async () => {
    sightingsMock.mockResolvedValueOnce({
      canonicalJobId: 'j1',
      sources: [
        sighting(1, 'greenhouse', 'https://boards.example/j1'),
        sighting(2, 'lever', 'javascript:alert(1)'),
      ],
    });
    const { rerender } = render(<Rail job={detail('j1')} />);

    expect(await screen.findByText('Found on 2 boards')).toBeTruthy();
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('https://boards.example/j1');

    sightingsMock.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      rerender(<Rail job={detail('j2')} />);
    });
    await waitFor(() => expect(screen.queryByText('Found on 2 boards')).toBeNull());
  });

  it('lists similar roles without the role itself or its reposts', async () => {
    sightingsMock.mockResolvedValueOnce(null);
    const similar = (id: string, title: string, companyName = 'Acme') => ({
      id,
      companyId: 'c',
      companyName,
      companySlug: 'acme',
      companyAtsProvider: '',
      title,
      location: 'Berlin',
      remote: false,
      department: '',
      roleCategory: 'backend',
      seniority: '',
      applyUrl: '',
      ghostScore: 0,
      skills: [],
      firstSeenAt: '2026-11-01T00:00:00Z',
    });
    similarMock.mockResolvedValueOnce([
      similar('j1', 'Role j1'),
      similar('j9', 'Role j1'),
      similar('k1', 'Platform Engineer'),
      similar('k2', 'Platform Engineer'),
      similar('k3', 'Platform Engineer', 'Globex'),
    ]);
    const onSelectJob = vi.fn();
    render(
      <JobIntelligenceSections
        job={detail('j1')}
        activeResumeId={null}
        signedIn={false}
        onSelectJob={onSelectJob}
      />,
    );

    expect(await screen.findByText('Similar roles')).toBeTruthy();
    const options = screen.getAllByRole('button');
    expect(options.map((option) => option.getAttribute('title'))).toEqual([
      'Platform Engineer · Acme',
      'Platform Engineer · Globex',
    ]);
  });

  it('aborts all in-flight intelligence fetches when switching jobs (F070)', async () => {
    const signals: AbortSignal[] = [];
    sightingsMock.mockResolvedValue(null);
    sightingsMock.mockImplementationOnce((_id: string, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      return new Promise(() => {});
    });
    similarMock.mockResolvedValue([]);
    similarMock.mockImplementationOnce((_id: string, _limit: number, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      return new Promise(() => {});
    });
    benchmarkMock.mockResolvedValue(null);
    benchmarkMock.mockImplementationOnce((_params: unknown, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      return new Promise(() => {});
    });

    const { rerender } = render(<Rail job={detail('j-fast-1')} />);
    expect(signals.length).toBe(3);
    expect(signals.every((s) => !s.aborted)).toBe(true);

    await act(async () => {
      rerender(<Rail job={detail('j-fast-2')} />);
    });
    expect(signals.every((s) => s.aborted)).toBe(true);
  });
});
