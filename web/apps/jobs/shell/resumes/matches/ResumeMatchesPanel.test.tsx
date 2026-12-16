/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  request: vi.fn(),
  createApplication: vi.fn(),
  customizeResume: vi.fn(),
  track: vi.fn(),
  setHubActiveResume: vi.fn(),
}));

vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/platformClient')>()),
  platformFetchResult: api.request,
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  createApplication: api.createApplication,
}));
vi.mock('../data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/resumesApi')>()),
  customizeResume: api.customizeResume,
}));
vi.mock('@/lib/analytics/track', () => ({ track: api.track }));
vi.mock('@jobs/shell/hub/resume-lab/hubActiveResumeStore', () => ({
  setHubActiveResume: api.setHubActiveResume,
}));
vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));

import { onResumeVariantSaved } from '../data/resumeVariantSaved';
import { useResumeMatches } from './useResumeMatches';
import { ResumeMatchesPanel } from './ResumeMatchesPanel';

const row = (id: string, score: number) => ({
  job: {
    id,
    title: `Backend Engineer ${id}`,
    companyName: 'Acme',
    roleCategory: 'backend',
    location: 'Austin, TX',
    remote: false,
  },
  match: {
    score,
    scorerVersion: 'llm-v1',
    summary: 'Experience building Go APIs.',
    matchedSkills: ['Go'],
    missingSkills: ['Kubernetes'],
  },
});

type PanelProps = Partial<Parameters<typeof ResumeMatchesPanel>[0]>;

function Harness(props: PanelProps) {
  const matches = useResumeMatches(props.isAnonymous ? null : 'r1', 'v1', false);
  return (
    <MemoryRouter>
      <ResumeMatchesPanel
        resumeId="r1"
        skills={[]}
        title="Backend résumé"
        isAnonymous={false}
        canWrite
        matches={matches}
        onConnectAi={vi.fn()}
        onSave={vi.fn()}
        onOpenTailored={vi.fn()}
        {...props}
      />
    </MemoryRouter>
  );
}

function renderPanel(props: PanelProps = {}) {
  return render(<Harness {...props} />);
}

const rank = () => fireEvent.click(screen.getByRole('button', { name: 'Rank jobs with LLM' }));

const ready = {
  ok: true,
  status: 200,
  data: { resumeId: 'r1', scoring: 'ready', matches: [row('j1', 82), row('j2', 51)] },
};

describe('ResumeMatchesPanel', () => {
  beforeEach(() => {
    api.request.mockResolvedValue(ready);
  });
  afterEach(() => vi.clearAllMocks());

  it('keeps on-device drafts private', () => {
    renderPanel({
      isAnonymous: true,
      skills: [
        { name: 'Go', weight: 4, tags: [], category: '' },
        { name: 'React', weight: 5, tags: [], category: '' },
        { name: ' Go ', weight: 1, tags: [], category: '' },
      ],
    });
    expect(
      screen.getByRole('link', { name: 'Browse jobs with these skills' }).getAttribute('href'),
    ).toContain('skills=react%2Cgo');
    expect(screen.getByRole('link', { name: 'Go' }).getAttribute('href')).toContain('skills=go');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(api.request).not.toHaveBeenCalled();
    expect(api.setHubActiveResume).not.toHaveBeenCalled();
  });

  it('waits for an explicit request and keeps the default résumé unchanged', async () => {
    renderPanel();
    expect(api.request).not.toHaveBeenCalled();
    rank();
    await screen.findByText('Backend Engineer j1');
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(api.request).toHaveBeenCalledWith(
      '/api/jobs/resumes/r1/matches',
      expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }),
    );
    expect(api.setHubActiveResume).not.toHaveBeenCalled();
  });

  it('shows the LLM reasons, fit and skill gaps for the shortlisted jobs', async () => {
    renderPanel();
    rank();
    expect(await screen.findByText('Backend Engineer j1')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Backend Engineer j1' }).getAttribute('href')).toBe(
      '/jobs/search?job=j1',
    );
    expect(screen.getByText('67%')).toBeTruthy(); // average fit ring
    expect(screen.getByText('Acme')).toBeTruthy(); // the best role's company
    expect(screen.getByText('82% match')).toBeTruthy(); // the best role's chip
    expect(screen.getByText('82%')).toBeTruthy(); // its card's ring
    expect(screen.getAllByText('Acme · Backend · Austin, TX').length).toBe(2);
    expect(screen.getByText('Average fit')).toBeTruthy();
    expect(screen.getByText('Your LLM reviewed 2 recent openings')).toBeTruthy();
    expect(screen.getByText('Strong 65%+')).toBeTruthy();
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.getAllByText('Experience building Go APIs.')).toHaveLength(2);
    expect(screen.queryByText('ML')).toBeNull();
    expect(screen.getAllByLabelText('Kubernetes (missing)').length).toBeGreaterThan(0);
  });

  it('saves a role to the pipeline and makes a tailored version, counting both', async () => {
    api.createApplication.mockResolvedValue({ ok: true, data: {} });
    api.customizeResume.mockResolvedValue({ ok: true, result: { variant: { id: 'v7' } } });
    const saved = vi.fn();
    const stop = onResumeVariantSaved(saved);
    const onOpenTailored = vi.fn();
    renderPanel({ onOpenTailored });
    rank();
    await screen.findByText('Backend Engineer j1');

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Save to tracker' })[0]!);
    });
    expect(api.createApplication).toHaveBeenCalledWith('j1');
    expect(screen.getByText('In tracker')).toBeTruthy();
    expect(api.track).toHaveBeenCalledWith('jobs_job_save', { signed_in: 'yes' });

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Tailor' })[0]!);
    });
    expect(api.customizeResume).toHaveBeenCalledWith(
      'r1',
      expect.objectContaining({ jobId: 'j1', save: true }),
    );
    expect(api.track).toHaveBeenCalledWith('jobs_resume_tailor', { signed_in: 'yes' });
    // The studio's Tailor panel lists the new version without a reload.
    expect(saved).toHaveBeenCalledWith('r1', { id: 'v7' });
    stop();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpenTailored).toHaveBeenCalledWith('r1');
  });

  it('offers provider setup, then ranks on retry', async () => {
    api.request.mockResolvedValueOnce({ ok: false, status: 412, error: 'missing' });
    const onConnectAi = vi.fn();
    renderPanel({ onConnectAi });
    rank();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect provider' }));
    expect(onConnectAi).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Backend Engineer j1')).toBeTruthy();
  });

  it('never ranks on a failed save or while a newer edit is pending', async () => {
    const onSave = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const matches = { phase: 'dirty' as const, rows: [], rank: vi.fn() };
    renderPanel({ matches, onSave });
    const action = screen.getByRole('button', { name: 'Save and rank jobs' });
    await act(async () => fireEvent.click(action));
    await act(async () => fireEvent.click(action));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(api.request).not.toHaveBeenCalled();
    expect(matches.rank).not.toHaveBeenCalled();
  });

  it('ranks once with the newly saved version, after saving succeeds', async () => {
    let done!: (ok: boolean) => void;
    const onSave = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          done = resolve;
        }),
    );
    const dirty = { phase: 'dirty' as const, rows: [], rank: vi.fn() };
    const { rerender } = renderPanel({ matches: dirty, onSave });
    fireEvent.click(screen.getByRole('button', { name: 'Save and rank jobs' }));
    expect((screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(api.request).not.toHaveBeenCalled();
    rerender(<Harness onSave={onSave} />);
    await act(async () => done(true));
    expect(await screen.findByText('Backend Engineer j1')).toBeTruthy();
    expect(api.request).toHaveBeenCalledOnce();
    expect(dirty.rank).not.toHaveBeenCalled();
  });

  it('retains saved matches through a refresh failure but clears them on access loss', async () => {
    renderPanel();
    rank();
    await screen.findByText('Backend Engineer j1');
    let done!: (result: unknown) => void;
    api.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = resolve;
        }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check for new jobs' }));
    expect(screen.getByText('Backend Engineer j1')).toBeTruthy();
    await act(async () => done({ ok: false, status: 503 }));
    expect(screen.getByRole('alert').textContent).toContain('Showing your last matches');
    expect(screen.getByText('Backend Engineer j1')).toBeTruthy();
    api.request.mockResolvedValueOnce({ ok: false, status: 403 });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Ranking unavailable');
    expect(screen.queryByText('Backend Engineer j1')).toBeNull();
  });

  it('rejects board scores and allows retry after a network failure', async () => {
    const legacy = row('j1', 55);
    legacy.match.scorerVersion = 'hybrid';
    api.request
      .mockResolvedValueOnce({ ...ready, data: { ...ready.data, matches: [legacy] } })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...ready, data: { ...ready.data, matches: [] } });
    renderPanel();
    rank();
    await screen.findByText('Ranking unavailable');
    expect(screen.queryByText('Backend Engineer j1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No recent openings')).toBeTruthy();
  });

  it('blocks duplicate submissions and drops stale or local results', async () => {
    let respond!: (result: unknown) => void;
    api.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      ({ id, version }) => useResumeMatches(id, version, false),
      { initialProps: { id: 'r1', version: 'v1' } },
    );
    act(() => {
      result.current.rank();
      result.current.rank();
    });
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe('loading');
    const signal = api.request.mock.calls[0]![1].signal;
    rerender({ id: 'r1', version: 'v2' });
    expect(signal.aborted).toBe(true);
    await act(async () => respond(ready));
    expect(result.current.phase).toBe('idle');
    await act(async () => result.current.rank());
    expect(result.current.rows).toHaveLength(2);
    rerender({ id: 'local-r2', version: 'v1' });
    await act(async () => result.current.rank());
    expect(result.current.rows).toEqual([]);
    expect(api.request).toHaveBeenCalledTimes(2);
  });

  it('surfaces score breakdown details on Studio match cards', async () => {
    const detailed = row('j1', 84);
    Object.assign(detailed.match, { vectorScore: 88, lexiconScore: 79, roleScore: 75 });
    api.request.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { resumeId: 'r1', scoring: 'ready', matches: [detailed] },
    });
    renderPanel();
    rank();
    const summary = await screen.findByTestId('match-breakdown-summary');
    expect(summary.textContent).toContain('1 skill matched (Go)');
    expect(summary.textContent).toContain('Role alignment 75%');
  });
});
