/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));

import { useResumeMatches } from './useResumeMatches';
import { ResumeMatchesPanel } from './ResumeMatchesPanel';

afterEach(cleanup);

describe('useResumeMatches (Zero-Crawl)', () => {
  it('stays local with zero central catalog scoring requests', () => {
    const { result, rerender } = renderHook(
      ({ dirty }: { dirty: boolean }) => useResumeMatches('r1', 'v1', dirty),
      { initialProps: { dirty: false } },
    );
    expect(result.current.phase).toBe('ready');
    expect(result.current.rows).toEqual([]);

    rerender({ dirty: true });
    expect(result.current.phase).toBe('dirty');
  });

  it('keeps on-device drafts private in ResumeMatchesPanel', () => {
    render(
      <MemoryRouter>
        <ResumeMatchesPanel
          resumeId="r1"
          skills={[
            { name: 'Go', weight: 4, tags: [], category: '' },
            { name: 'React', weight: 5, tags: [], category: '' },
          ]}
          title="Backend résumé"
          isAnonymous
          canWrite
          matches={{ phase: 'ready', rows: [], rank: vi.fn() }}
          onConnectAi={vi.fn()}
          onSave={vi.fn()}
          onOpenTailored={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', { name: 'Browse jobs with these skills' }).getAttribute('href'),
    ).toContain('skills=react%2Cgo');
  });

  it('replaces the retired no-op retry button with Zero-Crawl guidance when signed in', () => {
    render(
      <MemoryRouter>
        <ResumeMatchesPanel
          resumeId="r1"
          skills={[]}
          title="Backend résumé"
          isAnonymous={false}
          canWrite
          matches={{ phase: 'ready', rows: [], rank: vi.fn() }}
          onConnectAi={vi.fn()}
          onSave={vi.fn()}
          onOpenTailored={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText('Central ranking is retired')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check for new jobs' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Find jobs' }).getAttribute('href')).toBe(
      '/jobs/search',
    );
  });
});
