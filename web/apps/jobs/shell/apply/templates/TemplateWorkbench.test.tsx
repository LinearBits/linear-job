/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';

const toast = { push: vi.fn() };
const createCoverLetter = vi.fn();
const createAnswer = vi.fn();

vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => toast }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => false }));
const writer = vi.hoisted(() => ({ current: {} as Record<string, string> }));
vi.mock('./useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('./writingContext');
  return { useTemplateProfile: () => ({ ...EMPTY_PROFILE, ...writer.current }) };
});
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/auto-apply/autoApplyApi')>()),
  createCoverLetter: (...args: unknown[]) => createCoverLetter(...args),
  createAnswer: (...args: unknown[]) => createAnswer(...args),
}));

import { resetTemplateLibrariesForTests, templateLibrary } from '@/lib/templates';
import { templatesForStage } from './jobTemplates';
import type { LibraryFilter } from './libraryFilters';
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

type WorkbenchProps = Omit<
  Partial<Parameters<typeof TemplateWorkbench>[0]>,
  'view' | 'onViewChange'
> & { filter?: LibraryFilter; templateId?: string };

/** The page keeps the filter and the open template in the address; this keeps them in state. */
function Workbench({ filter = 'all', templateId, ...props }: WorkbenchProps) {
  const [view, setView] = useState<Parameters<typeof TemplateWorkbench>[0]['view']>({
    filter,
    templateId: templateId ?? null,
  });
  return <TemplateWorkbench canSave {...props} view={view} onViewChange={setView} />;
}

function renderWorkbench(props: WorkbenchProps = {}) {
  return render(
    <MemoryRouter>
      <Workbench {...props} />
    </MemoryRouter>,
  );
}

const field = (name: string | RegExp) =>
  within(screen.getByRole('region', { name: 'Details to fill in' })).getByRole('textbox', {
    name,
  }) as HTMLInputElement;
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const editText = () => fireEvent.click(screen.getByRole('radio', { name: 'Edit text' }));

function draft(): HTMLTextAreaElement {
  return screen.getByLabelText('Draft') as HTMLTextAreaElement;
}

afterEach(() => {
  cleanup();
  createCoverLetter.mockReset();
  createAnswer.mockReset();
  toast.push.mockReset();
  writer.current = {};
  window.localStorage.clear();
  resetTemplateLibrariesForTests();
});

describe('the gallery', () => {
  it('filters by family, searches, and says when nothing matches', () => {
    renderWorkbench();
    const families = screen.getByRole('group', { name: 'Template families' });
    fireEvent.click(within(families).getByRole('button', { name: /Offers/ }));
    expect(screen.getByRole('button', { name: /^Asking for more base pay/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Checking in after applying/ })).toBeNull();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search templates' }), {
      target: { value: 'zzz-no-match' },
    });
    expect(screen.getByText(/No templates match “zzz-no-match” in Offers/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Search all templates' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('list', { name: 'Screening answers' })).toBeTruthy();
  });

  it('shows a first look at long families and the whole family on demand', () => {
    renderWorkbench();
    const answers = () => screen.getByRole('region', { name: 'Screening answers' });
    expect(within(answers()).getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(within(answers()).getByRole('button', { name: 'Show all Screening answers' }));
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(200);
  });

  it('starts on what fits the application’s stage', () => {
    const fits = templatesForStage('offer');
    renderWorkbench({ filter: 'fits', fits });
    expect(
      screen.getByRole('button', { name: /^Fits this stage/ }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getAllByRole('listitem')).toHaveLength(fits.length);
  });

  it('stars, makes a built-in template yours, and undoes a delete', () => {
    renderWorkbench({ filter: 'offer' });
    fireEvent.click(screen.getByRole('button', { name: 'Star Asking for more base pay' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make Asking for more base pay yours' }));
    const [mine] = templateLibrary('jobs', 'writing').getState().items;
    expect(mine).toMatchObject({ category: 'offer', basedOn: 'offer/negotiate-base' });

    fireEvent.click(screen.getByRole('button', { name: /^Starred/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /^Yours/ }));
    fireEvent.click(screen.getByRole('button', { name: `Actions for ${mine!.title}` }));
    fireEvent.click(screen.getByRole('button', { name: /^Delete/ }));
    expect(screen.getByText(/Nothing of yours yet/)).toBeTruthy();
    const [, , action] = toast.push.mock.lastCall as [string, string, { onClick: () => void }];
    act(() => action.onClick());
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('writes a new template and opens it', async () => {
    renderWorkbench({ filter: 'networking' });
    fireEvent.click(screen.getByRole('button', { name: 'New template' }));
    const dialog = screen.getByRole('dialog', { name: 'New template' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Name/ }), {
      target: { value: 'Coffee note' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Text/ }), {
      target: { value: 'Hi {{contact}}, coffee on me at {{cafe}}?' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Save/ }));
    expect(await screen.findByRole('heading', { name: 'Coffee note' })).toBeTruthy();
    type(/cafe/i, 'Blue Door');
    expect(draft().value).toContain('coffee on me at Blue Door?');
  });

  it('lifts the family picker and search into the Writing Kit command row', () => {
    render(
      <InKit>
        <Workbench />
      </InKit>,
    );
    const row = screen.getByTestId('command-row');
    expect(within(row).getByRole('searchbox', { name: 'Search templates' })).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: /Template family: All templates/ }));
    const menus = screen.getAllByRole('group', { name: 'Template families' });
    fireEvent.click(within(menus.at(-1)!).getByRole('button', { name: /Offers/ }));
    expect(within(row).getByRole('button', { name: /Template family: Offers/ })).toBeTruthy();
  });

  it('keeps a composer dialog’s own controls even inside the Writing Kit', () => {
    render(
      <InKit>
        <TemplateComposerDialog status="applied" context={{}} onClose={vi.fn()} />
      </InKit>,
    );
    expect(within(screen.getByTestId('command-row')).queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('searchbox', { name: 'Search templates' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Fits this stage/ }).getAttribute('aria-pressed'),
    ).toBe('true');
  });
});

describe('the writer', () => {
  it('fills the role, company and names, and says where they came from', () => {
    writer.current = { name: 'Sam Lee' };
    renderWorkbench({
      context: { role: 'Platform Engineer', company: 'Initech', contact: 'Priya' },
      templateId: 'follow-up/one-week',
    });
    expect(screen.getByRole('heading', { name: 'Checking in after applying' })).toBeTruthy();
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toContain(
      'Platform Engineer',
    );
    expect(draft().value).toMatch(/^Hi Priya,/);
    expect(draft().value).toContain('Initech');
    expect(draft().value).toMatch(/Sam Lee$/);
    const form = screen.getByRole('region', { name: 'Details to fill in' });
    expect(within(form).getAllByText('From this job').length).toBeGreaterThan(0);
    expect(within(form).getByText('From your profile')).toBeTruthy();
  });

  it('leads from a gap in the text, or in the subject, to its field', () => {
    renderWorkbench({ templateId: 'follow-up/withdraw' });
    const text = screen.getByRole('region', { name: 'Your text' });
    const gaps = within(text).getAllByRole('button', { name: 'Add job title' });
    expect(gaps.length).toBeGreaterThan(1);
    fireEvent.click(gaps[0]!);
    expect(document.activeElement).toBe(field(/^Job title/));
    type(/^Job title/, 'Nurse');
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe(
      'Withdrawing from the Nurse process',
    );
  });

  it('keeps words changed by hand, still fills the gaps in them, and asks before it rewrites', () => {
    renderWorkbench({ templateId: 'follow-up/withdraw' });
    editText();
    fireEvent.change(draft(), { target: { value: 'I am leaving. [[Job title]] was close.' } });
    type(/^Job title/, 'Nurse');
    expect(draft().value).toBe('I am leaving. Nurse was close.');
    expect(screen.queryByRole('button', { name: 'Write it again' })).toBeNull();

    type(/^Reason/, 'we are moving abroad');
    expect(draft().value).toBe('I am leaving. Nurse was close.');
    fireEvent.click(screen.getByRole('button', { name: 'Write it again' }));
    expect(draft().value).toContain('because we are moving abroad');

    const [, , action] = toast.push.mock.lastCall as [string, string, { onClick: () => void }];
    act(() => action.onClick());
    expect(draft().value).toBe('I am leaving. Nurse was close.');
  });

  it('starts each template with its own answers and keeps the ones already given', () => {
    renderWorkbench({ filter: 'offer', templateId: 'offer/decline' });
    type(/^Job title/, 'Nurse');
    type(/^Reason/, 'I have accepted another role');
    fireEvent.click(screen.getByRole('button', { name: 'Back to all templates' }));
    fireEvent.click(screen.getByRole('button', { name: /^Asking for a later deadline/ }));
    expect(field(/^Job title/).value).toBe('Nurse');
    expect(field(/^Reason/).value).toBe('');
    expect(draft().value).toContain('because [[Reason]]');

    fireEvent.click(screen.getByRole('button', { name: 'Back to all templates' }));
    fireEvent.click(screen.getByRole('button', { name: /^Declining an offer/ }));
    expect(draft().value).toContain('because I have accepted another role');
  });

  it('previews who it goes to and the subject, and leaves a gap for a cleared value', () => {
    renderWorkbench({
      context: { role: 'SRE', contact: 'Pat', contactEmail: 'pat@example.com' },
      templateId: 'follow-up/withdraw',
    });
    const text = within(screen.getByRole('region', { name: 'Your text' }));
    expect(text.getByText('Pat <pat@example.com>')).toBeTruthy();
    expect(text.getByText('Subject', { selector: 'dt' }).nextElementSibling?.textContent).toBe(
      'Withdrawing from the SRE process',
    );
    type(/^Job title/, '');
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe(
      'Withdrawing from the [[Job title]] process',
    );
  });

  it('names what is missing before it opens a text in the mail app', () => {
    renderWorkbench({ context: { role: 'Nurse' }, templateId: 'follow-up/withdraw' });
    const openMenu = () =>
      fireEvent.click(screen.getByRole('button', { name: 'More draft actions' }));
    openMenu();
    const link = screen.getByRole('link', { name: /Open in email/ });
    expect(link.textContent).toMatch(/Still to fill in: .*Reason/);
    fireEvent.click(link);
    expect(toast.push).toHaveBeenCalledWith(
      expect.stringMatching(/^Opened in email, with 2 details still to fill in$/),
      'warn',
    );
    fireEvent.change(draft(), { target: { value: 'I have to withdraw. Sam' } });
    openMenu();
    expect(screen.getByRole('link', { name: /Open in email/ }).textContent).not.toContain(
      'Still to fill in',
    );
  });

  it('offers an email link with the subject and body', () => {
    renderWorkbench({
      context: { contactEmail: 'pat@example.com', role: 'Nurse' },
      templateId: 'follow-up/withdraw',
    });
    fireEvent.click(screen.getByRole('button', { name: 'More draft actions' }));
    const link = screen.getByRole('link', { name: /Open in email/ });
    expect(link.getAttribute('href')).toMatch(
      /^mailto:pat@example\.com\?subject=Withdrawing%20from%20the%20Nurse/,
    );
    expect(screen.getByRole('button', { name: /Download \.txt/ })).toBeTruthy();
  });

  it('saves the text as a template with the role and company as variables', async () => {
    renderWorkbench({
      context: { role: 'SRE', company: 'Umbrella' },
      templateId: 'follow-up/withdraw',
    });
    editText();
    fireEvent.change(draft(), { target: { value: 'The SRE job at Umbrella is not for me.' } });
    fireEvent.click(screen.getByRole('button', { name: 'More draft actions' }));
    fireEvent.click(screen.getByRole('button', { name: /Save as template/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as template' });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Turn SRE into/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^Turn Umbrella into/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^Save/ }));
    const [mine] = templateLibrary('jobs', 'writing').getState().items;
    expect(mine!.payload).toMatchObject({ body: 'The {{role}} job at {{company}} is not for me.' });
  });

  it('flags the LinkedIn character limit', () => {
    renderWorkbench({ templateId: 'networking/linkedin-note' });
    expect(screen.getByText(/\/ 300 characters/)).toBeTruthy();
    fireEvent.change(draft(), { target: { value: 'x'.repeat(301) } });
    expect(screen.getByText(/301 \/ 300 characters/).className).toContain('text-bad');
  });

  it('saves a finished cover letter and blocks one with fields left', async () => {
    createCoverLetter.mockResolvedValue({ id: 'cl1' });
    renderWorkbench({
      context: { role: 'SRE', company: 'Umbrella', myName: 'Sam' },
      templateId: 'cover/concise',
    });
    const save = screen.getByRole('button', { name: /Save as cover letter/ });
    expect((save as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(draft(), { target: { value: 'Dear team, I fit the SRE role. Sam' } });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(createCoverLetter).toHaveBeenCalledTimes(1));
    expect(createCoverLetter.mock.calls[0]![0]).toMatchObject({
      title: 'Short and direct — Umbrella',
      jobTitle: 'SRE',
      jobCompany: 'Umbrella',
      body: 'Dear team, I fit the SRE role. Sam',
    });
    await waitFor(() =>
      expect(toast.push).toHaveBeenCalledWith('Saved to your cover letters', 'good'),
    );
  });

  it('saves a finished answer into its category and hides saving for guests', async () => {
    createAnswer.mockResolvedValue({ id: 'a1' });
    const { unmount } = renderWorkbench({ templateId: 'answer/salary' });
    fireEvent.change(draft(), { target: { value: 'My range is flexible.' } });
    fireEvent.click(screen.getByRole('button', { name: /Save to answers/ }));
    await waitFor(() => expect(createAnswer).toHaveBeenCalledTimes(1));
    expect(createAnswer.mock.calls[0]![0]).toMatchObject({
      category: 'compensation',
      answer: 'My range is flexible.',
    });
    unmount();

    renderWorkbench({ canSave: false, templateId: 'answer/salary' });
    expect(screen.queryByRole('button', { name: /Save to answers/ })).toBeNull();
  });

  it('names a [Placeholder] slot that blocks saving and shows why a save failed', async () => {
    createAnswer.mockRejectedValueOnce(new Error('Keep the question under 2,000 characters.'));
    renderWorkbench({ templateId: 'answer/salary' });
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

  it('says so when a linked template is gone', () => {
    renderWorkbench({ templateId: 'deleted-one' });
    expect(screen.getByRole('status').textContent).toContain('That template is not here');
  });
});
