/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobManualApplyPanel } from './JobManualApplyPanel';

describe('JobManualApplyPanel', () => {
  afterEach(() => cleanup());

  it('shows ATS tip, copies materials, and marks the job as applied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const onMarkApplied = vi.fn();

    render(
      <JobManualApplyPanel
        applyUrl="https://boards.greenhouse.io/acme/jobs/123"
        jobTitle="Staff Engineer"
        companyName="Acme"
        detectedAts={{ name: 'Greenhouse', tips: ['Use PDF'] }}
        resumeText="Experienced Go & React engineer"
        coverLetter={{
          id: 'cl-1',
          title: 'Acme letter',
          jobTitle: 'Staff Engineer',
          jobCompany: 'Acme',
          body: 'Dear Acme team,',
          tone: 'balanced',
          source: 'manual',
          createdAt: '2026-11-15T00:00:00Z',
          updatedAt: '2026-11-15T00:00:00Z',
        }}
        answers={[
          {
            id: 'ans-1',
            category: 'work_auth',
            question: 'Work authorization',
            answer: 'Authorized to work in the US',
            isDefault: true,
            createdAt: '2026-11-15T00:00:00Z',
            updatedAt: '2026-11-15T00:00:00Z',
          },
        ]}
        alreadyApplied={false}
        busy={false}
        onMarkApplied={onMarkApplied}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/Greenhouse parses PDF\/DOCX/i)).toBeTruthy();
    const link = screen.getByRole('link', { name: /Open posting/i });
    expect(link.getAttribute('href')).toBe('https://boards.greenhouse.io/acme/jobs/123');

    fireEvent.click(screen.getByRole('button', { name: /Copy résumé text/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Experienced Go & React engineer'));

    fireEvent.click(screen.getByRole('button', { name: /Copy cover letter/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Dear Acme team,'));

    fireEvent.click(screen.getByRole('button', { name: /Mark as applied/i }));
    expect(onMarkApplied).toHaveBeenCalledTimes(1);
  });

  it('never says copied when the browser has no clipboard', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    render(
      <JobManualApplyPanel
        jobTitle="Staff Engineer"
        companyName="Acme"
        resumeText="Experienced engineer"
        answers={[]}
        alreadyApplied={false}
        busy={false}
        onMarkApplied={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Copy résumé text/i }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText('Copied résumé')).toBeNull();
  });
});
