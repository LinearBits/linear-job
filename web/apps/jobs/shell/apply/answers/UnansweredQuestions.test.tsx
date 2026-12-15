/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  listAnswerRequests: vi.fn(),
  answerAnswerRequest: vi.fn(),
  dismissAnswerRequest: vi.fn(),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('../ai-apply/learningApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ai-apply/learningApi')>()),
  ...api,
}));

import { UnansweredQuestions } from './UnansweredQuestions';

const gpa = {
  key: 'what is your gpa',
  label: 'What is your GPA?',
  fieldType: 'text',
  options: [],
  seenCount: 3,
  lastJobTitle: 'Engineer',
  lastCompany: 'Acme',
  lastSeenAt: '2026-11-15T00:00:00Z',
};
const scale = {
  ...gpa,
  key: 'what scale is your gpa out of',
  label: 'What scale is your GPA out of?',
  options: ['4.0', '5.0', '10'],
  seenCount: 1,
};

describe('UnansweredQuestions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.answerAnswerRequest.mockResolvedValue(undefined);
    api.dismissAnswerRequest.mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());

  it('renders nothing when every question is answered', async () => {
    api.listAnswerRequests.mockResolvedValue({ requests: [], total: 0 });
    const { container } = render(<UnansweredQuestions />);
    await waitFor(() => expect(api.listAnswerRequests).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('saves an answer to the library and refreshes', async () => {
    api.listAnswerRequests
      .mockResolvedValueOnce({ requests: [gpa, scale], total: 2 })
      .mockResolvedValue({ requests: [scale], total: 1 });
    const onAnswered = vi.fn();
    render(<UnansweredQuestions onAnswered={onAnswered} />);
    expect(await screen.findByText('2 application questions are still unanswered')).toBeTruthy();
    expect(screen.getByText('Asked on 3 applications')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('What is your GPA?'), { target: { value: '3.8' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save answer' })[0]!);
    await waitFor(() =>
      expect(api.answerAnswerRequest).toHaveBeenCalledWith({
        key: 'what is your gpa',
        question: 'What is your GPA?',
        answer: '3.8',
      }),
    );
    expect(await screen.findByText('1 application question is still unanswered')).toBeTruthy();
    expect(onAnswered).toHaveBeenCalled();
  });

  it('offers the form options and lets a question be dismissed', async () => {
    api.listAnswerRequests
      .mockResolvedValueOnce({ requests: [scale], total: 1 })
      .mockResolvedValue({ requests: [], total: 0 });
    render(<UnansweredQuestions />);
    const select = await screen.findByLabelText('What scale is your GPA out of?');
    expect(select.tagName).toBe('SELECT');
    fireEvent.click(screen.getByRole('button', { name: 'Not relevant' }));
    await waitFor(() => expect(api.dismissAnswerRequest).toHaveBeenCalledWith(scale.key));
    await waitFor(() => expect(screen.queryByText(/still unanswered/)).toBeNull());
  });

  it('shows a failed initial read and retries instead of claiming no unanswered questions', async () => {
    api.listAnswerRequests
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ requests: [gpa], total: 1 });
    render(<UnansweredQuestions />);
    expect(
      await screen.findByText('Could not load unanswered application questions.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByLabelText('What is your GPA?')).toBeTruthy();
    expect(screen.queryByText('Could not load unanswered application questions.')).toBeNull();
  });

  it('retains known questions when a focus refresh fails', async () => {
    api.listAnswerRequests
      .mockResolvedValueOnce({ requests: [gpa], total: 1 })
      .mockRejectedValue(new Error('offline'));
    render(<UnansweredQuestions />);
    await screen.findByLabelText('What is your GPA?');
    fireEvent(window, new Event('focus'));
    expect(
      await screen.findByText('Could not load unanswered application questions.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('What is your GPA?')).toBeTruthy();
  });

  it('holds an answer to the library rules and shows why inline', async () => {
    const motivation = {
      ...gpa,
      key: 'why do you want to work here',
      label: 'Why do you want to work here?',
      fieldType: 'textarea',
    };
    api.listAnswerRequests.mockResolvedValue({ requests: [motivation], total: 1 });
    render(<UnansweredQuestions />);
    const field = await screen.findByLabelText('Why do you want to work here?');
    // A long-answer question gets room to write.
    expect(field.tagName).toBe('TEXTAREA');

    fireEvent.change(field, { target: { value: 'x'.repeat(2003) } });
    // The length rule shows while typing, without interrupting a screen reader.
    expect(screen.getByText('Keep the answer under 2,000 characters (3 over).')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Keep the answer under 2,000 characters (3 over).',
    );

    fireEvent.change(field, { target: { value: 'I admire [Company Name] for its tools.' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Replace [Company Name] with your own words before saving.',
    );

    fireEvent.change(field, { target: { value: 'Your team builds [[detail]] tools.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Fill in every [[detail]] with your own words before saving.',
    );
    expect(api.answerAnswerRequest).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').id).toBe(field.getAttribute('aria-describedby'));
  });

  it('shows the server refusal next to the answer and keeps the question', async () => {
    api.listAnswerRequests.mockResolvedValue({ requests: [gpa], total: 1 });
    api.answerAnswerRequest.mockRejectedValue(new Error('Keep the answer under 2,000 characters.'));
    render(<UnansweredQuestions />);
    fireEvent.change(await screen.findByLabelText('What is your GPA?'), {
      target: { value: '3.8' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Keep the answer under 2,000 characters.',
    );
    expect(screen.getByLabelText('What is your GPA?')).toBeTruthy();
    expect(api.listAnswerRequests).toHaveBeenCalledTimes(1);
  });
});
