/** @vitest-environment happy-dom */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { useApplicationConflictPrompt } from './ApplicationConflictDialog';
import type { ConflictChoice, ConflictResolver } from './applicationConflict';

afterEach(cleanup);

function row(over: Partial<Application> = {}): Application {
  return {
    id: 'a1',
    jobId: 'j1',
    status: 'applied',
    notes: 'Recruiter said call on Friday',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Platform Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-14T10:05:00.5Z',
    ...over,
  };
}

let resolver: ConflictResolver;
function Harness() {
  const prompt = useApplicationConflictPrompt();
  resolver = prompt.resolve;
  return <>{prompt.dialog}</>;
}

describe('useApplicationConflictPrompt', () => {
  it('shows both versions of the notes and answers with the choice', async () => {
    render(<Harness />);
    let first!: Promise<ConflictChoice>;
    let second!: Promise<ConflictChoice>;
    act(() => {
      first = resolver({
        base: row({ notes: 'Old' }),
        mine: { notes: 'Sent the take-home' },
        theirs: row(),
        fields: ['notes'],
      });
      second = resolver({
        base: row({ status: 'saved' }),
        mine: { status: 'interviewing' },
        theirs: row({ status: 'rejected' }),
        fields: ['status'],
      });
    });
    const dialog = screen.getByRole('dialog', { name: 'This application changed somewhere else' });
    const notes = within(dialog).getByRole('region', { name: 'Notes' });
    expect(within(notes).getByText('Sent the take-home')).toBeTruthy();
    expect(within(notes).getByText('Recruiter said call on Friday')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));
    await expect(first).resolves.toBe('mine');

    const stage = within(screen.getByRole('dialog')).getByRole('region', { name: 'Stage' });
    expect(within(stage).getByText('Interviewing')).toBeTruthy();
    expect(within(stage).getByText('Rejected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use theirs' }));
    await expect(second).resolves.toBe('theirs');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('saves nothing for a conflict still open when the page goes away', async () => {
    const { unmount } = render(<Harness />);
    let pending!: Promise<ConflictChoice>;
    act(() => {
      pending = resolver({ base: row(), mine: { notes: 'x' }, theirs: row(), fields: ['notes'] });
    });
    unmount();
    await expect(pending).resolves.toBe('cancel');
  });
});
