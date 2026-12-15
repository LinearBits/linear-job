/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { MockInterview, MockInterviewTurn } from './mockInterviewApi';

const api = vi.hoisted(() => ({
  getMockInterview: vi.fn(),
  answerMockInterview: vi.fn(),
}));

vi.mock('./mockInterviewApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mockInterviewApi')>()),
  ...api,
}));

import { MockInterviewSession } from './MockInterviewSession';
import { ApiRequestError } from '@jobs/platform/api/platformClient';

function turn(over: Partial<MockInterviewTurn>): MockInterviewTurn {
  return {
    position: 1,
    category: 'behavioral',
    question: 'Tell me about a hard trade-off.',
    rationale: 'Tests judgement.',
    starGuidance: 'Lead with the constraint.',
    sampleAnswer: 'At Acme we had to pick between latency and cost…',
    answer: '',
    ...over,
  };
}

function interview(over: Partial<MockInterview>): MockInterview {
  return {
    id: 'mi-1',
    title: 'Backend Engineer',
    company: 'Acme',
    source: 'ai',
    status: 'active',
    summary: { strengths: [], improve: [] },
    answered: 0,
    total: 2,
    createdAt: '2026-11-15T00:00:00Z',
    updatedAt: '2026-11-15T00:00:00Z',
    turns: [
      turn({}),
      turn({ position: 2, question: 'How do you debug a slow query?', category: 'technical' }),
    ],
    ...over,
  };
}

const feedback = {
  score: 72,
  relevanceScore: 66,
  clarityScore: 68,
  starPresent: { situation: true, task: true, action: true, result: false },
  strengths: ['Clear situation'],
  gaps: ['Add a measurable result'],
  improvedAnswer: 'A sharper version.',
  sampleAnswer: 'A sharper version.',
  coachingTip: 'End with a number.',
};

function renderSession() {
  return render(
    <MemoryRouter>
      <MockInterviewSession id="mi-1" />
    </MemoryRouter>,
  );
}

describe('MockInterviewSession', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('checks an answer and shows the feedback', async () => {
    api.getMockInterview.mockResolvedValue(interview({}));
    api.answerMockInterview.mockResolvedValue(
      interview({
        answered: 1,
        turns: [
          turn({
            answer: 'I cut cost by moving to batch jobs.',
            feedback,
            score: 72,
            answeredAt: '2026-11-15T01:00:00Z',
          }),
          turn({ position: 2, question: 'How do you debug a slow query?' }),
        ],
      }),
    );
    renderSession();
    expect(
      await screen.findByRole('heading', { name: 'Tell me about a hard trade-off.' }),
    ).toBeTruthy();
    expect(screen.getByText('Question 1 of 2')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Your answer'), {
      target: { value: 'I cut cost by moving to batch jobs.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    await waitFor(() =>
      expect(api.answerMockInterview).toHaveBeenCalledWith(
        'mi-1',
        1,
        'I cut cost by moving to batch jobs.',
      ),
    );
    expect(await screen.findByText('Add a measurable result')).toBeTruthy();
    expect(screen.getByText('Clear situation')).toBeTruthy();
    expect(screen.getByText('End with a number.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Question 1, answered' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/^Answer checked/);
    expect(screen.getByRole('list', { name: 'STAR coverage' }).textContent).toContain(
      'Situation, covered',
    );
  });

  it('shows the model answer on request and moves between questions', async () => {
    api.getMockInterview.mockResolvedValue(interview({ source: 'template' }));
    renderSession();
    fireEvent.click(await screen.findByRole('button', { name: 'Show model answer' }));
    expect(screen.getByText('At Acme we had to pick between latency and cost…')).toBeTruthy();
    expect(
      screen.getByText('An example of the shape. Swap in your own facts and numbers.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(
      await screen.findByRole('heading', { name: 'How do you debug a slow query?' }),
    ).toBeTruthy();
  });

  it('opens a finished interview on its summary', async () => {
    api.getMockInterview.mockResolvedValue(
      interview({
        status: 'completed',
        score: 81,
        answered: 2,
        summary: { strengths: ['Strong structure'], improve: ['Quantify impact'] },
        turns: [
          turn({ answer: 'a', feedback, score: 80, answeredAt: '2026-11-15T01:00:00Z' }),
          turn({
            position: 2,
            answer: 'b',
            feedback,
            score: 82,
            answeredAt: '2026-11-15T01:05:00Z',
          }),
        ],
      }),
    );
    renderSession();
    expect(await screen.findByRole('heading', { name: 'Interview summary' })).toBeTruthy();
    expect(screen.getByText('Strong structure')).toBeTruthy();
    expect(screen.getByText('Quantify impact')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review question 2' }));
    expect(
      await screen.findByRole('heading', { name: 'Tell me about a hard trade-off.' }),
    ).toBeTruthy();
  });

  it('explains a load failure', async () => {
    api.getMockInterview.mockRejectedValue(new Error('Network down'));
    renderSession();
    expect((await screen.findByRole('alert')).textContent).toBe('Network down');
  });

  it('says plainly when the interview was deleted', async () => {
    api.getMockInterview.mockRejectedValue(new ApiRequestError('mock interview not found', 404));
    renderSession();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This mock interview no longer exists. It may have been deleted.',
    );
  });

  it('never shows a 0 score for a summary that has none yet', async () => {
    api.getMockInterview.mockResolvedValue(
      interview({ status: 'completed', turns: [turn({ answeredAt: '2026-11-15T00:00:00Z' })] }),
    );
    renderSession();
    expect(await screen.findByRole('heading', { name: 'Interview summary' })).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });
});
