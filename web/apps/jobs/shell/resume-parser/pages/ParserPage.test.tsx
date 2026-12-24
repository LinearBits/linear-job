// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { PageKitProvider, usePageShortcuts } from '@linearbits/sdk/ui';
import type { ResumeMapping } from '@/platform/api/resumesApi';
import { previewResumeFile } from '@jobs/shell/resumes/data/resumesApi';
import { toJobsResumeMapping } from '../lib/jobsResumeBridge';
import { SAMPLE_READING } from '../lib/sampleResume';
import { openReading, resetParserSession } from '../lib/session';
import { resumeParserPageKitHost } from '../pageKitHost';
import ParserPage from './ParserPage';

const libraryList = vi.fn();
const libraryLoad = vi.fn();
const broken = vi.hoisted(() => ({ profile: false }));
const crash = vi.hoisted(() => vi.fn());

const connectAi = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/settings/JobsConnectAIProvider', () => ({
  useJobsConnectAIOptional: () => ({ openConnectAi: connectAi }),
}));
vi.mock('@jobs/shell/resumes/data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/resumes/data/resumesApi')>()),
  listResumeFormats: () => Promise.reject(new Error('offline')),
  previewResumeFile: vi.fn(),
}));
vi.mock('@/lib/telemetry/crashReporter', () => ({ reportCrash: crash }));
vi.mock('../components/ResumeDetails', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/ResumeDetails')>();
  return {
    ResumeDetails: (props: Parameters<typeof actual.ResumeDetails>[0]) => {
      if (broken.profile) throw new Error('profile exploded');
      return <actual.ResumeDetails {...props} />;
    },
  };
});

vi.mock('../lib/jobsResumeBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/jobsResumeBridge')>()),
  listJobsResumeLibrary: () => libraryList() as Promise<unknown>,
  loadJobsResumeIntoParser: (id: string) => libraryLoad(id) as Promise<unknown>,
  saveParsedResumeToJobsLibrary: vi.fn(),
}));

function LocationProbe() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function ShortcutsProbe() {
  const listed = usePageShortcuts();
  return (
    <output data-testid="shortcuts">
      {listed.map((shortcut) => `${shortcut.key}:${shortcut.label}`).join(',')}
    </output>
  );
}

const readFile = vi.mocked(previewResumeFile);

function answer(name: string, unplaced: string[] = []) {
  const mapping: ResumeMapping = toJobsResumeMapping({ ...SAMPLE_READING.resume, name });
  return {
    ok: true as const,
    data: {
      title: name,
      originalFilename: 'cv.txt',
      contentType: 'text/plain',
      mapping,
      parseMode: 'ai',
      unplaced,
    },
  };
}

function choose(file: File) {
  fireEvent.change(screen.getByLabelText('Choose a résumé file'), { target: { files: [file] } });
}

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);
const render = (ui: ReactElement) => rtlRender(ui, { wrapper });

function renderPage(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <PageKitProvider value={resumeParserPageKitHost}>
        <ParserPage />
      </PageKitProvider>
      <LocationProbe />
    </MemoryRouter>,
  );
}

async function parseSample() {
  fireEvent.click(screen.getByRole('button', { name: 'Try a sample' }));
  return screen.findByRole('heading', { name: 'Maya Chen' });
}

beforeEach(() => {
  runtime = createTestRuntime();
  broken.profile = false;
  crash.mockClear();
  readFile.mockReset();
  connectAi.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  resetParserSession(runtime);
});

describe('ParserPage', () => {
  it('opens the sample without an AI call, and edits it with undo', async () => {
    renderPage();
    await parseSample();
    expect(readFile).not.toHaveBeenCalled();
    expect(screen.getByText('Senior Product Engineer', { selector: 'p' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Make every section count' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    expect(within(dialog).getByRole('group', { name: 'Experience 1' })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Full name'), {
      target: { value: 'Maya Q. Chen' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save corrections' }));
    expect(await screen.findByRole('heading', { name: 'Maya Q. Chen' })).toBeTruthy();
    expect(screen.getByText('Edited')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Undo edits' }));
    expect(await screen.findByRole('heading', { name: 'Maya Chen' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Structured data' }));
    expect(screen.getByText(/"email": "maya.chen@example.com"/)).toBeTruthy();
  });

  it('explains a term on the profile, with questions to prepare', async () => {
    renderPage();
    await parseSample();
    const mark = screen.getAllByRole('button', { name: 'Design Systems' })[0]!;
    fireEvent.click(mark);
    const card = await screen.findByRole('dialog', { name: 'About Design Systems' });
    expect(card.textContent).toContain('keeps several products consistent');
    expect(card.textContent).toContain('How did you persuade five teams');
  });

  it('asks before a new résumé discards saved corrections', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample' }));
    await screen.findByRole('heading', { name: 'Maya Chen' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    fireEvent.change(within(dialog).getByLabelText('Full name'), {
      target: { value: 'Maya Q. Chen' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save corrections' }));
    await screen.findByRole('heading', { name: 'Maya Q. Chen' });

    fireEvent.click(screen.getByRole('button', { name: 'New résumé' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Start a new résumé?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { name: 'Maya Q. Chen' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'New résumé' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard corrections',
      }),
    );
    expect(await screen.findByRole('button', { name: 'Try a sample' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Maya Q. Chen' })).toBeNull();
  });

  it('loads a saved résumé as it is, with no AI call and nothing to lose', async () => {
    const mapping = toJobsResumeMapping({ ...SAMPLE_READING.resume, name: 'Maya Q. Chen' });
    libraryList.mockResolvedValue([
      { id: 'cv-1', title: 'Staff engineer CV', originalFilename: 'maya.pdf', updatedAt: '' },
    ]);
    libraryLoad.mockResolvedValue({ mapping, title: 'Staff engineer CV' });
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Linear Jobs library' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Load into parser: Staff engineer CV' }),
    );
    expect(await screen.findByRole('heading', { name: 'Maya Q. Chen' })).toBeTruthy();
    expect(libraryLoad).toHaveBeenCalledWith('cv-1');
    expect(readFile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'New résumé' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Try a sample' })).toBeTruthy();
  });

  it('keeps parser actions inside Jobs without cross-mode ERP intake handoff', async () => {
    renderPage();
    await parseSample();
    expect(screen.queryByRole('button', { name: 'Add as applicant' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Linear Jobs library' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();
  });

  it('hides experience highlights and shows missing sections from the display options', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample' }));
    await screen.findByRole('heading', { name: 'Maya Chen' });
    expect(screen.getByText(/cross-functional team of 6/)).toBeTruthy();
    expect(screen.queryByText(/Not found in this résumé/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Experience highlights' }));
    expect(screen.queryByText(/cross-functional team of 6/)).toBeNull();

    fireEvent.click(screen.getByRole('switch', { name: 'Empty sections' }));
    expect(screen.getAllByText(/Not found in this résumé/).length).toBeGreaterThan(0);
  });

  it('reads an uploaded file once with AI and shows what it could not place', async () => {
    readFile.mockResolvedValue(answer('Jordan Lee', ['Hobbies: chess']));
    renderPage();
    choose(new File(['%PDF'], 'photo.png', { type: 'image/png' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Choose a PDF, DOCX');
    expect(readFile).not.toHaveBeenCalled();

    choose(new File(['Jordan Lee'], 'jordan.txt', { type: 'text/plain' }));
    expect(screen.getByText('Reading jordan.txt')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Jordan Lee' })).toBeTruthy();
    expect(screen.getByText('jordan.txt')).toBeTruthy();
    expect(screen.getByText('Not placed: “Hobbies: chess”')).toBeTruthy();
    expect(readFile).toHaveBeenCalledTimes(1);
  });

  it('sends pasted text to the same reader', async () => {
    readFile.mockResolvedValue(answer('Jordan Lee'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Paste résumé text' }));
    fireEvent.change(screen.getByLabelText('Résumé text'), { target: { value: 'Jordan Lee, Go' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read résumé' }));

    expect(await screen.findByRole('heading', { name: 'Jordan Lee' })).toBeTruthy();
    const sent = readFile.mock.calls[0]![0];
    expect(sent.name.endsWith('.txt')).toBe(true);
    expect(await sent.text()).toBe('Jordan Lee, Go');
  });

  it('imports a JSON Resume file without an AI call', async () => {
    renderPage();
    choose(
      new File([JSON.stringify({ basics: { name: 'Grace Hopper' } })], 'grace.json', {
        type: 'application/json',
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Grace Hopper' })).toBeTruthy();
    expect(readFile).not.toHaveBeenCalled();
  });

  it('offers to connect AI, then reads the same file', async () => {
    readFile.mockResolvedValueOnce({
      ok: false,
      error: 'Add an AI key first.',
      code: 'resume_ai_key_required',
    });
    renderPage();
    choose(new File(['Jordan Lee'], 'jordan.txt', { type: 'text/plain' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Connect AI' }));

    readFile.mockResolvedValueOnce(answer('Jordan Lee'));
    const [options] = connectAi.mock.calls[0] as [{ onConnected: () => void }];
    options.onConnected();
    expect(await screen.findByRole('heading', { name: 'Jordan Lee' })).toBeTruthy();
    expect(readFile).toHaveBeenCalledTimes(2);
  });

  it('moves focus to the new result, and back to the upload after starting over', async () => {
    renderPage();
    const heading = await parseSample();
    await waitFor(() => expect(document.activeElement).toBe(heading));

    fireEvent.click(screen.getByRole('button', { name: 'New résumé' }));
    const choose = await screen.findByRole('button', { name: 'Choose résumé' });
    await waitFor(() => expect(document.activeElement).toBe(choose));
  });

  it('moves focus to the new profile when the URL still asks for the structured data', async () => {
    renderPage('/?view=json');
    const heading = await parseSample();
    expect(screen.getByTestId('search').textContent).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('keeps the result view in the URL', async () => {
    openReading(runtime, 'Sample résumé', SAMPLE_READING);
    renderPage('/?view=json');
    expect(screen.getByRole('region', { name: 'Portable résumé data' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    expect(screen.getByTestId('search').textContent).toBe('');
    expect(screen.getByRole('heading', { name: 'Maya Chen' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Structured data' }));
    expect(screen.getByTestId('search').textContent).toBe('?view=json');
  });

  it('opens the editor with e and asks before discarding typed corrections', async () => {
    renderPage();
    await parseSample();
    expect(
      screen.getByRole('button', { name: 'Edit details' }).getAttribute('aria-keyshortcuts'),
    ).toBe('e');

    fireEvent.keyDown(document.body, { key: 'e' });
    let dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Review your details' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    fireEvent.change(within(dialog).getByLabelText('Full name'), {
      target: { value: 'Maya Q. Chen' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    const prompt = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    fireEvent.click(within(prompt).getByRole('button', { name: 'Keep editing' }));
    expect((within(dialog).getByLabelText('Full name') as HTMLInputElement).value).toBe(
      'Maya Q. Chen',
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog', { name: 'Discard changes?' })).getByRole(
        'button',
        { name: 'Discard changes' },
      ),
    );
    expect(screen.queryByRole('dialog', { name: 'Review your details' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Maya Chen' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    expect((within(dialog).getByLabelText('Full name') as HTMLInputElement).value).toBe(
      'Maya Chen',
    );
  });

  it('lists e in the shortcuts sheet and leaves it alone while a toolbar menu is open', async () => {
    render(
      <MemoryRouter>
        <ParserPage />
        <ShortcutsProbe />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('shortcuts').textContent).toBe('');
    await parseSample();
    await waitFor(() => expect(screen.getByTestId('shortcuts').textContent).toBe('e:Edit details'));

    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    expect(screen.getByRole('group', { name: 'Profile display options' })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'e' });
    expect(screen.queryByRole('dialog', { name: 'Review your details' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    expect(screen.queryByRole('group', { name: 'Profile display options' })).toBeNull();
    fireEvent.keyDown(document.body, { key: 'e' });
    expect(await screen.findByRole('dialog', { name: 'Review your details' })).toBeTruthy();
  });

  it('prints the résumé source', async () => {
    renderPage();
    await parseSample();
    const source = screen.getByRole('group', { name: 'Résumé source' });
    expect(source.getAttribute('data-print')).toBe('params');
    expect(within(source).getByText('Sample résumé').closest('[data-print="hide"]')).toBeNull();
  });

  it('hands focus to Copy data when undo removes its own button', async () => {
    renderPage();
    await parseSample();
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    fireEvent.change(within(dialog).getByLabelText('Full name'), {
      target: { value: 'Maya Q. Chen' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save corrections' }));
    await screen.findByRole('heading', { name: 'Maya Q. Chen' });

    fireEvent.click(screen.getByRole('button', { name: 'Undo edits' }));
    expect(await screen.findByRole('heading', { name: 'Maya Chen' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo edits' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copy data' }));
  });

  it('hands focus to Choose résumé when a file cannot be read', async () => {
    readFile.mockResolvedValue({ ok: false, error: 'no text', code: 'no_text' });
    renderPage();
    screen.getByRole('button', { name: 'Choose résumé' }).focus();
    choose(new File(['   \n  '], 'blank.txt', { type: 'text/plain' }));

    expect(await screen.findByText(/^No readable text found\./)).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Choose résumé' })),
    );

    const dismiss = screen.getByRole('button', { name: 'Dismiss error' });
    dismiss.focus();
    fireEvent.click(dismiss);
    expect(screen.queryByText(/^No readable text found\./)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Choose résumé' }));
  });

  it('keeps the rest of the result working when the profile cannot be drawn', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    broken.profile = true;
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample' }));

    expect(await screen.findByText('Could not show the résumé profile.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Make every section count' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit details' })).toBeTruthy();
    expect(crash).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'profile exploded' }),
      expect.objectContaining({ tags: { panel: 'the résumé profile' } }),
    );

    broken.profile = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Maya Chen' })).toBeTruthy();
    quiet.mockRestore();
  });
});
