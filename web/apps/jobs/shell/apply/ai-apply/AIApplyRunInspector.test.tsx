/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import type { AIApplyRun, AIApplyRunAnswers, SiteAccount } from './aiApplyApi';

const api = vi.hoisted(() => ({
  revealSiteAccountPassword: vi.fn(),
  updateSiteAccountPassword: vi.fn(),
  getAIApplyRunAnswers: vi.fn(async (): Promise<AIApplyRunAnswers> => ({ answers: [] })),
  reviewAIApplyRunAnswers: vi.fn(),
}));
const answerApi = vi.hoisted(() => ({
  suggestAnswer: vi.fn(),
  createAnswer: vi.fn(),
}));

const answerAIApplyRun = vi.hoisted(() => vi.fn());
vi.mock('./aiApplyReviewApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyReviewApi')>()),
  answerAIApplyRun,
}));
vi.mock('./aiApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyApi')>()),
  ...api,
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/auto-apply/autoApplyApi')>()),
  ...answerApi,
}));

import { AIApplyRunInspector } from './AIApplyRunInspector';

function makeRun(over: Partial<AIApplyRun> = {}): AIApplyRun {
  return {
    id: 'run-1',
    applicationId: 'app-1',
    jobId: 'job-1',
    origin: 'manual',
    channel: 'browser',
    jobTitle: 'Staff Backend Engineer',
    jobCompany: 'Acme',
    atsProvider: 'workday',
    siteKey: 'workday:acme.wd5.myworkdayjobs.com',
    applyUrl: 'https://acme.wd5.myworkdayjobs.com/jobs/1',
    status: 'needs_user',
    reason: 'unknown-field:Do you require visa sponsorship?',
    attempts: 1,
    totalAttempts: 1,
    creditCharged: false,
    queuedAt: '2026-11-10T12:00:00Z',
    updatedAt: '2026-11-10T12:05:00Z',
    steps: [{ at: '2026-11-10T12:03:00Z', step: 'fill', detail: 'Reached custom question' }],
    ...over,
  };
}

function makeAccount(over: Partial<SiteAccount> = {}): SiteAccount {
  return {
    id: 'acct-1',
    siteKey: 'workday:acme.wd5.myworkdayjobs.com',
    siteLabel: 'Acme (Workday)',
    loginUrl: 'https://acme.wd5.myworkdayjobs.com/login',
    username: 'sam.k2x9@careers.linearbits.com',
    status: 'verified',
    createdBy: 'ai',
    createdAt: '2026-11-01T10:00:00Z',
    updatedAt: '2026-11-01T10:00:00Z',
    ...over,
  };
}

describe('AIApplyRunInspector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // A server without the answer endpoint.
    answerAIApplyRun.mockResolvedValue(null);
  });

  const LONG_QUESTION =
    'Describe a time you led a migration of a critical production system, what you measured before and after it, and what you would change if you did it again today';
  const openRow = (over: Partial<AIApplyRunAnswers['answers'][number]> = {}) => ({
    key: 'q',
    label: LONG_QUESTION,
    fieldType: 'textarea',
    options: [],
    required: true,
    answer: '',
    source: 'none' as const,
    review: '' as const,
    updatedAt: '2026-11-10T12:00:00Z',
    ...over,
  });

  function renderBlocked(over: Partial<AIApplyRun> = {}) {
    const props = {
      onAction: vi.fn(),
      onAnswerSaved: vi.fn(),
      onRunApproved: vi.fn(),
    };
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun({ reason: `unknown-field:${LONG_QUESTION.slice(0, 90)}`, ...over })}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
          {...props}
        />
      </MemoryRouter>,
    );
    return props;
  }

  it('keeps the answer with the run under the full question and puts it back in the queue', async () => {
    api.getAIApplyRunAnswers.mockResolvedValue({ answers: [openRow({ reusable: true })] });
    answerAIApplyRun.mockResolvedValue(makeRun({ status: 'queued' }));
    const { onAction, onAnswerSaved, onRunApproved } = renderBlocked();
    fireEvent.change(await screen.findByLabelText('Your reusable answer'), {
      target: { value: 'I moved billing to a new database.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer & Retry' }));
    await waitFor(() => expect(onRunApproved).toHaveBeenCalled());
    expect(answerAIApplyRun).toHaveBeenCalledWith('run-1', {
      question: LONG_QUESTION,
      answer: 'I moved billing to a new database.',
      saveToLibrary: true,
    });
    expect(onAnswerSaved).toHaveBeenCalledWith(
      LONG_QUESTION,
      'Answer saved for this job and in your Answer Library. Staff Backend Engineer is back in the queue.',
    );
    expect(answerApi.createAnswer).not.toHaveBeenCalled();
    expect(onAction).not.toHaveBeenCalled();
  });

  it('files the answer under the category the candidate picks', async () => {
    api.getAIApplyRunAnswers.mockResolvedValue({ answers: [openRow({ reusable: true })] });
    answerAIApplyRun.mockResolvedValue(makeRun({ status: 'queued' }));
    renderBlocked();
    fireEvent.change(await screen.findByLabelText('Your reusable answer'), {
      target: { value: 'Yes, within the EU.' },
    });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'relocation' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer & Retry' }));
    await waitFor(() =>
      expect(answerAIApplyRun.mock.calls[0]?.[1]).toMatchObject({ category: 'relocation' }),
    );
  });

  it('keeps an answer about this employer out of the library', async () => {
    api.getAIApplyRunAnswers.mockResolvedValue({ answers: [openRow({ reusable: false })] });
    answerAIApplyRun.mockResolvedValue(makeRun({ status: 'queued' }));
    const { onAnswerSaved } = renderBlocked();
    fireEvent.change(await screen.findByLabelText('Your answer, for this job only'), {
      target: { value: 'I use your product every day.' },
    });
    expect(screen.queryByRole('button', { name: 'Save to Answer Library' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save answer & Retry' }));
    await waitFor(() =>
      expect(onAnswerSaved).toHaveBeenCalledWith(
        LONG_QUESTION,
        'Answer saved for this job only. Staff Backend Engineer is back in the queue.',
      ),
    );
    expect(answerAIApplyRun.mock.calls[0]?.[1]).toMatchObject({ saveToLibrary: false });
  });

  it('says a file is missing instead of asking for a typed answer', () => {
    renderBlocked({
      reason: 'unknown-field:Transcript',
      steps: [{ at: '2026-11-10T12:03:00Z', step: 'upload', detail: 'No file for Transcript' }],
    });
    expect(screen.queryByLabelText('Your reusable answer')).toBeNull();
    expect(screen.getAllByText(/file for “Transcript”/).length).toBeGreaterThan(0);
  });

  afterEach(() => {
    cleanup();
  });

  it('never shows the previous run’s answers under the next run', async () => {
    api.getAIApplyRunAnswers
      .mockResolvedValueOnce({
        answers: [
          {
            key: 'years',
            label: 'Years of Go?',
            fieldType: 'text',
            options: [],
            required: false,
            answer: '8',
            source: 'ai',
            review: '',
            updatedAt: '2026-11-15T00:00:00Z',
          },
        ],
      })
      .mockReturnValueOnce(new Promise<AIApplyRunAnswers>(() => {}));
    const props = {
      accounts: [],
      busy: null,
      now: Date.parse('2026-11-10T12:06:00Z'),
      onAction: vi.fn(),
      onFocusTab: vi.fn().mockResolvedValue(undefined),
      onOpenSetup: vi.fn(),
      onAccountsChanged: vi.fn(),
      onAnswerSaved: vi.fn(),
    };
    const view = render(
      <MemoryRouter>
        <AIApplyRunInspector {...props} run={makeRun({ status: 'submitted' })} />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Years of Go?')).toBeTruthy();
    view.rerender(
      <MemoryRouter>
        <AIApplyRunInspector
          {...props}
          run={makeRun({ id: 'run-2', applicationId: 'app-2', status: 'submitted' })}
        />
      </MemoryRouter>,
    );
    expect(api.getAIApplyRunAnswers).toHaveBeenLastCalledWith('run-2', expect.any(AbortSignal));
    expect(screen.queryByText('Years of Go?')).toBeNull();
  });

  it('drafts with AI, saves to Answer Library, and re-queues an unknown-field blocker', async () => {
    answerApi.suggestAnswer.mockResolvedValue('No sponsorship required now or in the future.');
    answerApi.createAnswer.mockResolvedValue({ id: 'ans-1' });
    const onAction = vi.fn();
    const onAnswerSaved = vi.fn();

    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun()}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={onAction}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
          onAnswerSaved={onAnswerSaved}
        />
      </MemoryRouter>,
    );

    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    expect(within(inspector).getByText(/Do you require visa sponsorship\?/)).toBeTruthy();

    fireEvent.click(within(inspector).getByRole('button', { name: 'Draft with AI' }));
    await waitFor(() =>
      expect(answerApi.suggestAnswer).toHaveBeenCalledWith(
        'Do you require visa sponsorship?',
        'job-1',
      ),
    );
    const textarea = within(inspector).getByLabelText(
      'Your reusable answer',
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe('No sponsorship required now or in the future.');

    fireEvent.click(within(inspector).getByRole('button', { name: 'Save answer & Retry' }));
    await waitFor(() =>
      expect(answerApi.createAnswer).toHaveBeenCalledWith({
        category: 'general',
        question: 'Do you require visa sponsorship?',
        answer: 'No sponsorship required now or in the future.',
      }),
    );
    expect(onAnswerSaved).toHaveBeenCalledWith('Do you require visa sponsorship?');
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ id: 'run-1' }), 'retry');
  });

  it('counts an answer as unsaved only until it is in the library', async () => {
    answerApi.createAnswer.mockResolvedValue({ id: 'ans-1' });
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun({ channel: 'email' })}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={vi.fn()}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
        />
      </MemoryRouter>,
    );
    const answer = screen.getByLabelText('Your reusable answer');
    fireEvent.change(answer, { target: { value: 'No sponsorship needed ' } });
    expect(hasUnsavedEdits()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save to Answer Library' }));
    await screen.findByText('Saved to your Answer Library.');
    expect(hasUnsavedEdits()).toBe(false);

    fireEvent.change(answer, { target: { value: 'No sponsorship needed now or later' } });
    expect(hasUnsavedEdits()).toBe(true);
  });

  it('keeps an unfinished or refused answer out of the library and does not retry', async () => {
    const onAction = vi.fn();
    const onAnswerSaved = vi.fn();
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun()}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={onAction}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
          onAnswerSaved={onAnswerSaved}
        />
      </MemoryRouter>,
    );
    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    const textarea = within(inspector).getByLabelText('Your reusable answer');
    fireEvent.change(textarea, { target: { value: 'Yes, at [Company Name].' } });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Save answer & Retry' }));
    const alert = await within(inspector).findByRole('alert');
    expect(alert.textContent).toBe('Replace [Company Name] with your own words before saving.');
    expect(textarea.getAttribute('aria-invalid')).toBe('true');
    expect(textarea.getAttribute('aria-describedby')).toBe(alert.id);
    expect(answerApi.createAnswer).not.toHaveBeenCalled();

    answerApi.createAnswer.mockRejectedValueOnce(
      new Error('Keep the answer under 2,000 characters.'),
    );
    fireEvent.change(textarea, { target: { value: 'No sponsorship needed.' } });
    expect(within(inspector).queryByRole('alert')).toBeNull();
    fireEvent.click(within(inspector).getByRole('button', { name: 'Save answer & Retry' }));
    expect((await within(inspector).findByRole('alert')).textContent).toBe(
      'Keep the answer under 2,000 characters.',
    );
    expect(textarea.getAttribute('aria-invalid')).toBe('true');
    // The run's question stays unanswered: no retry, nothing reported saved.
    expect(onAction).not.toHaveBeenCalled();
    expect(onAnswerSaved).not.toHaveBeenCalled();
  });

  it('keeps Save answer & Retry as the one filled button in the needs-answer state', () => {
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun()}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={vi.fn()}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
        />
      </MemoryRouter>,
    );
    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    const filled = (name: string) =>
      within(inspector).getByRole('button', { name }).className.includes('bg-[var(--accent)]');
    expect(filled('Save answer & Retry')).toBe(true);
    expect(filled('I finished it')).toBe(false);
  });

  it('says plainly when AI returns no draft, and offers no retry an applied application cannot take', async () => {
    answerApi.suggestAnswer.mockResolvedValue('');
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun({ applicationStatus: 'applied' })}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={vi.fn()}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
        />
      </MemoryRouter>,
    );
    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Draft with AI' }));
    expect((await within(inspector).findByRole('alert')).textContent).toMatch(
      /AI isn't available right now/,
    );
    expect(within(inspector).queryByRole('button', { name: 'Save answer & Retry' })).toBeNull();
    expect(within(inspector).queryByRole('button', { name: 'Retry run' })).toBeNull();
    expect(within(inspector).getByRole('button', { name: 'Save to Answer Library' })).toBeTruthy();
  });

  it('reveals and updates a matching SiteAccount credential on an account blocker', async () => {
    api.revealSiteAccountPassword.mockResolvedValue('secret-pass-1');
    api.updateSiteAccountPassword.mockResolvedValue(makeAccount());
    const onAccountsChanged = vi.fn();

    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun({
            reason: 'account-site',
            siteKey: 'workday:acme.wd5.myworkdayjobs.com',
          })}
          accounts={[makeAccount()]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={vi.fn()}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={onAccountsChanged}
        />
      </MemoryRouter>,
    );

    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    expect(within(inspector).getByText('Acme (Workday)')).toBeTruthy();
    fireEvent.click(
      within(inspector).getByRole('button', { name: /Show inspector password for Acme/i }),
    );
    expect(await within(inspector).findByText('secret-pass-1')).toBeTruthy();

    fireEvent.click(within(inspector).getByRole('button', { name: 'Update saved password' }));
    fireEvent.change(within(inspector).getByLabelText('Updated site password'), {
      target: { value: 'updated-secret-9' },
    });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Save password' }));

    await waitFor(() =>
      expect(api.updateSiteAccountPassword).toHaveBeenCalledWith('acct-1', 'updated-secret-9'),
    );
    expect(onAccountsChanged).toHaveBeenCalled();
  });

  it('requires explicit confirmation before retrying an uncertain-submit run', () => {
    const onAction = vi.fn();
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun({ reason: 'uncertain-submit' })}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={onAction}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
        />
      </MemoryRouter>,
    );

    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    const confirmBtn = within(inspector).getByRole('button', {
      name: 'Confirm & Retry',
    }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    fireEvent.click(
      within(inspector).getByRole('checkbox', { name: /I checked.*was not submitted/i }),
    );
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ id: 'run-1' }), 'retry', true);
  });

  it('displays categorized root-cause triage and copies diagnostic summary', async () => {
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun()}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={vi.fn()}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
        />
      </MemoryRouter>,
    );
    const triage = screen.getByTestId('ai-apply-root-cause-triage');
    expect(triage.textContent).toContain('Custom screening question');
    expect(triage.textContent).toContain('~30 sec');
    const copyBtn = screen.getByTestId('copy-run-diagnostic');
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    fireEvent.click(copyBtn);
    await waitFor(() => expect(copyBtn.textContent).toBe('Copy blocked. Try again'));
    fireEvent.click(copyBtn);
    await waitFor(() => expect(copyBtn.textContent).toBe('Copied diagnostic'));
    vi.unstubAllGlobals();
  });

  it('offers one-click consent with a retry on a privacy-notice blocker', () => {
    const onAllowConsents = vi.fn();
    const run = makeRun({
      reason: 'consent',
      steps: [{ at: '2026-11-10T12:03:00Z', step: 'fill' }],
    });
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={run}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={vi.fn()}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
          onAllowConsents={onAllowConsents}
        />
      </MemoryRouter>,
    );
    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Allow notices & retry' }));
    expect(onAllowConsents).toHaveBeenCalledWith(expect.objectContaining({ id: 'run-1' }));
  });

  it('shows a sent run as confirmed with its proof one click away', () => {
    const onViewProof = vi.fn();
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun({
            status: 'submitted',
            reason: '',
            confirmation: 'Thanks for applying to Acme',
          })}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={vi.fn()}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
          onViewProof={onViewProof}
        />
      </MemoryRouter>,
    );
    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    expect(within(inspector).getByText('Thanks for applying to Acme')).toBeTruthy();
    // A sent run has nothing left to fix or cancel.
    expect(within(inspector).queryByRole('button', { name: /Cancel run|Retry run/ })).toBeNull();
    fireEvent.click(within(inspector).getByRole('button', { name: /Proof/ }));
    expect(onViewProof).toHaveBeenCalledWith(expect.objectContaining({ id: 'run-1' }));
  });

  it('asks a canceled run that reached Submit to be checked before it can run again', () => {
    const onAction = vi.fn();
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun({
            status: 'canceled',
            reason: 'canceled by you',
            steps: [{ at: '2026-11-10T12:03:00Z', step: 'submit' }],
          })}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={onAction}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
        />
      </MemoryRouter>,
    );
    const inspector = screen.getByRole('complementary', { name: 'Run inspector' });
    expect(
      (within(inspector).getByRole('button', { name: 'Confirm & Retry' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(within(inspector).getByRole('button', { name: 'It was submitted' }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ id: 'run-1' }), 'complete');
  });

  it('copies sanitized diagnostic bundle including URL path and channel metadata', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(
      <MemoryRouter>
        <AIApplyRunInspector
          run={makeRun({ applyUrl: 'https://acme.wd5.myworkdayjobs.com/jobs/1?secret=token' })}
          accounts={[]}
          busy={null}
          now={Date.parse('2026-11-10T12:06:00Z')}
          onAction={vi.fn()}
          onFocusTab={vi.fn().mockResolvedValue(undefined)}
          onOpenSetup={vi.fn()}
          onAccountsChanged={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('copy-run-diagnostic'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied).toContain('URL: https://acme.wd5.myworkdayjobs.com/jobs/1');
    expect(copied).not.toContain('secret=token');
    expect(copied).toContain('Channel: browser (manual)');
  });
});
