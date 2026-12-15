/** @vitest-environment happy-dom */
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import type { ResumeJobMatchRow, ResumeMatchesPage } from '@jobs/shell/jobs/data/jobsApi';

const mockListMatches = vi.hoisted(() => vi.fn());
const mockMatchCount = vi.hoisted(() => vi.fn());

vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>();
  return {
    ...original,
    listResumeMatches: mockListMatches,
    getMatchCount: mockMatchCount,
  };
});

import { ResumeMatchesButton } from './ResumeMatchesButton';

function mapping(): ResumeMapping {
  return {
    contact: { name: 'A', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [
      { name: 'React', category: '', tags: [], weight: 5 },
      { name: 'Go', category: '', tags: [], weight: 4 },
    ],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  };
}

function row(id: string, title: string, score: number): ResumeJobMatchRow {
  return {
    job: { id, title, companyName: 'Acme' },
    match: { score, matchedSkills: ['react'], missingSkills: [] },
  } as unknown as ResumeJobMatchRow;
}

function readyPage(rows: ResumeJobMatchRow[]): ResumeMatchesPage {
  return { resumeId: 'r1', scoring: 'ready', matches: rows } as ResumeMatchesPage;
}

function renderButton(resumeId: string) {
  return render(
    <MemoryRouter>
      <ResumeMatchesButton resumeId={resumeId} mapping={mapping()} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockListMatches.mockResolvedValue(null);
  mockMatchCount.mockResolvedValue(null);
});

describe('ResumeMatchesButton', () => {
  it('shows count and best score once matches are ready', async () => {
    mockListMatches.mockResolvedValue(
      readyPage([row('j1', 'Backend Dev', 87), row('j2', 'API Eng', 55)]),
    );
    mockMatchCount.mockResolvedValue({ resumeId: 'r1', minScore: 40, count: 12 });

    renderButton('r1');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /12 matching jobs · best 87%/ })).toBeTruthy(),
    );

    fireEvent.click(screen.getByRole('button', { name: /12 matching jobs/ }));
    const dialog = screen.getByRole('dialog', { name: 'Jobs matching this résumé' });
    expect(dialog.textContent).toContain('Backend Dev');
    expect(dialog.textContent).toContain('87%');
    expect(dialog.textContent).toContain('Excellent fit');
    expect(dialog.textContent).toContain('Open the board at 40%+');
  });

  it('hands the full list to the editor’s Matches panel from See all matches', async () => {
    mockListMatches.mockResolvedValue(readyPage([row('j1', 'Backend Dev', 87)]));
    mockMatchCount.mockResolvedValue({ resumeId: 'r1', minScore: 40, count: 1 });
    const onShowAll = vi.fn();
    render(
      <MemoryRouter>
        <ResumeMatchesButton resumeId="r1" mapping={mapping()} onShowAll={onShowAll} />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /1 matching job · best 87%/ }));
    // Real links, so the studio's unsaved-changes guard asks before leaving.
    expect(screen.getByRole('link', { name: /Backend Dev/ }).getAttribute('href')).toBe(
      '/jobs/search?job=j1',
    );
    expect(screen.getByRole('link', { name: /Open the board at 40%\+/ }).getAttribute('href')).toBe(
      '/jobs/search?matchFloor=40',
    );

    fireEvent.click(screen.getByRole('button', { name: /See all matches/ }));

    expect(onShowAll).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: 'Jobs matching this résumé' })).toBeNull();
  });

  it('makes zero server calls for guest resumes and offers a skills CTA', () => {
    renderButton('local-abc');
    expect(mockListMatches).not.toHaveBeenCalled();
    expect(mockMatchCount).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Browse matching jobs/ }));
    const dialog = screen.getByRole('dialog', { name: 'Jobs matching this résumé' });
    expect(dialog.textContent).toContain('React');
    expect(dialog.textContent).toContain('Sign in to score this résumé');
  });

  it('shows the pending state while scoring runs', async () => {
    mockListMatches.mockResolvedValue({ resumeId: 'r1', scoring: 'pending', matches: [] });
    mockMatchCount.mockResolvedValue(null);

    renderButton('r1');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Scoring résumé/ })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole('button', { name: /Scoring résumé/ }));
    expect(screen.getByRole('dialog', { name: 'Jobs matching this résumé' }).textContent).toContain(
      'Scoring runs in the background',
    );
  });

  it('degrades to an unavailable state when the backend is unreachable', async () => {
    renderButton('r1');
    await waitFor(() => expect(screen.getByRole('button', { name: /Job matches/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Job matches/ }));
    expect(screen.getByRole('dialog', { name: 'Jobs matching this résumé' }).textContent).toContain(
      'Matching is unavailable',
    );
  });

  it('treats a failed match request as unavailable instead of loading forever', async () => {
    mockListMatches.mockRejectedValue(new Error('network down'));
    renderButton('r1');
    await waitFor(() => expect(screen.getByRole('button', { name: /Job matches/ })).toBeTruthy());
  });

  it('keeps only matches at the floor in the popover', async () => {
    mockListMatches.mockResolvedValue(
      readyPage([row('j1', 'Strong fit', 82), row('j2', 'Weak fit', 22)]),
    );
    mockMatchCount.mockRejectedValue(new Error('count failed'));
    renderButton('r1');
    fireEvent.click(await screen.findByRole('button', { name: /1 matching job/ }));
    const panel = screen.getByRole('dialog', { name: 'Jobs matching this résumé' });
    expect(panel.textContent).toContain('Strong fit');
    expect(panel.textContent).not.toContain('Weak fit');
  });

  it('shows the empty state at zero matches', async () => {
    mockListMatches.mockResolvedValue(readyPage([]));
    mockMatchCount.mockResolvedValue({ resumeId: 'r1', minScore: 40, count: 0 });

    renderButton('r1');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /0 matching jobs/ })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole('button', { name: /0 matching jobs/ }));
    expect(screen.getByRole('dialog', { name: 'Jobs matching this résumé' }).textContent).toContain(
      'No 40%+ matches yet',
    );
  });
});
