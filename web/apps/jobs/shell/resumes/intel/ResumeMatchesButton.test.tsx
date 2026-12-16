/** @vitest-environment happy-dom */
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import type { ResumeJobMatchRow } from '@jobs/shell/jobs/data/jobsApi';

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

describe('ResumeMatchesButton', () => {
  it('opens the dock without starting a paid request', () => {
    const onShowAll = vi.fn();
    const rank = vi.fn();
    render(
      <MemoryRouter>
        <ResumeMatchesButton
          guest={false}
          mapping={mapping()}
          matches={{ phase: 'idle', rows: [], rank }}
          onShowAll={onShowAll}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Job matches' }));
    expect(onShowAll).toHaveBeenCalledOnce();
    expect(rank).not.toHaveBeenCalled();
  });

  it('previews the same results as the panel and links to all roles', () => {
    const onShowAll = vi.fn();
    const rows = [row('j1', 'Backend', 90), row('j2', 'Data', 42)];
    render(
      <MemoryRouter>
        <ResumeMatchesButton
          guest={false}
          mapping={mapping()}
          matches={{ phase: 'ready', rows, rank: vi.fn() }}
          onShowAll={onShowAll}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: '2 jobs · best 90%' }));
    expect(screen.getByRole('dialog', { name: 'LLM job matches' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Backend/ }).getAttribute('href')).toBe(
      '/jobs/search?job=j1',
    );
    fireEvent.click(screen.getByRole('button', { name: 'See all matches' }));
    expect(onShowAll).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lets guests browse by skill without requesting a ranking', () => {
    const rank = vi.fn();
    render(
      <MemoryRouter>
        <ResumeMatchesButton
          guest
          mapping={mapping()}
          matches={{ phase: 'idle', rows: [], rank }}
          onShowAll={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Browse matching jobs' }));
    expect(
      screen.getByRole('link', { name: 'Browse jobs with these skills' }).getAttribute('href'),
    ).toContain('skills=react%2Cgo');
    expect(rank).not.toHaveBeenCalled();
  });
});
