/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AIApplyRun, AIApplyRunAnswers } from './aiApplyApi';

const api = vi.hoisted(() => ({
  getAIApplyRunAnswers: vi.fn(async (): Promise<AIApplyRunAnswers> => ({ answers: [] })),
}));
const reviewApi = vi.hoisted(() => ({ approveAIApplyRun: vi.fn() }));

vi.mock('./aiApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyApi')>()),
  ...api,
}));
vi.mock('./aiApplyReviewApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyReviewApi')>()),
  ...reviewApi,
}));

import { AIApplyRunInspector } from './AIApplyRunInspector';
import { runRootCause } from './aiApplyHelpers';
import { needsUserReason } from './aiApplyReasonCopy';

function heldRun(over: Partial<AIApplyRun> = {}): AIApplyRun {
  return {
    id: 'run-1',
    applicationId: 'app-1',
    applicationStatus: 'saved',
    jobId: 'job-1',
    origin: 'manual',
    channel: 'browser',
    jobTitle: 'Staff Backend Engineer',
    jobCompany: 'Acme',
    atsProvider: 'greenhouse',
    siteKey: 'greenhouse:acme',
    applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    status: 'needs_user',
    reason: 'review-before-submit',
    attempts: 1,
    totalAttempts: 1,
    creditCharged: false,
    queuedAt: '2026-12-10T12:00:00Z',
    updatedAt: '2026-12-10T12:05:00Z',
    steps: [{ at: '2026-12-10T12:03:00Z', step: 'fill', detail: 'Filled 12 fields' }],
    reviewAnswers: [
      { question: 'Why do you want to work at Acme?', answer: 'Acme builds tools I use daily.' },
      { question: 'Describe a hard bug you fixed.', answer: 'A race in our job queue.' },
    ],
    ...over,
  };
}

function renderInspector(run: AIApplyRun, extra: Record<string, unknown> = {}) {
  const props = {
    onAction: vi.fn(),
    onFocusTab: vi.fn(async () => undefined),
    onOpenSetup: vi.fn(),
    onAccountsChanged: vi.fn(),
    onRunApproved: vi.fn(),
    ...extra,
  };
  render(
    <MemoryRouter>
      <AIApplyRunInspector run={run} accounts={[]} busy={null} now={Date.now()} {...props} />
    </MemoryRouter>,
  );
  return props;
}

describe('review before Submit in the run inspector', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('shows the AI-written answers and approves them as edited', async () => {
    const requeued = heldRun({ status: 'queued', reason: '', approved: true });
    reviewApi.approveAIApplyRun.mockResolvedValue({ ok: true, run: requeued });
    const props = renderInspector(heldRun());

    expect(screen.getByText('Approve the answers AI Apply wrote')).toBeTruthy();
    const first = screen.getByLabelText('Why do you want to work at Acme?') as HTMLTextAreaElement;
    expect(first.value).toBe('Acme builds tools I use daily.');
    fireEvent.change(first, { target: { value: '  Acme builds the tools my team runs on.  ' } });
    expect(screen.getByText('Edited')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Approve edited answers & submit' }));

    await waitFor(() => expect(props.onRunApproved).toHaveBeenCalledWith(requeued));
    expect(reviewApi.approveAIApplyRun).toHaveBeenCalledWith('run-1', [
      {
        question: 'Why do you want to work at Acme?',
        answer: 'Acme builds the tools my team runs on.',
      },
      { question: 'Describe a hard bug you fixed.', answer: 'A race in our job queue.' },
    ]);
    expect(props.onAccountsChanged).toHaveBeenCalled();
    expect(screen.getByText(/Approved\. AI Apply will submit with these answers/)).toBeTruthy();
  });

  it('keeps an empty or unfinished answer from being approved', () => {
    renderInspector(heldRun());
    fireEvent.change(screen.getByLabelText('Describe a hard bug you fixed.'), {
      target: { value: 'At [Company], I fixed [[detail]].' },
    });
    fireEvent.change(screen.getByLabelText('Why do you want to work at Acme?'), {
      target: { value: '   ' },
    });

    expect(screen.getByText('Write an answer before approving.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Approve edited answers/ }));

    expect(reviewApi.approveAIApplyRun).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/Fix the answers marked below/);
  });

  it('marks the questions the server says were left out', async () => {
    reviewApi.approveAIApplyRun.mockResolvedValue({
      ok: false,
      error: 'Approve every answer AI Apply wrote.',
      missing: ['describe a hard   bug you fixed.'],
    });
    renderInspector(heldRun());

    fireEvent.click(screen.getByRole('button', { name: 'Approve answers & submit' }));

    expect(await screen.findByText('Approve this answer too.')).toBeTruthy();
    expect(
      screen.getByLabelText('Describe a hard bug you fixed.').getAttribute('aria-invalid'),
    ).toBe('true');
    expect(screen.getByText('Approve every answer AI Apply wrote.')).toBeTruthy();
  });

  it('reloads when the run moved on before the approval landed', async () => {
    reviewApi.approveAIApplyRun.mockResolvedValue({
      ok: false,
      stale: true,
      error: 'This run is no longer waiting for your approval. Refresh to see where it is.',
    });
    const props = renderInspector(heldRun());

    fireEvent.click(screen.getByRole('button', { name: 'Approve answers & submit' }));

    await waitFor(() => expect(props.onAccountsChanged).toHaveBeenCalled());
    expect(props.onRunApproved).not.toHaveBeenCalled();
  });

  it('offers no Retry while answers wait for approval, but keeps finishing it yourself', () => {
    renderInspector(heldRun());
    expect(screen.queryByRole('button', { name: 'Retry run' })).toBeNull();
    expect(screen.getByRole('button', { name: 'I finished it' })).toBeTruthy();
    expect(screen.getByTestId('ai-apply-root-cause-triage').textContent).toMatch(
      /Answers waiting for your approval/,
    );
  });

  it('shows nothing to approve on runs that are not held for review', () => {
    renderInspector(heldRun({ reason: 'captcha' }));
    expect(screen.queryByRole('button', { name: /Approve answers/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry run' })).toBeTruthy();
  });

  it('words the hold in the queue and the triage', () => {
    expect(needsUserReason('review-before-submit')).toMatch(/need your approval before it submits/);
    expect(runRootCause(heldRun()).label).toBe('Answers waiting for your approval');
  });
});

describe('proof screenshots in the run inspector', () => {
  afterEach(() => cleanup());

  it('shows the review and confirmation captures, each opening full size', () => {
    renderInspector(
      heldRun({
        status: 'submitted',
        reason: '',
        reviewAnswers: [],
        proofScreenshots: [
          {
            id: 'shot-1',
            kind: 'review',
            contentType: 'image/png',
            size: 1200,
            capturedAt: '2026-12-10T12:04:00Z',
            url: '/api/jobs/ai-apply/runs/run-1/screenshots/shot-1',
          },
          {
            id: 'shot-2',
            kind: 'confirmation',
            contentType: 'image/jpeg',
            size: 900,
            capturedAt: '2026-12-10T12:06:00Z',
            url: '/api/jobs/ai-apply/runs/run-1/screenshots/shot-2',
          },
        ],
      }),
    );

    const captures = screen.getByRole('region', { name: 'Page captures' });
    const images = captures.querySelectorAll('img');
    expect(images).toHaveLength(2);
    expect(images[0]?.getAttribute('src')).toMatch(
      /\/api\/jobs\/ai-apply\/runs\/run-1\/screenshots\/shot-1$/,
    );
    expect(images[0]?.getAttribute('alt')).toBe('Before Submit capture');
    expect(images[1]?.getAttribute('alt')).toBe('Confirmation capture');
    const link = images[0]?.closest('a');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('never loads a capture from anywhere but the run’s session route', () => {
    renderInspector(
      heldRun({
        status: 'submitted',
        reason: '',
        proofScreenshots: [
          {
            id: 'shot-x',
            kind: 'review',
            contentType: 'image/png',
            size: 10,
            capturedAt: '2026-12-10T12:04:00Z',
            url: 'https://evil.example/pixel.png',
          },
        ],
      }),
    );
    expect(screen.queryByRole('region', { name: 'Page captures' })).toBeNull();
  });

  it('approves a whole cover letter, longer than an ordinary answer may be', async () => {
    const letter = `Dear team, ${'I build reliable systems. '.repeat(150)}`.trim();
    reviewApi.approveAIApplyRun.mockResolvedValue({ ok: true, run: heldRun() });
    renderInspector(heldRun({ reviewAnswers: [{ question: 'Cover letter', answer: letter }] }));
    fireEvent.click(screen.getByRole('button', { name: /Approve answers/ }));
    await waitFor(() =>
      expect(reviewApi.approveAIApplyRun).toHaveBeenCalledWith('run-1', [
        { question: 'Cover letter', answer: letter },
      ]),
    );
  });
});
