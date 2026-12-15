// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageKitProvider, usePageShortcuts } from '@linearbits/sdk/ui';
import { takeApplicantHandoff } from '@/lib/resume/applicantHandoff';
import { parseResume } from '../engine';
import { SAMPLE_RESUME } from '../lib/resumeUtils';
import { applyAnalysis, resetParserSession } from '../lib/session';
import { resumeParserPageKitHost } from '../pageKitHost';
import ParserPage from './ParserPage';

const libraryList = vi.fn();
const libraryLoad = vi.fn();
let erpOn = true;
let signedIn = true;
const broken = vi.hoisted(() => ({ profile: false }));
const crash = vi.hoisted(() => vi.fn());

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

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => signedIn }));
vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureFlag: (flag: string) => flag === 'erp' && erpOn,
}));
vi.mock('../lib/jobsResumeBridge', () => ({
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
  return screen.findByRole('heading', { name: 'MAYA CHEN' });
}

beforeEach(() => {
  erpOn = true;
  signedIn = true;
  broken.profile = false;
  crash.mockClear();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  resetParserSession();
});

describe('ParserPage', () => {
  it('parses the sample in the browser, edits with undo, and switches models', async () => {
    renderPage();
    expect(screen.getByRole('radio', { name: /^Unified\./ }).getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample' }));

    expect(await screen.findByRole('heading', { name: 'MAYA CHEN' })).toBeTruthy();
    expect(screen.getByText('Senior Product Engineer', { selector: 'p' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Make every section count' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    expect(within(dialog).getByRole('group', { name: 'Experience 1' })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Full name'), {
      target: { value: 'Maya Chen' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save corrections' }));
    expect(await screen.findByRole('heading', { name: 'Maya Chen' })).toBeTruthy();
    expect(screen.getByText('Edited')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: /^Rules\./ }));
    await waitFor(() => expect(screen.getAllByText(/^Rules/).length).toBeGreaterThan(0));
    expect(screen.getByRole('heading', { name: 'Maya Chen' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Undo edits' }));
    expect(await screen.findByRole('heading', { name: 'MAYA CHEN' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Structured data' }));
    expect(screen.getByText(/"email": "maya.chen@example.com"/)).toBeTruthy();
  });

  it('asks before a new résumé discards saved corrections', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample' }));
    await screen.findByRole('heading', { name: 'MAYA CHEN' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    fireEvent.change(within(dialog).getByLabelText('Full name'), {
      target: { value: 'Maya Chen' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save corrections' }));
    await screen.findByRole('heading', { name: 'Maya Chen' });

    fireEvent.click(screen.getByRole('button', { name: 'New résumé' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Start a new résumé?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { name: 'Maya Chen' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'New résumé' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard corrections',
      }),
    );
    expect(await screen.findByRole('button', { name: 'Try a sample' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Maya Chen' })).toBeNull();
  });

  it('starts over without a warning when the corrections are kept in Linear Jobs', async () => {
    const parsed = { ...parseResume(SAMPLE_RESUME, 'unified-v1').resume, name: 'Maya Chen' };
    libraryList.mockResolvedValue([
      { id: 'cv-1', title: 'Staff engineer CV', originalFilename: 'maya.pdf', updatedAt: '' },
    ]);
    libraryLoad.mockResolvedValue({ parsed, plainText: SAMPLE_RESUME, title: 'Staff engineer CV' });
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Linear Jobs library' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Load into parser: Staff engineer CV' }),
    );
    expect(await screen.findByRole('heading', { name: 'Maya Chen' })).toBeTruthy();
    expect(libraryLoad).toHaveBeenCalledWith('cv-1');

    fireEvent.click(screen.getByRole('button', { name: 'New résumé' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Try a sample' })).toBeTruthy();
  });

  it('hands the parsed résumé to ERP Recruitment’s intake', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    renderPage();
    await parseSample();
    fireEvent.click(screen.getByRole('button', { name: 'Add as applicant' }));

    expect(assign).toHaveBeenCalledWith('/erp/recruitment/intake');
    expect(takeApplicantHandoff()).toMatchObject({
      candidateName: 'Maya Chen',
      candidateEmail: 'maya.chen@example.com',
      source: 'Sample résumé',
    });
    vi.unstubAllGlobals();
  });

  it('offers "Add as applicant" only to a signed-in member with the ERP on', async () => {
    erpOn = false;
    renderPage();
    await parseSample();
    expect(screen.queryByRole('button', { name: 'Add as applicant' })).toBeNull();
    cleanup();
    resetParserSession();
    erpOn = true;
    signedIn = false;
    renderPage();
    await parseSample();
    expect(screen.queryByRole('button', { name: 'Add as applicant' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();
  });

  it('hides experience highlights and shows missing sections from the display options', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample' }));
    await screen.findByRole('heading', { name: 'MAYA CHEN' });
    expect(screen.getByText(/cross-functional team of 6/)).toBeTruthy();
    expect(screen.queryByText(/Not found in this résumé/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Experience highlights' }));
    expect(screen.queryByText(/cross-functional team of 6/)).toBeNull();

    fireEvent.click(screen.getByRole('switch', { name: 'Empty sections' }));
    expect(screen.getAllByText(/Not found in this résumé/).length).toBeGreaterThan(0);
  });

  it('extracts an uploaded text file and reports unsupported ones', async () => {
    renderPage();
    const input = screen.getByLabelText('Choose a résumé file');
    fireEvent.change(input, {
      target: { files: [new File(['%PDF'], 'photo.png', { type: 'image/png' })] },
    });
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining('Unsupported file type'),
    );

    fireEvent.change(input, {
      target: {
        files: [
          new File(
            [
              'Jordan Lee\njordan@example.com\n\nSkills\nPython, SQL\n\nExperience\nData Analyst at Acme Corp\n2019 - 2021\n- Built dashboards',
            ],
            'jordan.txt',
            { type: 'text/plain' },
          ),
        ],
      },
    });
    expect(await screen.findByRole('heading', { name: 'Jordan Lee' })).toBeTruthy();
    expect(screen.getByText('jordan.txt')).toBeTruthy();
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
    applyAnalysis(parseResume(SAMPLE_RESUME, 'unified-v1'));
    renderPage('/?view=json');
    expect(screen.getByRole('region', { name: 'Portable résumé data' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    expect(screen.getByTestId('search').textContent).toBe('');
    expect(screen.getByRole('heading', { name: 'MAYA CHEN' })).toBeTruthy();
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
      target: { value: 'Maya Chen' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    const prompt = await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    fireEvent.click(within(prompt).getByRole('button', { name: 'Cancel' }));
    expect((within(dialog).getByLabelText('Full name') as HTMLInputElement).value).toBe(
      'Maya Chen',
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog', { name: 'Discard changes?' })).getByRole(
        'button',
        { name: 'Discard changes' },
      ),
    );
    expect(screen.queryByRole('dialog', { name: 'Review your details' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'MAYA CHEN' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    expect((within(dialog).getByLabelText('Full name') as HTMLInputElement).value).toBe(
      'MAYA CHEN',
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

  it('prints the résumé source and model, not the model picker', async () => {
    renderPage();
    await parseSample();
    const source = screen.getByRole('group', { name: 'Résumé source' });
    expect(source.getAttribute('data-print')).toBe('params');
    expect(within(source).getByText('Sample résumé').closest('[data-print="hide"]')).toBeNull();
    expect(within(source).getByText('Analyze with').closest('[data-print="hide"]')).not.toBeNull();
    expect(
      within(source)
        .getByRole('radiogroup', { name: 'Analysis model' })
        .closest('[data-print="hide"]'),
    ).not.toBeNull();
  });

  it('hands focus to Copy data when undo removes its own button', async () => {
    renderPage();
    await parseSample();
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review your details' });
    fireEvent.change(within(dialog).getByLabelText('Full name'), {
      target: { value: 'Maya Chen' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save corrections' }));
    await screen.findByRole('heading', { name: 'Maya Chen' });

    fireEvent.click(screen.getByRole('button', { name: 'Undo edits' }));
    expect(await screen.findByRole('heading', { name: 'MAYA CHEN' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo edits' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copy data' }));
  });

  it('hands focus to Choose résumé when a file cannot be read', async () => {
    renderPage();
    screen.getByRole('button', { name: 'Choose résumé' }).focus();
    fireEvent.change(screen.getByLabelText('Choose a résumé file'), {
      target: { files: [new File(['   \n  '], 'blank.txt', { type: 'text/plain' })] },
    });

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
    expect(await screen.findByRole('heading', { name: 'MAYA CHEN' })).toBeTruthy();
    quiet.mockRestore();
  });
});
