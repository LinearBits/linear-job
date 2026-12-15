/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listResumeMatches: vi.fn(),
  createApplication: vi.fn(),
  customizeResume: vi.fn(),
  track: vi.fn(),
  setHubActiveResume: vi.fn(),
}));

vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  listResumeMatches: api.listResumeMatches,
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
vi.mock('@/shell/auth/ProductAuthGate', () => ({
  ProductAuthGate: ({ title }: { title: string }) => <h2>{title}</h2>,
}));
vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));

import { onResumeVariantSaved } from '../data/resumeVariantSaved';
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
  match: { score, matchedSkills: ['Go'], missingSkills: ['Kubernetes'] },
});

function renderPanel(props: Partial<Parameters<typeof ResumeMatchesPanel>[0]> = {}) {
  return render(
    <MemoryRouter>
      <ResumeMatchesPanel
        resumeId="r1"
        title="Backend résumé"
        isAnonymous={false}
        canWrite
        onOpenTailored={vi.fn()}
        {...props}
      />
    </MemoryRouter>,
  );
}

describe('ResumeMatchesPanel', () => {
  beforeEach(() => {
    api.listResumeMatches.mockResolvedValue({
      resumeId: 'r1',
      scoring: 'ready',
      matches: [row('j1', 82), row('j2', 51)],
    });
  });
  afterEach(() => vi.clearAllMocks());

  it('pitches sign-in to guests instead of matching on-device drafts', () => {
    renderPanel({ isAnonymous: true });
    expect(screen.getByText('Sign in to see the roles your résumé fits')).toBeTruthy();
    expect(api.listResumeMatches).not.toHaveBeenCalled();
    expect(api.setHubActiveResume).not.toHaveBeenCalled();
  });

  it('never moves the default résumé just by showing matches', async () => {
    renderPanel();
    await screen.findByText('Backend Engineer j1');
    expect(api.setHubActiveResume).not.toHaveBeenCalled();
  });

  it('leaves the active résumé alone on a read-only résumé', async () => {
    renderPanel({ canWrite: false });
    await screen.findByText('Backend Engineer j1');
    expect(api.setHubActiveResume).not.toHaveBeenCalled();
  });

  it('ranks matches as cards with a summary, model badges and skill gaps', async () => {
    renderPanel();
    expect(await screen.findByText('Backend Engineer j1')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Backend Engineer j1' }).getAttribute('href')).toBe(
      '/jobs/search?job=j1',
    );
    expect(api.listResumeMatches).toHaveBeenCalledWith('r1', { limit: 20 });
    expect(screen.getByText('67%')).toBeTruthy(); // average fit ring
    expect(screen.getByText('Acme')).toBeTruthy(); // the best role's company
    expect(screen.getByText('82% match')).toBeTruthy(); // the best role's chip
    expect(screen.getByText('82%')).toBeTruthy(); // its card's ring
    expect(screen.getAllByText('Acme · Backend · Austin, TX').length).toBe(2);
    // ML is said once, on the summary; the cards carry the ring alone.
    expect(screen.getAllByText('ML').length).toBe(1);
    expect(screen.getAllByLabelText('Kubernetes (missing)').length).toBeGreaterThan(0);
  });

  it('saves a role to the pipeline and makes a tailored version, counting both', async () => {
    api.createApplication.mockResolvedValue({ ok: true, data: {} });
    api.customizeResume.mockResolvedValue({ ok: true, result: { variant: { id: 'v7' } } });
    const saved = vi.fn();
    const stop = onResumeVariantSaved(saved);
    const onOpenTailored = vi.fn();
    renderPanel({ onOpenTailored });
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

  it('offers a retry when the match service is down', async () => {
    api.listResumeMatches.mockResolvedValueOnce(null);
    renderPanel();
    expect(await screen.findByText('Matching is unavailable right now')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Backend Engineer j1')).toBeTruthy();
  });

  it('treats a rejected lookup as unavailable, and an empty board can be checked again', async () => {
    api.listResumeMatches.mockRejectedValueOnce(new Error('offline'));
    api.listResumeMatches.mockResolvedValueOnce({ resumeId: 'r1', scoring: 'ready', matches: [] });
    renderPanel();
    expect(await screen.findByText('Matching is unavailable right now')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('No matching roles yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Backend Engineer j1')).toBeTruthy();
  });
});
