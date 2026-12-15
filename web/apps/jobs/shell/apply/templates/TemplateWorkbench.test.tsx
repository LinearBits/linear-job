/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';

const toast = { push: vi.fn() };
const createCoverLetter = vi.fn();
const createAnswer = vi.fn();

vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => toast }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => false }));
vi.mock('./useTemplateProfileName', () => ({ useTemplateProfileName: () => '' }));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/auto-apply/autoApplyApi')>()),
  createCoverLetter: (...args: unknown[]) => createCoverLetter(...args),
  createAnswer: (...args: unknown[]) => createAnswer(...args),
}));

import { templatesForStage } from './jobTemplates';
import { TemplateWorkbench } from './TemplateWorkbench';
import { TemplateComposerDialog } from './TemplateComposerDialog';
import { WritingKitToolbarProvider } from '../writing-kit/WritingKitToolbar';

/** The Writing Kit's command row slot around `children`, as the hub wires it. */
function InKit({ children }: { children: React.ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <MemoryRouter>
      <header data-testid="command-row">
        <div ref={setSlot} />
      </header>
      <main data-testid="body">
        <WritingKitToolbarProvider value={slot}>{children}</WritingKitToolbarProvider>
      </main>
    </MemoryRouter>
  );
}

function renderWorkbench(props: Partial<Parameters<typeof TemplateWorkbench>[0]> = {}) {
  return render(
    <MemoryRouter>
      <TemplateWorkbench canSave {...props} />
    </MemoryRouter>,
  );
}

function draft(): HTMLTextAreaElement {
  return screen.getByLabelText('Draft') as HTMLTextAreaElement;
}

afterEach(() => {
  cleanup();
  createCoverLetter.mockReset();
  createAnswer.mockReset();
  toast.push.mockReset();
});

describe('TemplateWorkbench', () => {
  it('fills the role, company, and names into the selected template', () => {
    renderWorkbench({
      context: { role: 'Platform Engineer', company: 'Initech', contact: 'Priya', myName: 'Sam' },
      initialFamily: 'follow_up',
    });
    expect(screen.getByRole('heading', { name: 'Checking in after applying' })).toBeTruthy();
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe(
      'Following up on my Platform Engineer application',
    );
    expect(draft().value).toMatch(/^Hi Priya,/);
    expect(draft().value).toContain('Platform Engineer role at Initech');
    expect(draft().value).toMatch(/Sam$/);
  });

  it('refills when the context changes but keeps the writer’s edits until Reset', () => {
    renderWorkbench({ initialFamily: 'follow_up' });
    fireEvent.change(screen.getByLabelText('Company'), { target: { value: 'Globex' } });
    expect(draft().value).toContain('at Globex');

    fireEvent.change(draft(), { target: { value: 'My own words' } });
    fireEvent.change(screen.getByLabelText('Company'), { target: { value: 'Hooli' } });
    expect(draft().value).toBe('My own words');

    fireEvent.click(screen.getByRole('button', { name: 'More draft actions' }));
    fireEvent.click(screen.getByRole('button', { name: /Reset/ }));
    expect(draft().value).toContain('at Hooli');
  });

  it('switches families, searches, and shows an empty state', () => {
    renderWorkbench();
    fireEvent.click(screen.getByRole('button', { name: /Offers/ }));
    const list = screen.getByRole('list', { name: 'Templates' });
    expect(within(list).getByRole('button', { name: /Negotiating the base salary/ })).toBeTruthy();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search templates' }), {
      target: { value: 'zzz-no-match' },
    });
    expect(within(list).getByText(/No templates match/)).toBeTruthy();
  });

  it('lifts the family picker and search into the Writing Kit command row', () => {
    render(
      <InKit>
        <TemplateWorkbench canSave />
      </InKit>,
    );
    const row = screen.getByTestId('command-row');
    expect(within(row).getByRole('searchbox', { name: 'Search templates' })).toBeTruthy();
    expect(
      within(screen.getByTestId('body')).queryByRole('group', { name: 'Template families' }),
    ).toBeNull();

    fireEvent.click(within(row).getByRole('button', { name: /Template family: Follow-ups/ }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Template families' })).getByRole('button', {
        name: /Offers/,
      }),
    );
    expect(within(row).getByRole('button', { name: /Template family: Offers/ })).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Templates' });
    expect(within(list).getByRole('button', { name: /Negotiating the base salary/ })).toBeTruthy();
  });

  it('keeps a composer dialog’s own controls even inside the Writing Kit', () => {
    render(
      <InKit>
        <TemplateComposerDialog status="applied" context={{}} onClose={vi.fn()} />
      </InKit>,
    );
    expect(within(screen.getByTestId('command-row')).queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('group', { name: 'Template families' })).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: 'Search templates' })).toBeTruthy();
  });

  it('starts on the suggested templates for a stage', () => {
    const suggested = templatesForStage('offer');
    renderWorkbench({ suggested });
    expect(screen.getByRole('button', { name: /Suggested/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('heading', { name: suggested[0]!.title })).toBeTruthy();
  });

  it('offers an email link with the subject and body', () => {
    renderWorkbench({ context: { contactEmail: 'pat@example.com' }, initialFamily: 'interview' });
    fireEvent.click(screen.getByRole('button', { name: 'More draft actions' }));
    const link = screen.getByRole('link', { name: /Open in email/ });
    expect(link.getAttribute('href')).toMatch(/^mailto:pat@example\.com\?subject=Confirming/);
  });

  it('previews the message with unfinished details marked and folds a handed-in role', () => {
    renderWorkbench({
      context: { role: 'SRE', company: 'Umbrella', contactEmail: 'pat@example.com' },
      initialFamily: 'follow_up',
    });
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(within(preview).getByText('Following up on my SRE application')).toBeTruthy();
    expect(within(preview).getByText('first name').tagName).toBe('MARK');
    expect(within(preview).getByText('<pat@example.com>')).toBeTruthy();
    const fill = screen.getByText('Fill in').closest('details')!;
    expect(fill.open).toBe(false);
    expect(within(fill).getByText(/SRE · Umbrella/)).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'Preview' }));
    expect(screen.getByRole('radio', { name: 'Preview' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('flags the LinkedIn character limit', () => {
    renderWorkbench({ initialTemplateId: 'networking/linkedin-note', initialFamily: 'all' });
    expect(screen.getByText(/\/ 300 characters/)).toBeTruthy();
    fireEvent.change(draft(), { target: { value: 'x'.repeat(301) } });
    expect(screen.getByText(/301 \/ 300 characters/).className).toContain('text-bad');
  });

  it('saves a finished cover letter and blocks one with fields left', async () => {
    createCoverLetter.mockResolvedValue({ id: 'cl1' });
    renderWorkbench({
      context: { role: 'SRE', company: 'Umbrella', myName: 'Sam' },
      initialTemplateId: 'cover/concise',
      initialFamily: 'cover_letter',
    });
    const save = screen.getByRole('button', { name: /Save as cover letter/ });
    expect((save as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(draft(), { target: { value: 'Dear team, I fit the SRE role. — Sam' } });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(createCoverLetter).toHaveBeenCalledTimes(1));
    expect(createCoverLetter.mock.calls[0]![0]).toMatchObject({
      title: 'Short and direct — Umbrella',
      jobTitle: 'SRE',
      jobCompany: 'Umbrella',
      body: 'Dear team, I fit the SRE role. — Sam',
    });
    await waitFor(() =>
      expect(toast.push).toHaveBeenCalledWith('Saved to your cover letters', 'good'),
    );
  });

  it('saves a finished answer into its category and hides saving for guests', async () => {
    createAnswer.mockResolvedValue({ id: 'a1' });
    const { unmount } = renderWorkbench({
      initialTemplateId: 'answer/salary',
      initialFamily: 'answer',
    });
    fireEvent.change(draft(), { target: { value: 'My range is flexible.' } });
    fireEvent.click(screen.getByRole('button', { name: /Save to answers/ }));
    await waitFor(() => expect(createAnswer).toHaveBeenCalledTimes(1));
    expect(createAnswer.mock.calls[0]![0]).toMatchObject({
      category: 'compensation',
      answer: 'My range is flexible.',
    });
    unmount();

    renderWorkbench({
      canSave: false,
      initialTemplateId: 'answer/salary',
      initialFamily: 'answer',
    });
    expect(screen.queryByRole('button', { name: /Save to answers/ })).toBeNull();
  });

  it('names a [Placeholder] slot that blocks saving and shows why a save failed', async () => {
    createAnswer.mockRejectedValueOnce(new Error('Keep the question under 2,000 characters.'));
    renderWorkbench({ initialTemplateId: 'answer/salary', initialFamily: 'answer' });
    const save = screen.getByRole('button', { name: /Save to answers/ }) as HTMLButtonElement;
    fireEvent.change(draft(), { target: { value: 'I am excited about [Company Name].' } });
    expect(save.disabled).toBe(true);
    expect(
      screen.getByText('Replace [Company Name] with your own words before saving.'),
    ).toBeTruthy();
    fireEvent.change(draft(), { target: { value: 'My range is flexible.' } });
    fireEvent.click(save);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Keep the question under 2,000 characters.',
    );
  });

  it('clears filled role and recipient context fields and exposes Download .txt', () => {
    renderWorkbench({
      context: { role: 'Staff Engineer', company: 'Globex', contact: 'Alex', myName: 'Sam' },
      initialFamily: 'follow_up',
    });
    fireEvent.click(screen.getByRole('button', { name: 'More draft actions' }));
    expect(screen.getByRole('button', { name: /Download \.txt/ })).toBeTruthy();
    const clearBtn = screen.getByTestId('template-clear-context');
    fireEvent.click(clearBtn);
    expect((screen.getByLabelText('Role') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Company') as HTMLInputElement).value).toBe('');
  });
});
