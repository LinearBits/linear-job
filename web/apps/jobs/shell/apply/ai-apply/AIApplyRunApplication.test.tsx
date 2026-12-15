/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AIApplyRunAnswer } from './aiApplyApi';

const api = vi.hoisted(() => ({
  getAIApplyRunAnswers: vi.fn(),
  reviewAIApplyRunAnswers: vi.fn(),
}));

vi.mock('./aiApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyApi')>()),
  ...api,
}));

import { AIApplyRunApplication } from './AIApplyRunApplication';

function answer(over: Partial<AIApplyRunAnswer>): AIApplyRunAnswer {
  return {
    key: 'k',
    label: 'Question',
    fieldType: 'text',
    options: [],
    required: false,
    answer: '',
    source: 'ai',
    review: '',
    updatedAt: '2026-11-15T00:00:00Z',
    ...over,
  };
}

describe('AIApplyRunApplication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getAIApplyRunAnswers.mockResolvedValue({
      answers: [
        answer({ key: 'years', label: 'Years of Go?', answer: '8', source: 'ai' }),
        answer({ key: 'gpa', label: 'Your GPA', source: 'none' }),
      ],
      documents: {
        tailored: true,
        coverLetter: { id: 'cl1', title: 'Acme — Engineer', body: 'Dear Acme,' },
      },
    });
  });

  afterEach(() => cleanup());

  it('shows the documents and every proposed answer', async () => {
    render(<AIApplyRunApplication runId="run-1" status="submitted" channel="browser" />);
    expect(await screen.findByText('Résumé tailored for this job')).toBeTruthy();
    expect(screen.getByText('Cover letter: Acme — Engineer')).toBeTruthy();
    expect(screen.getByText('Years of Go?')).toBeTruthy();
    expect(screen.getByText('AI draft')).toBeTruthy();
    expect(screen.getByText('Left for you')).toBeTruthy();
    expect(screen.getByText('Not answered')).toBeTruthy();
    expect(api.getAIApplyRunAnswers).toHaveBeenCalledWith('run-1', expect.any(AbortSignal));
  });

  it('names the latest résumé the runner attached, or says none was', async () => {
    api.getAIApplyRunAnswers.mockResolvedValueOnce({
      answers: [],
      documents: {
        tailored: false,
        resumeAttached: true,
        resumeSource: 'latest',
        resumeId: 'r1',
        resumeFilename: 'sam.pdf',
      },
    });
    render(<AIApplyRunApplication runId="run-1" status="submitted" channel="browser" />);
    expect(await screen.findByText('Your latest résumé · sam.pdf')).toBeTruthy();
    cleanup();
    api.getAIApplyRunAnswers.mockResolvedValueOnce({
      answers: [],
      documents: { tailored: false, resumeAttached: false },
    });
    render(<AIApplyRunApplication runId="run-2" status="submitted" channel="browser" />);
    expect(await screen.findByText('No résumé attached')).toBeTruthy();
  });

  it('marks all answers correct and reports what was saved', async () => {
    api.reviewAIApplyRunAnswers.mockResolvedValue({
      answers: [
        answer({ key: 'years', label: 'Years of Go?', answer: '8', review: 'correct' }),
        answer({ key: 'gpa', label: 'Your GPA', source: 'none' }),
      ],
      savedToLibrary: 1,
    });
    render(<AIApplyRunApplication runId="run-1" status="submitted" channel="browser" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark all correct' }));
    await waitFor(() => expect(api.reviewAIApplyRunAnswers).toHaveBeenCalledWith('run-1', {}));
    expect(await screen.findByText('Saved 1 answer to your answer library.')).toBeTruthy();
    expect(screen.getByText('Correct')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark all correct' })).toBeNull();
  });

  it('corrects one answer', async () => {
    api.reviewAIApplyRunAnswers.mockResolvedValue({
      answers: [
        answer({
          key: 'years',
          label: 'Years of Go?',
          answer: '8',
          review: 'corrected',
          correctedAnswer: '10',
        }),
      ],
      savedToLibrary: 1,
    });
    render(<AIApplyRunApplication runId="run-1" status="submitted" channel="browser" />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Correct answer to "Years of Go?"' }),
    );
    const input = screen.getByRole('textbox', { name: 'Answer for Years of Go?' });
    fireEvent.change(input, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.reviewAIApplyRunAnswers).toHaveBeenCalledWith('run-1', {
        key: 'years',
        answer: '10',
      }),
    );
    expect(await screen.findByText('10')).toBeTruthy();
    expect(screen.getByText('Corrected')).toBeTruthy();
  });

  it('holds a correction to the library rules and shows why on that answer', async () => {
    api.getAIApplyRunAnswers.mockResolvedValue({
      answers: [
        answer({
          key: 'why',
          label: 'Why us?',
          fieldType: 'textarea',
          answer: 'Your mission.',
          source: 'ai',
        }),
      ],
    });
    render(<AIApplyRunApplication runId="run-1" status="needs_user" channel="browser" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Correct answer to "Why us?"' }));
    const field = screen.getByRole('textbox', { name: 'Answer for Why us?' });
    expect(field.tagName).toBe('TEXTAREA');

    fireEvent.change(field, { target: { value: 'y'.repeat(2001) } });
    expect(screen.getByText('Keep the answer under 2,000 characters (1 over).')).toBeTruthy();
    expect(field.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(field, { target: { value: 'Your team builds [[detail]] tools.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Fill in every [[detail]] with your own words before saving.');
    expect(field.getAttribute('aria-describedby')).toBe(alert.id);
    expect(api.reviewAIApplyRunAnswers).not.toHaveBeenCalled();
    // Still being edited, and still unreviewed.
    expect(screen.getByRole('textbox', { name: 'Answer for Why us?' })).toBe(field);
    expect(screen.getByText('AI draft')).toBeTruthy();
  });

  it('shows the server refusal on the answer being corrected and leaves it unreviewed', async () => {
    api.reviewAIApplyRunAnswers.mockRejectedValue(
      new Error('Replace [Company Name] with your own words before saving.'),
    );
    render(<AIApplyRunApplication runId="run-1" status="needs_user" channel="browser" />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Correct answer to "Years of Go?"' }),
    );
    const input = screen.getByRole('textbox', { name: 'Answer for Years of Go?' });
    fireEvent.change(input, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Replace [Company Name] with your own words before saving.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(alert.id);
    expect(screen.getByText('AI draft')).toBeTruthy();
    expect(screen.queryByText('Corrected')).toBeNull();
    // Editing again clears the refusal.
    fireEvent.change(input, { target: { value: '11' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('explains an email run has no form', async () => {
    api.getAIApplyRunAnswers.mockResolvedValue({ answers: [] });
    render(<AIApplyRunApplication runId="run-2" status="submitted" channel="email" />);
    expect(await screen.findByText('Sent by email, so there was no form to fill.')).toBeTruthy();
  });
});
