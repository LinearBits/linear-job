/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { JobCompareDialog } from './JobCompareDialog';

function job(id: string, title: string, applyUrl: string): JobSummary {
  return {
    id,
    companyId: `c-${id}`,
    companyName: 'Acme',
    companySlug: 'acme',
    source: 'greenhouse',
    title,
    location: 'Berlin',
    remote: true,
    department: 'Engineering',
    applyUrl,
    status: 'active',
    ghostScore: 12,
    firstSeenAt: new Date(Date.now() - 7 * 86_400_000).toISOString(),
    lastSeenAt: new Date().toISOString(),
    lastChangedAt: new Date().toISOString(),
    companyLogoUrl: '',
  };
}

describe('JobCompareDialog apply links', () => {
  // applyUrl is untrusted aggregator data — a javascript: URL must never
  // become a clickable Apply link.
  it('only renders Apply links for safe http(s) applyUrls', () => {
    render(
      <JobCompareDialog
        jobs={[
          job('j1', 'Backend Engineer', 'https://example.com/j1'),
          job('j2', 'Frontend Engineer', 'javascript:alert(1)'),
        ]}
        matches={{}}
        applicationsByJob={new Map<string, Application>()}
        canSave
        onClose={vi.fn()}
        onRemove={vi.fn()}
        onOpen={vi.fn()}
        onSave={vi.fn()}
      />,
    );

    const applyLinks = screen.getAllByRole('link', { name: /Apply/ });
    expect(applyLinks).toHaveLength(1);
    expect(applyLinks[0]?.getAttribute('href')).toBe('https://example.com/j1');
  });

  it('surfaces the reason a job could not be added to the pipeline', async () => {
    const onSave = vi.fn().mockResolvedValue('Session expired — sign in again');
    render(
      <JobCompareDialog
        jobs={[job('j1', 'Backend Engineer', 'https://example.com/j1')]}
        matches={{}}
        applicationsByJob={new Map<string, Application>()}
        canSave
        onClose={vi.fn()}
        onRemove={vi.fn()}
        onOpen={vi.fn()}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add Backend Engineer to tracker' }));

    expect(await screen.findByText('Session expired — sign in again')).toBeTruthy();
    expect(onSave).toHaveBeenCalledWith('j1');
  });

  it('traps Tab focus inside the dialog and closes on Escape', async () => {
    const onClose = vi.fn();
    const trigger = document.createElement('button');
    trigger.textContent = 'Compare jobs';
    document.body.append(trigger);
    trigger.focus();

    try {
      render(
        <JobCompareDialog
          jobs={[
            job('j1', 'Backend Engineer', 'https://example.com/j1'),
            job('j2', 'Frontend Engineer', 'https://example.com/j2'),
          ]}
          matches={{}}
          applicationsByJob={new Map<string, Application>()}
          canSave
          onClose={onClose}
          onRemove={vi.fn()}
          onOpen={vi.fn()}
          onSave={vi.fn()}
        />,
      );

      const dialog = screen.getByRole('dialog', { name: /Compare 2 jobs/ });
      const details = within(dialog).getByRole('region', { name: 'Comparison details' });
      expect(details.tabIndex).toBe(0);
      expect(
        document.getElementById(details.getAttribute('aria-describedby')!)?.textContent,
      ).toContain('Scroll sideways');
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' })),
      );

      fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
      expect(dialog.contains(document.activeElement)).toBe(true);

      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      trigger.remove();
    }
  });

  it('rounds ghost scores and drops rows where every role says the same', () => {
    const today = new Date().toISOString();
    render(
      <JobCompareDialog
        jobs={[
          { ...job('j1', 'Backend Engineer', 'https://example.com/j1'), ghostScore: 41.6 },
          {
            ...job('j2', 'Frontend Engineer', 'https://example.com/j2'),
            postedAt: today,
            lastChangedAt: '',
          },
        ]}
        matches={{}}
        applicationsByJob={new Map<string, Application>()}
        canSave
        onClose={vi.fn()}
        onRemove={vi.fn()}
        onOpen={vi.fn()}
        onSave={vi.fn()}
      />,
    );

    expect(screen.getByText('42/100 · Aging')).toBeTruthy();
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.queryByText('0d ago')).toBeNull();
    expect(screen.getByTestId('job-compare-decision-summary')).toBeTruthy();
    // Nothing to compare: no role states pay or a résumé fit, so those rows are gone.
    expect(screen.queryByText('Pay')).toBeNull();
    expect(screen.queryByText('Résumé fit')).toBeNull();
  });

  it('reads a posting with nothing to compare as not scored, not a 0% fit', () => {
    render(
      <JobCompareDialog
        jobs={[
          job('j1', 'Backend Engineer', 'https://example.com/j1'),
          job('j2', 'Frontend Engineer', 'https://example.com/j2'),
        ]}
        matches={{
          j1: { score: 0, verdict: 'Needs review', matchedSkills: [], missingSkills: [] },
          j2: { score: 70, matchedSkills: ['React', 'TypeScript'], missingSkills: ['Go'] },
        }}
        applicationsByJob={new Map<string, Application>()}
        canSave
        onClose={vi.fn()}
        onRemove={vi.fn()}
        onOpen={vi.fn()}
        onSave={vi.fn()}
      />,
    );

    expect(screen.getByText('Résumé fit')).toBeTruthy();
    expect(screen.getByText('Not scored')).toBeTruthy();
    expect(screen.queryByText('0%')).toBeNull();
    expect(screen.getByText('70%')).toBeTruthy();
  });
});
