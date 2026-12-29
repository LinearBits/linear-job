/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { ApplicationDetailOverview } from './ApplicationDetailOverview';
import type { ApplicationPosting } from './useApplicationPosting';
import {
  applicationCompany,
  applicationPay,
  applicationTitle,
  manualApplyUrl,
} from './applicationText';

afterEach(cleanup);

function makeApp(overrides: Partial<Application> = {}): Application {
  return {
    id: 'app-1',
    jobId: 'job-1',
    status: 'saved',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Full-Stack Engineer',
    jobCompany: 'Acme Robotics',
    job: null,
    appliedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    sourceUrl: 'https://www.linkedin.com/jobs/view/1',
    applyUrl: 'https://careers.acme.example/apply/1',
    companyWebsite: 'https://acme.example/',
    compMin: 165000,
    compMax: 195000,
    compUnit: 'year',
    compCurrency: 'USD',
    capturedDescription: 'Build fleet software.\nReact and Go.',
    fit: {
      score: 61,
      verdict: 'Promising fit',
      matchedSkills: ['react', 'ci cd'],
      missingSkills: ['kafka'],
    },
    ...overrides,
  };
}

function overview(
  app: Application,
  handlers: Partial<Record<string, () => void>> = {},
  posting: Partial<ApplicationPosting> = {},
) {
  const noop = vi.fn();
  return (
    <MemoryRouter>
      <ApplicationDetailOverview
        app={app}
        posting={{ app, loading: false, ...posting }}
        place="Chicago, IL"
        sourceUrl={app.sourceUrl ?? null}
        parsed={{ facts: [] } as never}
        signedIn
        canWrite
        canSchedule={false}
        companionReady={false}
        hasAutoApply
        aiQueued={false}
        queuingAI={false}
        renderWithdrawalMenuItem={() => null}
        onMove={noop}
        onSendWithAIApply={noop}
        onOpenComposer={noop}
        onOpenScheduler={noop}
        onOpenWithCompanion={noop}
        onCopyTitle={noop}
        onCopyLink={noop}
        onConfirmRemove={noop}
        onAddToCalendar={noop}
        {...handlers}
      />
    </MemoryRouter>
  );
}

function renderOverview(app: Application, handlers: Partial<Record<string, () => void>> = {}) {
  return render(overview(app, handlers));
}

describe('a saved role in the pipeline', () => {
  it('shows the match, skills, pay, employer site and saved description', () => {
    renderOverview(makeApp());
    expect(screen.getByRole('img', { name: 'Résumé match 61%' })).toBeTruthy();
    expect(screen.getByText('You have 2 of 3 skills in this posting')).toBeTruthy();
    expect(screen.getByText('CI/CD')).toBeTruthy();
    expect(screen.getByText('Kafka')).toBeTruthy();
    expect(screen.getByText('$165K–$195K')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'acme.example' }).getAttribute('href')).toBe(
      'https://acme.example/',
    );
    expect(screen.getByText(/Build fleet software/)).toBeTruthy();
  });

  it('opens the application and selected version in Matches', () => {
    renderOverview(makeApp({ resumeId: 'resume-1', resumeVariantId: 'version-1' }));
    expect(screen.getByRole('link', { name: 'Compare skills' }).getAttribute('href')).toBe(
      '/jobs/resumes?panel=matches&application=app-1&resume=resume-1&variant=version-1',
    );
  });

  it('opens the submitted run from a closed job even without a posting or match', () => {
    const app = makeApp({
      status: 'accepted',
      submittedRunId: 'run-1',
      capturedDescription: '',
      jobId: '',
      job: null,
    });
    delete app.fit;
    renderOverview(app);
    expect(
      screen.getByRole('link', { name: 'View submission and receipt' }).getAttribute('href'),
    ).toBe('/jobs/apply/ai?run=run-1');
  });

  it('applies by hand on the employer form, then records it only when confirmed', () => {
    const onMove = vi.fn();
    renderOverview(makeApp(), { onMove });
    const apply = screen.getByRole('link', { name: 'Apply manually' });
    expect(apply.getAttribute('href')).toBe('https://careers.acme.example/apply/1');
    apply.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(apply);
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Mark applied' }));
    expect(onMove).toHaveBeenCalledWith('applied');
  });

  it('never asks about one role while another is open', () => {
    const { rerender } = renderOverview(makeApp());
    const apply = screen.getByRole('link', { name: 'Apply manually' });
    apply.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(apply);
    expect(screen.getByRole('button', { name: 'Mark applied' })).toBeTruthy();
    rerender(overview(makeApp({ id: 'app-2' })));
    expect(screen.queryByRole('button', { name: 'Mark applied' })).toBeNull();
  });

  it('hands the role to AI Apply', () => {
    const onSendWithAIApply = vi.fn();
    renderOverview(makeApp(), { onSendWithAIApply });
    fireEvent.click(screen.getByRole('button', { name: 'AI Apply' }));
    expect(onSendWithAIApply).toHaveBeenCalledOnce();
  });

  it('offers neither once the role was applied to', () => {
    renderOverview(makeApp({ status: 'applied', appliedAt: '2026-12-02T00:00:00Z' }));
    expect(screen.queryByRole('link', { name: 'Apply manually' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI Apply' })).toBeNull();
  });
});

describe('role text', () => {
  it('never shows a job board host as the employer', () => {
    const app = makeApp({ job: { title: 'Engineer', companyName: 'indeed.com' } as never });
    expect(applicationCompany(app)).toBe('Acme Robotics');
    expect(applicationTitle(app)).toBe('Engineer');
  });

  it('falls back to the listing to apply and refuses unsafe links', () => {
    expect(manualApplyUrl(makeApp({ applyUrl: 'javascript:alert(1)' }))).toBe(
      'https://www.linkedin.com/jobs/view/1',
    );
    expect(applicationPay(makeApp({ compMin: 60, compMax: 75, compUnit: 'hour' }))).toBe(
      '$60–$75/hr',
    );
  });

  it('says when the job description is still loading, and offers a retry when it failed', () => {
    const short = makeApp({ capturedDescription: undefined, detailOmitted: true } as never);
    const { rerender } = render(overview(short, {}, { loading: true }));
    expect(screen.getByText('Loading the job description…')).toBeTruthy();
    const retry = vi.fn();
    rerender(overview(short, {}, { retry }));
    expect(screen.queryByText('Loading the job description…')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
