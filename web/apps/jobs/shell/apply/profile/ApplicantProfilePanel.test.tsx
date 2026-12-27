/**
 * @vitest-environment happy-dom
 */
import {
  act,
  fireEvent,
  render as testingRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUnsavedNavigationGuard } from '@jobs/hooks/useUnsavedEdits';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { ApplicantProfilePanel, profileFieldErrors } from './ApplicantProfilePanel';
import { WritingKitToolbarProvider } from '../writing-kit/WritingKitToolbar';
import {
  getApplicantProfile,
  getApplyInboxHealth,
  saveApplicantProfile,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { listResumesResult } from '@jobs/shell/resumes/data/resumesApi';
import type { ApplicantProfile } from '@jobs/shell/hub/auto-apply/autoApplyApi';

const importProfile = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => {
  return {
    getApplicantProfile: vi.fn(),
    getApplyInboxHealth: vi.fn(),
    saveApplicantProfile: vi.fn(),
    importApplicantProfileWithEnrichment: async (resumeId: string) => ({
      profile: await importProfile(resumeId),
    }),
    listAnswers: vi.fn(async () => []),
    listCoverLetters: vi.fn(async () => []),
  };
});

vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  listResumesResult: vi.fn(async () => ({ ok: true, data: [] })),
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({ loading: false, impersonating: false }),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

vi.mock('@/shell/auth/AuthButton', () => ({
  AuthButton: () => null,
}));

const PROFILE: ApplicantProfile = {
  profileId: 'p1',
  fullName: 'Sam Rivera',
  email: 's@example.com',
  phone: '+1 555 0100',
  location: 'Remote',
  address: '1 Main St',
  workAuthorized: true,
  needsSponsorship: false,
  willingToRelocate: null,
  salaryExpectation: '$150k',
  linkedinUrl: '',
  githubUrl: '',
  portfolioUrl: '',
  gender: '',
  veteranStatus: '',
  disabilityStatus: '',
  createdAt: '2026-07-21T00:00:00.000Z',
  updatedAt: '2026-07-21T00:00:00.000Z',
};

/** The Writing Kit's command row and body, as the hub wires them. */
function InKit() {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <header data-testid="command-row">
        <div ref={setSlot} />
      </header>
      <main data-testid="body">
        <WritingKitToolbarProvider value={slot}>
          <ApplicantProfilePanel />
        </WritingKitToolbarProvider>
      </main>
    </>
  );
}

/** The guard `JobsLayout` mounts over every Jobs page. */
function PageGuard() {
  useUnsavedNavigationGuard();
  return null;
}

function PathProbe() {
  const { pathname } = useLocation();
  return <p data-testid="path">{pathname}</p>;
}

/** Panels link into the Jobs router, so every render needs one. */
function render(ui: ReactElement) {
  return testingRender(ui, { wrapper: MemoryRouter });
}

describe('ApplicantProfilePanel', () => {
  beforeEach(() => {
    vi.mocked(getApplicantProfile).mockResolvedValue(PROFILE);
    vi.mocked(getApplyInboxHealth).mockResolvedValue({
      status: 'active',
      active: true,
      checks: {
        outboundSender: true,
        inboundDomain: true,
        mx: true,
        webhookSignature: true,
        forwarding: true,
      },
    });
    vi.mocked(saveApplicantProfile).mockResolvedValue(PROFILE);
  });

  it('saves address, eligibility, availability, pay and education answers', async () => {
    render(<ApplicantProfilePanel />);
    await screen.findByLabelText('Phone');
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Denver' } });
    fireEvent.change(screen.getByLabelText('ZIP or postal code'), { target: { value: '80202' } });
    fireEvent.change(screen.getByLabelText('Date of birth'), {
      target: { value: '1991-02-03' },
    });
    fireEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Driver’s license?' })).getByRole('radio', {
        name: 'Yes',
      }),
    );
    const countries = screen.getByLabelText('Countries you can work in without sponsorship');
    fireEvent.change(countries, { target: { value: 'United States, Canada' } });
    fireEvent.blur(countries);
    fireEvent.change(screen.getByLabelText('Can start'), { target: { value: 'date' } });
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2027-01-04' } });
    fireEvent.change(screen.getByLabelText('Current yearly salary'), {
      target: { value: '120000.50' },
    });
    fireEvent.change(screen.getByLabelText('GPA'), { target: { value: '3.7' } });
    expect((screen.getByLabelText('GPA out of') as HTMLSelectElement).value).toBe('4');
    fireEvent.click(screen.getByText('Voluntary EEO disclosures (optional)'));
    fireEvent.change(screen.getByLabelText('Race or ethnicity'), {
      target: { value: 'Prefer not to say' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));

    await waitFor(() => expect(saveApplicantProfile).toHaveBeenCalled());
    expect(vi.mocked(saveApplicantProfile).mock.calls.at(-1)![0]).toMatchObject({
      city: 'Denver',
      postalCode: '80202',
      dateOfBirth: '1991-02-03',
      driversLicense: true,
      authorizedCountries: ['United States', 'Canada'],
      startMode: 'date',
      startDate: '2027-01-04',
      currentSalary: 120001,
      gpa: 3.7,
      gpaScale: 4,
      raceEthnicity: 'Prefer not to say',
    });
  });

  it('saves split names, notice period, languages and certifications with the profile', async () => {
    render(<ApplicantProfilePanel />);
    await screen.findByLabelText('Phone');
    const section = screen
      .getByText('Names, notice, languages & certifications')
      .closest('details')!;
    expect(section.open).toBe(false);
    fireEvent.click(screen.getByText('Names, notice, languages & certifications'));
    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Sam' } });
    fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Rivera' } });
    fireEvent.change(screen.getByLabelText('Notice period'), { target: { value: '2 weeks' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add language' }));
    fireEvent.change(screen.getByLabelText('Language 1'), { target: { value: 'Spanish' } });
    fireEvent.change(screen.getByLabelText('Proficiency for language 1'), {
      target: { value: 'Fluent' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add certification' }));
    fireEvent.change(screen.getByLabelText('Certification 1'), { target: { value: 'CKA' } });
    fireEvent.change(screen.getByLabelText('Year for certification 1'), {
      target: { value: '2023' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));

    await waitFor(() => expect(saveApplicantProfile).toHaveBeenCalled());
    expect(vi.mocked(saveApplicantProfile).mock.calls.at(-1)![0]).toMatchObject({
      firstName: 'Sam',
      lastName: 'Rivera',
      noticePeriod: '2 weeks',
      languages: [{ language: 'Spanish', proficiency: 'Fluent' }],
      certifications: [{ name: 'CKA', issuer: '', year: '2023' }],
    });
  });

  it('drops the Saved marker once the vault is edited again', async () => {
    render(<ApplicantProfilePanel />);
    const phone = (await screen.findByLabelText('Phone')) as HTMLInputElement;

    fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));
    expect(await screen.findByText('Saved')).toBeTruthy();

    fireEvent.change(phone, { target: { value: '+1 555 0999' } });

    await waitFor(() => expect(screen.queryByText('Saved')).toBeNull());
  });

  it('folds finished sections to a count and keeps sections with gaps open', async () => {
    render(<ApplicantProfilePanel />);
    const contact = (await screen.findByText('Contact')).closest('details')!;
    expect(contact.open).toBe(false);
    expect(within(contact.querySelector('summary')!).getByText('4/4')).toBeTruthy();
    const links = screen.getByText('Links').closest('details')!;
    expect(links.open).toBe(true);
    expect(within(links.querySelector('summary')!).getByText('1 needed')).toBeTruthy();
  });

  it('meters core autofill details and jumps to each missing one', async () => {
    render(<ApplicantProfilePanel />);
    const meter = await screen.findByRole('progressbar', { name: 'Profile completeness' });
    expect(meter.getAttribute('aria-valuenow')).toBe('78');
    expect(meter.getAttribute('aria-valuetext')).toBe('7 of 9 core details filled');
    const missing = screen.getByRole('list', { name: 'Missing profile details' });
    expect(
      within(missing)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['LinkedIn URL', 'Relocation']);

    fireEvent.click(within(missing).getByRole('button', { name: 'Go to LinkedIn URL' }));
    const linkedin = screen.getByLabelText('LinkedIn URL');
    expect(document.activeElement).toBe(linkedin);

    fireEvent.click(within(missing).getByRole('button', { name: 'Go to Relocation' }));
    const relocate = screen.getByRole('radiogroup', { name: 'Open to relocating?' });
    expect(document.activeElement).toBe(within(relocate).getByRole('radio', { name: 'Skip' }));

    fireEvent.change(linkedin, { target: { value: 'linkedin.com/in/sam' } });
    fireEvent.click(within(relocate).getByRole('radio', { name: 'Yes' }));
    expect(meter.getAttribute('aria-valuenow')).toBe('100');
    expect(screen.queryByRole('list', { name: 'Missing profile details' })).toBeNull();
    expect(screen.getByText(/Every core detail is filled in/)).toBeTruthy();
  });

  it('flags a malformed email, link and GPA on the field once it is left', async () => {
    render(<ApplicantProfilePanel />);
    const email = await screen.findByLabelText('Personal email (kept private)');
    fireEvent.change(email, { target: { value: 'sam.example.com' } });
    // No message while typing.
    expect(email.getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(email);
    expect(email.getAttribute('aria-invalid')).toBe('true');
    const describedBy = email.getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)?.textContent).toMatch(/name@example\.com/);

    const github = screen.getByLabelText('GitHub URL');
    fireEvent.change(github, { target: { value: 'github.com/sam' } });
    fireEvent.blur(github);
    expect(github.getAttribute('aria-invalid')).toBeNull();
    fireEvent.change(github, { target: { value: 'not a link' } });
    expect(github.getAttribute('aria-invalid')).toBe('true');
    // A browser would percent-encode the space; the server refuses it.
    fireEvent.change(github, { target: { value: 'github.com/sam smith' } });
    expect(github.getAttribute('aria-invalid')).toBe('true');

    const gpa = screen.getByLabelText('GPA');
    fireEvent.change(gpa, { target: { value: '4.5' } });
    fireEvent.change(screen.getByLabelText('GPA out of'), { target: { value: '4' } });
    expect(gpa.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(gpa.getAttribute('aria-describedby')!)?.textContent).toMatch(
      /higher than the 4 scale/,
    );

    fireEvent.change(email, { target: { value: 'sam@example.com' } });
    expect(email.getAttribute('aria-invalid')).toBeNull();
  });

  it('rides completeness and Save in the Writing Kit command row, and repeats Save below pending edits', async () => {
    render(<InKit />);
    const phone = (await screen.findByLabelText('Phone')) as HTMLInputElement;
    const row = screen.getByTestId('command-row');
    const body = screen.getByTestId('body');
    expect(within(row).getByRole('button', { name: 'Save profile' })).toBeTruthy();
    // Download kit is a secondary action: it sits in the row's "⋯" menu.
    expect(within(row).queryByRole('button', { name: /Download kit/ })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'More profile actions' }));
    expect(await screen.findByRole('button', { name: /Download kit/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(within(body).queryByRole('button', { name: /Save profile/ })).toBeNull();
    expect(within(body).queryByRole('progressbar', { name: 'Profile completeness' })).toBeNull();

    fireEvent.click(within(row).getByRole('button', { name: 'Profile completeness: 7/9 filled' }));
    const missing = await screen.findByRole('list', { name: 'Missing profile details' });
    expect(
      within(missing)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['LinkedIn URL', 'Relocation']);

    fireEvent.change(phone, { target: { value: '+1 555 0999' } });
    expect(within(body).getByText('Unsaved changes')).toBeTruthy();
    fireEvent.click(within(body).getByRole('button', { name: 'Save profile' }));
    await waitFor(() =>
      expect(saveApplicantProfile).toHaveBeenCalledWith(
        expect.objectContaining({ phone: '+1 555 0999' }),
      ),
    );
    expect(await within(row).findByText('Saved')).toBeTruthy();
    expect(within(body).queryByText('Unsaved changes')).toBeNull();
  });

  it('asks before the extension link drops unsaved vault edits', async () => {
    const original = window.confirm;
    const confirm = vi.fn(() => false);
    window.confirm = confirm;
    try {
      testingRender(
        <MemoryRouter initialEntries={['/jobs/apply/profile']}>
          <PageGuard />
          <ApplicantProfilePanel />
          <PathProbe />
        </MemoryRouter>,
      );
      const phone = await screen.findByLabelText('Phone');
      fireEvent.change(phone, { target: { value: '+1 555 0999' } });
      const link = screen.getByRole('link', { name: 'Use in the extension' });

      fireEvent.click(link);
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('path').textContent).toBe('/jobs/apply/profile');
      expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('+1 555 0999');

      confirm.mockReturnValue(true);
      await act(async () => {});
      fireEvent.click(link);
      await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/jobs/apply/ai'));
    } finally {
      window.confirm = original;
    }
  });

  it('keeps Saved off while edits made during a save are still unsaved', async () => {
    let finish: (profile: ApplicantProfile) => void = () => {};
    vi.mocked(saveApplicantProfile).mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    render(<InKit />);
    const phone = await screen.findByLabelText('Phone');
    const row = screen.getByTestId('command-row');
    const body = screen.getByTestId('body');
    fireEvent.change(phone, { target: { value: '+1 555 0999' } });
    fireEvent.click(within(body).getByRole('button', { name: 'Save profile' }));
    fireEvent.change(phone, { target: { value: '+1 555 0123' } });

    finish({ ...PROFILE, phone: '+1 555 0999' });
    await waitFor(() => expect(getApplyInboxHealth).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(within(body).getByRole('button', { name: 'Save profile' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    expect(within(row).queryByText('Saved')).toBeNull();
    expect(within(body).getByText('Unsaved changes')).toBeTruthy();
    expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('+1 555 0123');
  });

  describe('fill blanks from résumé', () => {
    const RESUMES = [
      {
        id: 'r1',
        title: 'Backend résumé',
        originalFilename: 'cv.pdf',
        isPublic: false,
        updatedAt: '',
      },
      { id: 'r2', title: '', originalFilename: 'design.pdf', isPublic: false, updatedAt: '' },
    ];

    beforeEach(() => {
      vi.mocked(listResumesResult).mockResolvedValue({ ok: true, data: RESUMES });
    });

    it('stays hidden when the user has no résumés', async () => {
      vi.mocked(listResumesResult).mockResolvedValue({ ok: true, data: [] });
      render(<ApplicantProfilePanel />);
      await screen.findByLabelText('Phone');
      expect(screen.queryByRole('button', { name: 'Fill blanks from résumé' })).toBeNull();
    });

    it('says when the résumé list did not load, and loads it on another try', async () => {
      vi.mocked(listResumesResult).mockResolvedValue({
        ok: false,
        error: 'offline',
      } as Awaited<ReturnType<typeof listResumesResult>>);
      render(<ApplicantProfilePanel />);
      expect(await screen.findByText('Could not load your résumés to import from.')).toBeTruthy();

      vi.mocked(listResumesResult).mockResolvedValue({ ok: true, data: RESUMES });
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('combobox', { name: 'Import from résumé' })).toBeTruthy();
      expect(screen.queryByText('Could not load your résumés to import from.')).toBeNull();
    });

    it('imports from the picked résumé, refreshes the form and says what it filled', async () => {
      importProfile.mockResolvedValue({
        ...PROFILE,
        linkedinUrl: 'https://linkedin.com/in/sam',
        githubUrl: 'https://github.com/sam',
      });
      render(<ApplicantProfilePanel />);
      const picker = await screen.findByRole('combobox', { name: 'Import from résumé' });
      expect(within(picker).getByRole('option', { name: 'design.pdf' })).toBeTruthy();
      fireEvent.change(picker, { target: { value: 'r2' } });
      fireEvent.click(screen.getByRole('button', { name: 'Fill blanks from résumé' }));

      await waitFor(() => expect(importProfile).toHaveBeenCalledWith('r2'));
      expect(await screen.findByText(/Filled 2 blank fields \(LinkedIn, GitHub\)/)).toBeTruthy();
      expect((screen.getByLabelText('LinkedIn URL') as HTMLInputElement).value).toBe(
        'https://linkedin.com/in/sam',
      );
    });

    it('preserves edits made during an import and saves them alongside imported fields', async () => {
      let finish!: (profile: ApplicantProfile) => void;
      importProfile.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      render(<ApplicantProfilePanel />);
      fireEvent.click(await screen.findByRole('button', { name: 'Fill blanks from résumé' }));
      const phone = screen.getByLabelText('Phone') as HTMLInputElement;
      fireEvent.change(phone, { target: { value: '+1 555 0123' } });
      expect(screen.getByRole<HTMLButtonElement>('button', { name: /Save profile/ }).disabled).toBe(
        true,
      );
      await act(async () => finish({ ...PROFILE, linkedinUrl: 'https://linkedin.com/in/sam' }));
      expect(await screen.findByText(/Filled 1 blank field/)).toBeTruthy();
      expect(phone.value).toBe('+1 555 0123');
      fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));
      await waitFor(() =>
        expect(saveApplicantProfile).toHaveBeenCalledWith(
          expect.objectContaining({
            phone: '+1 555 0123',
            linkedinUrl: 'https://linkedin.com/in/sam',
          }),
        ),
      );
    });

    it('says when the résumé had nothing new to fill', async () => {
      importProfile.mockResolvedValue(PROFILE);
      render(<ApplicantProfilePanel />);
      fireEvent.click(await screen.findByRole('button', { name: 'Fill blanks from résumé' }));
      expect(await screen.findByText(/Nothing (?:new )?to fill/)).toBeTruthy();
    });

    it('waits for unsaved edits to be saved before importing', async () => {
      render(<ApplicantProfilePanel />);
      const button = await screen.findByRole('button', { name: 'Fill blanks from résumé' });
      fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '+1 555 0199' } });
      expect((button as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByText(/Save your edits first/)).toBeTruthy();
    });

    it('shows the server error when the import fails', async () => {
      importProfile.mockRejectedValue(new Error('resume not found'));
      render(<ApplicantProfilePanel />);
      fireEvent.click(await screen.findByRole('button', { name: 'Fill blanks from résumé' }));
      expect(await screen.findByText('resume not found')).toBeTruthy();
    });
  });

  describe('checks before saving', () => {
    it('keeps a malformed email out of the save and points at it', async () => {
      vi.mocked(saveApplicantProfile).mockClear();
      render(<ApplicantProfilePanel />);
      const email = await screen.findByLabelText('Personal email (kept private)');
      fireEvent.change(email, { target: { value: 'sam-at-example' } });
      fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));
      expect(saveApplicantProfile).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(email);
      expect(email.getAttribute('aria-invalid')).toBe('true');
      expect(screen.getByText('Enter an email like name@example.com.')).toBeTruthy();
      expect(screen.getByRole('status').textContent).toBe('Fix 1 field to save');
      fireEvent.change(email, { target: { value: 'sam@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));
      await waitFor(() => expect(saveApplicantProfile).toHaveBeenCalledTimes(1));
    });

    it('saves other edits over a stored email or link the checks reject, as advice only', async () => {
      vi.mocked(saveApplicantProfile).mockClear();
      vi.mocked(saveApplicantProfile).mockImplementationOnce(
        async (sent) => sent as ApplicantProfile,
      );
      vi.mocked(getApplicantProfile).mockResolvedValue({
        ...PROFILE,
        email: 'me@company',
        githubUrl: 'octocat',
      });
      render(<ApplicantProfilePanel />);
      fireEvent.change(await screen.findByLabelText('Phone'), {
        target: { value: '+1 555 0199' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));
      await waitFor(() => expect(saveApplicantProfile).toHaveBeenCalledTimes(1));
      // Still flagged, but as advice: not invalid, and nothing blocked.
      const github = screen.getByLabelText('GitHub URL');
      expect(github.getAttribute('aria-invalid')).toBeNull();
      // Both the stored email and the stored GitHub link carry the advice.
      expect(screen.getAllByText(/Autofill pastes it as saved until you change it/)).toHaveLength(
        2,
      );

      // Typing a new value that fails the check is a real error again.
      vi.mocked(saveApplicantProfile).mockClear();
      fireEvent.change(github, { target: { value: 'octo cat' } });
      fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));
      expect(saveApplicantProfile).not.toHaveBeenCalled();
      expect(github.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(github);
    });

    it('flags a date of birth under the minimum age and a start date years away', async () => {
      vi.mocked(saveApplicantProfile).mockClear();
      render(<ApplicantProfilePanel />);
      const birth = await screen.findByLabelText('Date of birth');
      fireEvent.change(birth, { target: { value: `${new Date().getFullYear() - 5}-01-01` } });
      fireEvent.change(screen.getByLabelText('Can start'), { target: { value: 'date' } });
      fireEvent.change(screen.getByLabelText('Start date'), {
        target: { value: `${new Date().getFullYear() + 9}-01-01` },
      });
      fireEvent.click(screen.getByRole('button', { name: /Save profile/ }));
      expect(saveApplicantProfile).not.toHaveBeenCalled();
      expect(screen.getByText(/you must be at least 14/)).toBeTruthy();
      expect(
        screen.getByText('Pick a start date between a year ago and three years from now.'),
      ).toBeTruthy();
      expect(document.activeElement).toBe(birth);
    });

    it('counts a malformed core detail as still missing in the completeness pill', async () => {
      vi.mocked(getApplicantProfile).mockResolvedValue({
        ...PROFILE,
        email: 'not-an-email',
        linkedinUrl: 'https://linkedin.com/in/sam',
        willingToRelocate: true,
      });
      render(<InKit />);
      const row = screen.getByTestId('command-row');
      expect(
        await within(row).findByRole('button', { name: /Profile completeness: 8\/9 filled/ }),
      ).toBeTruthy();
    });
  });

  it('copies the application email and explains a paused mailbox in plain words', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    vi.mocked(getApplicantProfile).mockResolvedValue({
      ...PROFILE,
      applyInboxAddress: 'sam.1a2b@careers.example.com',
    });
    vi.mocked(getApplyInboxHealth).mockResolvedValue({
      status: 'degraded',
      active: false,
      checks: {
        outboundSender: false,
        inboundDomain: true,
        mx: true,
        webhookSignature: true,
        forwarding: true,
      },
    });
    render(<ApplicantProfilePanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy application email' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('sam.1a2b@careers.example.com'));
    expect(screen.getByText('Mail paused')).toBeTruthy();
    expect(screen.queryByText(/MX|webhook/)).toBeNull();
  });

  it('fills blank EEO disclosures with Prefer not to say and copies the contact block', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<ApplicantProfilePanel />);
    await screen.findByLabelText('Phone');

    fireEvent.click(screen.getByTestId('copy-profile-contact-summary'));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Sam Rivera · s@example.com')),
    );

    fireEvent.click(screen.getByTestId('profile-decline-empty-eeo'));
    expect((screen.getByLabelText('Gender') as HTMLInputElement).value).toBe('Prefer not to say');
    expect((screen.getByLabelText('Veteran status') as HTMLInputElement).value).toBe(
      'Prefer not to say',
    );
  });
});

describe('profileFieldErrors', () => {
  const profile = (over: Partial<ApplicantProfile>) => over as ApplicantProfile;

  it('refuses a link with whitespace in it, as the server does', () => {
    // Edge spaces are trimmed on both sides; inner ones are refused.
    for (const link of ['github.com/sam smith', 'https://example.com/a\tb']) {
      expect(profileFieldErrors(profile({ githubUrl: link })).githubUrl).toBe(
        'Enter a web address like https://example.com/you.',
      );
    }
    expect(profileFieldErrors(profile({ githubUrl: 'github.com/sam-smith' })).githubUrl).toBe(
      undefined,
    );
  });

  it('accepts the first and last start dates the date picker offers, whatever the time', () => {
    const now = new Date('2026-11-18T15:30:00Z');
    const start = (startDate: string) =>
      profileFieldErrors(profile({ startMode: 'date', startDate }), { now }).startDate;
    expect(start('2025-11-18')).toBe(undefined);
    expect(start('2029-11-18')).toBe(undefined);
    expect(start('2025-11-17')).toBe(
      'Pick a start date between a year ago and three years from now.',
    );
    expect(start('2029-11-19')).toBe(
      'Pick a start date between a year ago and three years from now.',
    );
  });
});

it('keeps unsaved edits when the session is refreshed', async () => {
  vi.mocked(getApplicantProfile).mockResolvedValue(PROFILE);
  vi.mocked(getApplyInboxHealth).mockRejectedValue(new Error('off'));
  testingRender(
    <MemoryRouter>
      <ApplicantProfilePanel />
    </MemoryRouter>,
  );
  const name = (await screen.findByDisplayValue('Sam Rivera')) as HTMLInputElement;
  fireEvent.change(name, { target: { value: 'Sam R. Rivera' } });

  await act(async () => currentAppRuntime().refreshAccountState());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(name.value).toBe('Sam R. Rivera');
});
