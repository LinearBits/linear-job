/** @vitest-environment happy-dom */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ResumeJobMatchRow } from '@jobs/shell/jobs/data/jobsApi';
import { ResumeMatchesButton } from './ResumeMatchesButton';

describe('ResumeMatchesButton', () => {
  it('opens the same panel before and after ranking without starting another request', () => {
    const onClick = vi.fn();
    const rank = vi.fn();
    const { rerender } = render(
      <ResumeMatchesButton
        guest={false}
        active={false}
        matches={{ phase: 'idle', rows: [], rank }}
        onClick={onClick}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Job matches', pressed: false }));
    const rows = [90, 42].map((score) => ({ match: { score } }) as ResumeJobMatchRow);
    rerender(
      <ResumeMatchesButton
        guest={false}
        active
        matches={{ phase: 'ready', rows, rank }}
        onClick={onClick}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '2 jobs · best 90%', pressed: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(rank).not.toHaveBeenCalled();
  });

  it('directs guest drafts to skill browsing', () => {
    const onClick = vi.fn();
    render(
      <ResumeMatchesButton
        guest
        active={false}
        matches={{ phase: 'idle', rows: [], rank: vi.fn() }}
        onClick={onClick}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Browse by skill' }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});
