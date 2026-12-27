/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { answerStarters } from '../starterTemplates';

const toast = vi.hoisted(() => ({ push: vi.fn() }));
const pageAnswers = vi.hoisted(() => vi.fn());
const suggestAnswer = vi.hoisted(() => vi.fn());
const createAnswer = vi.hoisted(() => vi.fn());
const updateAnswer = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/apply/templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('@jobs/shell/apply/templates/writingContext');
  return { useTemplateProfile: () => EMPTY_PROFILE };
});
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => toast }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  auditSavedAnswers: vi.fn().mockResolvedValue(null),
}));
vi.mock('../ai-apply/learningApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ai-apply/learningApi')>()),
  listAnswerRequests: vi.fn().mockResolvedValue({ requests: [], total: 0 }),
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/auto-apply/autoApplyApi')>()),
  pageAnswers,
  suggestAnswer,
  createAnswer,
  updateAnswer,
}));

import { resetTemplateLibrariesForTests, templateLibrary } from '@/lib/templates';
import { AnswerLibraryPanel, sortFavoritesFirst } from './AnswerLibraryPanel';

/** Runs one of an answer's secondary actions from its "⋯" menu. */
function rowAction(row: HTMLElement, label: string) {
  fireEvent.click(within(row).getByRole('button', { name: 'More answer actions' }));
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
}
import { ANSWER_CHAR_LIMIT_KEY } from './AnswerLengthMeter';

beforeEach(() => {
  localStorage.removeItem(ANSWER_CHAR_LIMIT_KEY);
  localStorage.removeItem('linearbits:jobs:ui-prefs:v1');
  resetTemplateLibrariesForTests();
  pageAnswers.mockReset();
  pageAnswers.mockResolvedValue({ answers: [], totals: {} });
  suggestAnswer.mockReset();
  createAnswer.mockReset();
  updateAnswer.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AnswerLibraryPanel', () => {
  it('requires an explicit choice and keeps custom answers editable', async () => {
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const question = await screen.findByRole('textbox', { name: 'Screening question' });
    fireEvent.change(question, {
      target: { value: 'Do you currently require employment visa sponsorship?' },
    });
    const choices = screen.getByRole('combobox', {
      name: 'Suggested answer choices',
    }) as HTMLSelectElement;
    const answer = screen.getByRole('textbox', { name: 'Answer' }) as HTMLTextAreaElement;
    expect(choices.value).toBe('');
    expect(answer.value).toBe('');
    expect((screen.getByRole('button', { name: 'Add answer' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(choices, { target: { value: 'Yes' } });
    expect(answer.value).toBe('Yes');
    expect(createAnswer).not.toHaveBeenCalled();
    fireEvent.change(answer, {
      target: { value: 'I need sponsorship for the country of this role.' },
    });
    expect(choices.value).toBe('');
    expect(answer.value).toBe('I need sponsorship for the country of this role.');
    fireEvent.change(question, { target: { value: 'An employer-specific question' } });
    expect(screen.queryByRole('combobox', { name: 'Suggested answer choices' })).toBeNull();
  });

  it('restores the question, category, and answer when undoing a sample', async () => {
    const starter = answerStarters[0]!;
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const category = (await screen.findByRole('combobox', {
      name: 'Answer category',
    })) as HTMLSelectElement;
    const question = screen.getByRole('textbox', {
      name: 'Screening question',
    }) as HTMLInputElement;
    const answer = screen.getByRole('textbox', { name: 'Answer' }) as HTMLTextAreaElement;
    fireEvent.change(category, { target: { value: 'motivation' } });
    fireEvent.change(question, { target: { value: 'My original question' } });
    fireEvent.change(answer, { target: { value: 'My original answer' } });

    fireEvent.click(screen.getByRole('button', { name: /Sample profile answers/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Use sample' }));
    expect(category.value).toBe(starter.category);
    expect(question.value).toBe(starter.question);
    expect(answer.value).toBe(starter.answer);

    const undo = toast.push.mock.calls.at(-1)?.[2]?.onClick;
    expect(undo).toBeTypeOf('function');
    await act(async () => undo());
    expect(category.value).toBe('motivation');
    expect(question.value).toBe('My original question');
    expect(answer.value).toBe('My original answer');
  });

  it('keeps newer question and answer edits when an older AI suggestion arrives', async () => {
    let finishSuggestion!: (answer: string) => void;
    suggestAnswer.mockReturnValue(
      new Promise<string>((resolve) => {
        finishSuggestion = resolve;
      }),
    );
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const question = (await screen.findByRole('textbox', {
      name: 'Screening question',
    })) as HTMLInputElement;
    const answer = screen.getByRole('textbox', { name: 'Answer' }) as HTMLTextAreaElement;
    fireEvent.change(question, { target: { value: 'Why this role?' } });
    fireEvent.change(answer, { target: { value: 'My first answer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suggest with AI' }));
    await waitFor(() => expect(suggestAnswer).toHaveBeenCalledWith('Why this role?'));

    fireEvent.change(question, { target: { value: 'Why this team?' } });
    fireEvent.change(answer, { target: { value: 'My newer answer' } });
    await act(async () => finishSuggestion('Outdated AI answer'));
    expect(question.value).toBe('Why this team?');
    expect(answer.value).toBe('My newer answer');
    expect(screen.getByText(/Your draft changed while AI was writing/)).toBeTruthy();
  });

  it('keeps a new draft typed while the previous answer is saving', async () => {
    let finishSave!: () => void;
    createAnswer.mockReturnValue(
      new Promise<void>((resolve) => {
        finishSave = resolve;
      }),
    );
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const question = (await screen.findByRole('textbox', {
      name: 'Screening question',
    })) as HTMLInputElement;
    const answer = screen.getByRole('textbox', { name: 'Answer' }) as HTMLTextAreaElement;
    fireEvent.change(question, { target: { value: 'First question' } });
    fireEvent.change(answer, { target: { value: 'First answer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add answer' }));
    await waitFor(() => expect(createAnswer).toHaveBeenCalledTimes(1));

    fireEvent.change(question, { target: { value: 'New question' } });
    fireEvent.change(answer, { target: { value: 'New answer' } });
    await act(async () => finishSave());
    expect(question.value).toBe('New question');
    expect(answer.value).toBe('New answer');
  });

  it('keeps an edited saved answer open when its earlier save finishes', async () => {
    pageAnswers.mockResolvedValue({
      answers: [
        {
          id: 'answer-1',
          category: 'general',
          question: 'Saved question',
          answer: 'Saved answer',
          isDefault: false,
        },
      ],
      totals: { general: 1 },
    });
    let finishSave!: () => void;
    updateAnswer.mockReturnValue(
      new Promise<void>((resolve) => {
        finishSave = resolve;
      }),
    );
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const row = (await screen.findByText('Saved question')).closest('li')!;
    rowAction(row, 'Edit answer');
    const question = within(row).getByRole('textbox', {
      name: 'Screening question',
    }) as HTMLInputElement;
    const answer = within(row).getByRole('textbox', { name: 'Answer' }) as HTMLTextAreaElement;
    fireEvent.change(question, { target: { value: 'First edit' } });
    fireEvent.change(answer, { target: { value: 'First answer edit' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(updateAnswer).toHaveBeenCalledWith('answer-1', {
        question: 'First edit',
        answer: 'First answer edit',
      }),
    );

    fireEvent.change(question, { target: { value: 'Newer edit' } });
    fireEvent.change(answer, { target: { value: 'Newer answer edit' } });
    await act(async () => finishSave());
    expect(question.value).toBe('Newer edit');
    expect(answer.value).toBe('Newer answer edit');
    expect(within(row).getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('does not close another answer editor when an older save finishes', async () => {
    pageAnswers.mockResolvedValue({
      answers: [
        { id: 'first', category: 'general', question: 'First question', answer: 'First answer' },
        { id: 'second', category: 'general', question: 'Second question', answer: 'Second answer' },
      ],
      totals: { general: 2 },
    });
    let finishSave!: () => void;
    updateAnswer.mockReturnValue(
      new Promise<void>((resolve) => {
        finishSave = resolve;
      }),
    );
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const first = (await screen.findByText('First question')).closest('li')!;
    const second = screen.getByText('Second question').closest('li')!;
    rowAction(first, 'Edit answer');
    fireEvent.click(within(first).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateAnswer).toHaveBeenCalledTimes(1));

    rowAction(second, 'Edit answer');
    await act(async () => finishSave());
    expect(
      (within(second).getByRole('textbox', { name: 'Screening question' }) as HTMLInputElement)
        .value,
    ).toBe('Second question');
    expect(within(second).getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('counts answer characters against a remembered form limit and flags overflow', async () => {
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const answer = await screen.findByRole('textbox', { name: 'Answer' });
    const counter = document.getElementById(answer.getAttribute('aria-describedby')!)!;
    expect(counter.textContent).toBe('0 / 500 characters');

    fireEvent.change(answer, { target: { value: 'x'.repeat(620) } });
    expect(counter.textContent).toBe('620 / 500 characters · 120 over');
    expect(
      screen.getByText(/Forms that stop at 500 characters will cut this answer off/),
    ).toBeTruthy();

    const limits = screen.getByRole('group', { name: 'Form character limit' });
    const thousand = within(limits).getByRole('button', { name: '1,000 characters' });
    fireEvent.click(thousand);
    expect(thousand.getAttribute('aria-pressed')).toBe('true');
    expect(counter.textContent).toBe('620 / 1,000 characters');
    expect(screen.queryByText(/will cut this answer off/)).toBeNull();
    expect(localStorage.getItem(ANSWER_CHAR_LIMIT_KEY)).toBe('1000');
  });

  it('marks saved answers longer than the chosen limit', async () => {
    localStorage.setItem(ANSWER_CHAR_LIMIT_KEY, '255');
    pageAnswers.mockResolvedValue({
      answers: [
        { id: 'long', category: 'general', question: 'Long one', answer: 'y'.repeat(300) },
        { id: 'short', category: 'general', question: 'Short one', answer: 'Fits.' },
      ],
      totals: { general: 2 },
    });
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const long = (await screen.findByText('Long one')).closest('li')!;
    const short = screen.getByText('Short one').closest('li')!;
    expect(within(long).getByText('300 chars · over 255')).toBeTruthy();
    expect(within(short).queryByText(/chars · over/)).toBeNull();

    rowAction(long, 'Edit answer');
    expect(within(long).getByText('300 / 255 characters · 45 over')).toBeTruthy();
  });

  it('duplicates a saved answer into the form and can undo it', async () => {
    pageAnswers.mockResolvedValue({
      answers: [
        {
          id: 'a1',
          category: 'motivation',
          question: 'Why us?',
          answer: 'Because of the mission.',
        },
      ],
      totals: { motivation: 1 },
    });
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const row = (await screen.findByText('Why us?')).closest('li')!;
    // With saved answers the form folds to one button.
    expect(screen.queryByRole('combobox', { name: 'Answer category' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add an answer' }));
    const category = screen.getByRole('combobox', { name: 'Answer category' }) as HTMLSelectElement;
    const [question] = screen.getAllByRole('textbox', {
      name: 'Screening question',
    }) as HTMLInputElement[];
    const [answer] = screen.getAllByRole('textbox', { name: 'Answer' }) as HTMLTextAreaElement[];
    fireEvent.change(question!, { target: { value: 'Draft question' } });

    rowAction(row, 'Duplicate answer');
    await waitFor(() => expect(category.value).toBe('motivation'));
    expect(question!.value).toBe('Why us?');
    expect(answer!.value).toBe('Because of the mission.');
    expect(document.activeElement).toBe(question);

    const undo = toast.push.mock.calls.at(-1)?.[2]?.onClick;
    await act(async () => undo());
    expect(category.value).toBe('general');
    expect(question!.value).toBe('Draft question');
    expect(answer!.value).toBe('');
  });

  it('favorites an answer: it lists first, survives a reload, and the Favorites pill filters', async () => {
    pageAnswers.mockResolvedValue({
      answers: [
        { id: 'a1', category: 'general', question: 'First question', answer: 'First answer' },
        { id: 'a2', category: 'general', question: 'Second question', answer: 'Second answer' },
      ],
      totals: { general: 2 },
    });
    const { unmount } = render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const questions = () =>
      screen.getAllByText(/^(First|Second) question$/).map((node) => node.textContent ?? '');
    await screen.findByText('First question');
    expect(questions()).toEqual(['First question', 'Second question']);
    // Nothing to filter yet: the pill appears with the first favorite.
    expect(screen.queryByRole('button', { name: /Favorites/ })).toBeNull();

    const second = screen.getByText('Second question').closest('li')!;
    const heart = within(second).getByRole('button', { name: 'Favorite answer' });
    expect(heart.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(heart);
    expect(heart.getAttribute('aria-pressed')).toBe('true');
    expect(questions()).toEqual(['Second question', 'First question']);
    expect(
      JSON.parse(localStorage.getItem('linearbits:jobs:ui-prefs:v1') ?? '{}').favoriteAnswers,
    ).toEqual(['a2']);

    // Stored per browser in the Jobs UI prefs: a fresh mount keeps it.
    unmount();
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    await screen.findByText('First question');
    expect(questions()).toEqual(['Second question', 'First question']);

    const favorites = screen.getByRole('button', { name: /Favorites/ });
    expect(favorites.textContent).toContain('1');
    fireEvent.click(favorites);
    expect(favorites.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('First question')).toBeNull();
    expect(await screen.findByText('Second question')).toBeTruthy();

    fireEvent.click(favorites);
    expect(await screen.findByText('First question')).toBeTruthy();
  });

  it('explains an empty favorites view in a category and offers every answer back', async () => {
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ favoriteAnswers: ['a1'] }),
    );
    pageAnswers.mockResolvedValue({
      answers: [
        { id: 'a1', category: 'general', question: 'Why us?', answer: 'The mission.' },
        { id: 'a2', category: 'compensation', question: 'Salary?', answer: 'Open.' },
      ],
      totals: { general: 1, compensation: 1 },
    });
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    await screen.findByText('Why us?');
    fireEvent.click(screen.getByRole('button', { name: /^Compensation/ }));
    fireEvent.click(screen.getByRole('button', { name: /Favorites/ }));
    expect(await screen.findByText(/No favorite answers in this view/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all answers' }));
    expect(await screen.findByText('Why us?')).toBeTruthy();
    expect(screen.getByText('Salary?')).toBeTruthy();
  });

  it('finds a favorite beyond the first page and keeps whole-library coverage while filtering', async () => {
    localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ favoriteAnswers: ['older'] }),
    );
    pageAnswers.mockImplementation(async ({ favorites }) => ({
      answers:
        favorites === 'older'
          ? [
              {
                id: 'older',
                category: 'general',
                question: 'Older favorite',
                answer: 'Saved answer',
              },
            ]
          : [
              {
                id: 'recent',
                category: 'general',
                question: 'Recent question',
                answer: 'Saved answer',
              },
            ],
      totals: { general: favorites === 'older' ? 1 : 11 },
      stats: { coveredCategories: 2, defaultCount: 12 },
    }));
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    await screen.findByText('Recent question');
    fireEvent.click(screen.getByRole('button', { name: 'Favorites 1' }));
    expect(await screen.findByText('Older favorite')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search saved answers' }), {
      target: { value: 'Older' },
    });
    await waitFor(() =>
      expect(pageAnswers).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: 'Older', favorites: 'older' }),
      ),
    );
    expect(screen.getByTitle(/Category coverage: 2\/\d+ · 12 defaults/)).toBeTruthy();
  });

  it('refreshes the latest search when an earlier save finishes', async () => {
    let finish!: () => void;
    createAnswer.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    pageAnswers.mockImplementation(async ({ search }) => ({
      answers: [
        {
          id: 'existing',
          category: 'general',
          question: search ? 'Platform work' : 'Old question',
          answer: 'Saved answer',
        },
      ],
      totals: { general: 1 },
    }));
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    await screen.findByText('Old question');
    fireEvent.click(screen.getByRole('button', { name: 'Add an answer' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Screening question' }), {
      target: { value: 'How do you collaborate?' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Answer' }), {
      target: { value: 'I share design notes for each change.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add answer' }));
    await waitFor(() => expect(createAnswer).toHaveBeenCalled());
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search saved answers' }), {
      target: { value: 'Platform' },
    });
    await screen.findByText('Platform work');
    await act(async () => finish());
    expect(pageAnswers).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'Platform' }));
    expect(screen.getByText('Platform work')).toBeTruthy();
  });

  it('keeps a written answer as a template', async () => {
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByRole('textbox', { name: 'Screening question' }), {
      target: { value: 'Why us?' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Answer' }), {
      target: { value: 'I like how you test.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save as template' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as template' });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Save/ }));
    expect(templateLibrary('jobs', 'writing').getState().items).toMatchObject([
      { title: 'Why us?', category: 'answer', payload: { body: 'I like how you test.' } },
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('confirms a newly added answer', async () => {
    createAnswer.mockResolvedValue({});
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByRole('textbox', { name: 'Screening question' }), {
      target: { value: 'Why us?' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Answer' }), {
      target: { value: 'The mission.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add answer/ }));
    await waitFor(() =>
      expect(toast.push).toHaveBeenCalledWith('Answer added to your library.', 'good'),
    );
  });

  it('copies a saved answer in one click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    pageAnswers.mockResolvedValue({
      answers: [{ id: 'a1', category: 'general', question: 'Why us?', answer: 'The mission.' }],
      totals: { general: 1 },
    });
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const row = (await screen.findByText('Why us?')).closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Copy answer' }));
    expect(writeText).toHaveBeenCalledWith('The mission.');
    await waitFor(() => expect(toast.push).toHaveBeenCalledWith('Answer copied.', 'good'));
  });
});

describe('sortFavoritesFirst', () => {
  it('holds back an answer with a [Placeholder] slot or over 2,000 characters', async () => {
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByRole('textbox', { name: 'Screening question' }), {
      target: { value: 'Why do you want to work here?' },
    });
    const answer = screen.getByRole('textbox', { name: 'Answer' });
    const add = screen.getByRole('button', { name: 'Add answer' }) as HTMLButtonElement;
    fireEvent.change(answer, { target: { value: 'I admire [Company Name] and its mission.' } });
    expect(add.disabled).toBe(true);
    expect(
      screen.getByRole('button', { name: 'Select [Company Name] in the answer' }),
    ).toBeTruthy();
    fireEvent.change(answer, { target: { value: 'é'.repeat(2003) } });
    expect(add.disabled).toBe(true);
    expect(screen.getByText('Keep the answer under 2,000 characters (3 over).')).toBeTruthy();
    expect(answer.getAttribute('aria-invalid')).toBe('true');
    // 2,000 accented characters are exactly the limit, as the server counts them.
    fireEvent.change(answer, { target: { value: 'é'.repeat(2000) } });
    expect(add.disabled).toBe(false);
    expect(createAnswer).not.toHaveBeenCalled();
  });

  it('shows why an edit could not save under that answer, in the server’s words', async () => {
    pageAnswers.mockResolvedValue({
      answers: [
        {
          id: 'a1',
          category: 'general',
          question: 'Why us?',
          answer: 'Because of the team.',
          isDefault: false,
          createdAt: '',
          updatedAt: '',
        },
      ],
      totals: { general: 1 },
    });
    updateAnswer.mockRejectedValue(new Error('Keep the question under 2,000 characters.'));
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const row = (await screen.findByText('Why us?')).closest('li')!;
    rowAction(row, 'Edit answer');
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    const alert = await within(row).findByRole('alert');
    expect(alert.textContent).toBe('Keep the question under 2,000 characters.');
  });

  it('moves favorites to the front and keeps each group in order', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    expect(sortFavoritesFirst(items, new Set(['d', 'b'])).map((item) => item.id)).toEqual([
      'b',
      'd',
      'a',
      'c',
    ]);
  });

  it('evaluates STAR story quality and displays the live STAR signal meter', async () => {
    render(
      <MemoryRouter>
        <AnswerLibraryPanel />
      </MemoryRouter>,
    );
    const answer = await screen.findByRole('textbox', { name: 'Answer' });
    fireEvent.change(answer, {
      target: {
        value:
          'When our team faced high latency during peak traffic, I architected a Redis write-through cache and reduced p99 latency by 45%.',
      },
    });
    const meter = screen.getByTestId('answer-star-meter');
    expect(meter.textContent).toContain('STAR signal (3/3):');
    expect(meter.textContent).toContain('✓ Context');
    expect(meter.textContent).toContain('✓ Action verb');
    expect(meter.textContent).toContain('✓ Quantified metric');
  });
});
