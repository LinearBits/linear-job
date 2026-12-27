/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/shell/ToastProvider';
import { AnswerLibraryPanel } from './AnswerLibraryPanel';

const mockPageAnswers = vi.fn();
const mockEnrichAnswersFromResume = vi.fn();

vi.mock('@jobs/shell/apply/templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('@jobs/shell/apply/templates/writingContext');
  return { useTemplateProfile: () => EMPTY_PROFILE };
});
vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

vi.mock('@jobs/hooks/useJobsUiPrefs', () => ({
  useJobsUiPrefs: () => ({
    prefs: { favoriteAnswers: [], density: 'comfortable' },
    update: vi.fn(),
  }),
}));

vi.mock('./UnansweredQuestions', () => ({
  UnansweredQuestions: () => null,
}));

vi.mock('./AnswerAuditCard', () => ({
  AnswerAuditCard: () => null,
}));

vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  pageAnswers: (...args: unknown[]) => mockPageAnswers(...args),
  enrichAnswersFromResume: (...args: unknown[]) => mockEnrichAnswersFromResume(...args),
  createAnswer: vi.fn(),
  updateAnswer: vi.fn(),
  deleteAnswer: vi.fn(),
  suggestAnswer: vi.fn(),
}));

describe('AnswerLibraryPanel résumé enrichment', () => {
  beforeEach(() => {
    mockPageAnswers.mockReset();
    mockEnrichAnswersFromResume.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('fills blank starter answers from the parsed résumé and shows provenance badges', async () => {
    mockPageAnswers
      .mockResolvedValueOnce({
        answers: [],
        totals: {},
      })
      .mockResolvedValueOnce({
        answers: [
          {
            id: 'ans-first',
            category: 'general',
            question: 'First Name',
            answer: 'Ada',
            isDefault: true,
            createdAt: '2026-11-19T00:00:00Z',
            updatedAt: '2026-11-19T00:00:00Z',
          },
          {
            id: 'ans-custom',
            category: 'general',
            question: 'Custom Question',
            answer: 'My manual answer',
            isDefault: false,
            createdAt: '2026-11-19T00:00:00Z',
            updatedAt: '2026-11-19T00:00:00Z',
          },
        ],
        totals: { general: 2 },
      });

    mockEnrichAnswersFromResume.mockResolvedValue({
      profile: {
        profileId: 'p-1',
        fullName: 'Ada Lovelace',
        extra: {
          resumeEnrichment: {
            inferredAnswerIds: ['ans-first'],
          },
        },
      },
      enrichment: {
        profileFieldsFilled: ['fullName'],
        answersCreated: 1,
        answerQuestions: ['First Name'],
        preferencesFilled: ['titles'],
      },
    });

    render(
      <MemoryRouter>
        <ToastProvider>
          <AnswerLibraryPanel />
        </ToastProvider>
      </MemoryRouter>,
    );

    const fillBtn = await screen.findByRole('button', { name: /Fill from résumé/i });
    fireEvent.click(fillBtn);

    await waitFor(() => expect(mockEnrichAnswersFromResume).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('First Name')).toBeTruthy();
    expect(screen.getByText('Ada')).toBeTruthy();
    expect(screen.getByText('Inferred from résumé')).toBeTruthy();
    expect(screen.getAllByText('Inferred from résumé')).toHaveLength(1);
  });
});
