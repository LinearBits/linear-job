/** @vitest-environment happy-dom */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  './workSearchApi',
  async () => (await import('./workSearchServer.testSupport')).fakeWorkSearchApi,
);

import { LogActivityModal, todayIso, validateActivity } from './LogActivityModal';
import { GUEST_OWNER, readManualActivities, saveManualActivity } from './manualActivities';
import { fakeWorkSearchServer } from './workSearchServer.testSupport';
import { resetWorkSearchStoreForTests } from './workSearchStore';

// A guest's log is kept in this browser; an account's goes to the server.
const OWNER = GUEST_OWNER;
const ACCOUNT = 'aaaaaaaa-0000-0000-0000-000000000001';

describe('LogActivityModal', () => {
  beforeEach(() => {
    localStorage.clear();
    fakeWorkSearchServer.reset();
    resetWorkSearchStoreForTests();
  });

  it('renders modal fields and saves a new manual activity', () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      <LogActivityModal
        owner={OWNER}
        defaultDate="2026-11-12"
        onSaved={onSaved}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'Log a work-search activity' })).toBeTruthy();

    const fairType = screen.getByRole('radio', { name: /Job fair/ });
    fireEvent.click(fairType);
    expect(fairType.getAttribute('aria-checked')).toBe('true');

    fireEvent.change(screen.getByLabelText(/Employer or organization/), {
      target: { value: 'Tech Career Fair Chicago' },
    });
    fireEvent.change(screen.getByLabelText(/Job title or event/), {
      target: { value: 'Software Engineering Expo' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Next: Outcome & Notes/ }));
    expect((screen.getByLabelText('Result') as HTMLInputElement).value).toBe('Attended');
    fireEvent.change(screen.getByLabelText(/Person you contacted/), {
      target: { value: 'Alex Recruiter' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save activity' }));

    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();

    const stored = readManualActivities(OWNER);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.organization).toBe('Tech Career Fair Chicago');
    expect(stored[0]?.roleOrTopic).toBe('Software Engineering Expo');
    expect(stored[0]?.category).toBe('job_fair');
    expect(stored[0]?.date).toBe('2026-11-12');
  });

  it('marks each missing required field and focuses the first one', () => {
    const onClose = vi.fn();
    render(<LogActivityModal owner={OWNER} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Save activity' }));
    const org = screen.getByLabelText(/Employer or organization/);
    expect(org.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Add the employer or organization.')).toBeTruthy();
    expect(screen.getByLabelText(/Job title or event/).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(org);
    expect(onClose).not.toHaveBeenCalled();
    expect(readManualActivities(OWNER)).toEqual([]);
  });

  it('never starts on, or saves, a day still ahead', () => {
    render(<LogActivityModal owner={OWNER} defaultDate="2999-01-02" onClose={vi.fn()} />);
    const date = screen.getByLabelText(/^Date/) as HTMLInputElement;
    expect(date.value).toBe(todayIso());
    expect(date.max).toBe(todayIso());
    expect(
      validateActivity({ date: '2999-01-02', organization: 'A', roleOrTopic: 'B' }, todayIso())
        .date,
    ).toMatch(/already done/);
  });

  it('edits an existing activity in place', () => {
    const saved = saveManualActivity(OWNER, {
      date: '2026-11-10',
      category: 'networking',
      organization: 'Go meetup',
      roleOrTopic: 'Backend roles',
      method: 'In-person',
      result: 'Connected',
    })!;
    render(<LogActivityModal owner={OWNER} initialActivity={saved} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Edit activity' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Next: Outcome & Notes/ }));
    fireEvent.change(screen.getByLabelText('Result'), { target: { value: 'Got a referral' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const stored = readManualActivities(OWNER);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id: saved.id, result: 'Got a referral', date: '2026-11-10' });
  });

  it('saves an account’s activity to the server and closes at once', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(
      <LogActivityModal
        owner={ACCOUNT}
        defaultDate="2026-11-12"
        onSaved={onSaved}
        onClose={onClose}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Employer or organization/), {
      target: { value: 'Tech Career Fair Chicago' },
    });
    fireEvent.change(screen.getByLabelText(/Job title or event/), {
      target: { value: 'Software Engineering Expo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save activity' }));
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({
        organization: 'Tech Career Fair Chicago',
        id: expect.stringMatching(/^wsa_/),
      }),
    );
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(fakeWorkSearchServer.rows.size).toBe(1));
    expect([...fakeWorkSearchServer.rows.values()][0]).toMatchObject({
      organization: 'Tech Career Fair Chicago',
      date: '2026-11-12',
    });
    // Nothing is left in the browser's own copy.
    expect(readManualActivities(ACCOUNT)).toEqual([]);
  });
});
