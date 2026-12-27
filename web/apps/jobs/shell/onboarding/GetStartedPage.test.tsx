/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSetupStatus: vi.fn(),
  getApplyPreferences: vi.fn(),
  getEnrichmentSummary: vi.fn(),
  saveApplyPreferences: vi.fn(),
  saveAIApplySettings: vi.fn(),
  setAutopilot: vi.fn(),
  getApplicantProfile: vi.fn(),
  saveApplicantProfile: vi.fn(),
  openAuthDialog: vi.fn(),
  signedIn: true,
  impersonating: false,
  extensionOn: true,
  bridge: { installed: false, connected: false } as Record<string, boolean>,
}));
vi.mock('./onboardingApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./onboardingApi')>()),
  getSetupStatus: mocks.getSetupStatus,
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getApplyPreferences: mocks.getApplyPreferences,
  getEnrichmentSummary: mocks.getEnrichmentSummary,
  saveApplyPreferences: mocks.saveApplyPreferences,
  setAutopilot: mocks.setAutopilot,
  getApplicantProfile: mocks.getApplicantProfile,
  saveApplicantProfile: mocks.saveApplicantProfile,
}));
vi.mock('@/platform/config/useSiteConfigFeatures', () => {
  const read = (key: string) => (key === 'jobs_extension' ? mocks.extensionOn : true);
  return {
    useFeatureFlag: read,
    useFeatureFlagReader: () => read,
    useFeatureGate: () => (keys: readonly string[]) => keys.every(read),
  };
});
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({ state: mocks.bridge }),
}));
vi.mock('@jobs/shell/apply/ai-apply/aiApplyApi', () => ({
  saveAIApplySettings: mocks.saveAIApplySettings,
}));
vi.mock('@jobs/shell/apply/kits/NewKitDialog', () => ({
  NewKitDialog: () => <div role="dialog">New kit</div>,
}));
vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({ loading: false, impersonating: mocks.impersonating }),
  useAuthOptional: () => ({ loading: false, impersonating: mocks.impersonating }),
}));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => mocks.signedIn }));
vi.mock('@/platform/session/authDialogStore', () => ({ openAuthDialog: mocks.openAuthDialog }));

import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { GetStartedPage } from './GetStartedPage';

const BASE = {
  resume: true,
  preferences: false,
  applyInbox: true,
  aiApply: true,
  aiApplyMode: 'manual',
  matching: false,
  kit: false,
  vault: true,
  vaultMissing: [],
  companion: false,
};
const PREFS = {
  titles: [],
  locations: [],
  remotePref: 'any',
  matchFloor: 60,
  dailyCap: 10,
  sources: [],
  excludedCompanies: [],
  autopilotEnabled: false,
  experienceLevels: [],
  jobTypes: [],
  industries: [],
  locationPrefs: [],
  radiusKm: null,
  minSalary: null,
  salaryCurrency: 'USD',
};

function renderPage() {
  return render(
    <MemoryRouter>
      <GetStartedPage />
    </MemoryRouter>,
  );
}

const SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

describe('Get started', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.signedIn = true;
    mocks.impersonating = false;
    mocks.extensionOn = true;
    mocks.bridge = { installed: false, connected: false };
    delete document.documentElement.dataset.linearJobCompanion;
    // Safari by default: the Companion step stays optional unless a test installs it or uses Chrome.
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(SAFARI_UA);
    mocks.getApplyPreferences.mockResolvedValue(PREFS);
    mocks.saveApplyPreferences.mockImplementation(async (p) => p);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('redirects visitors to the standalone Jobs overview without fetching setup status', () => {
    mocks.signedIn = false;
    render(
      <MemoryRouter initialEntries={['/jobs/get-started']}>
        <Routes>
          <Route path="/jobs/get-started" element={<GetStartedPage />} />
          <Route path="/jobs/overview" element={<div data-testid="jobs-overview-redirect" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('jobs-overview-redirect')).toBeTruthy();
    expect(mocks.getSetupStatus).not.toHaveBeenCalled();
  });

  it('opens the first unfinished step and saves targets', async () => {
    mocks.getSetupStatus
      .mockResolvedValueOnce(BASE)
      .mockResolvedValue({ ...BASE, preferences: true });
    renderPage();
    expect(await screen.findByText('2 of 5 done')).toBeTruthy();
    expect(
      screen.getByRole('progressbar', { name: 'Setup progress' }).getAttribute('aria-valuenow'),
    ).toBe('2');
    fireEvent.change(screen.getByLabelText('Job titles, separated by commas'), {
      target: { value: 'Backend Engineer, Platform Engineer' },
    });
    fireEvent.change(screen.getByLabelText('Where (optional)'), {
      target: { value: 'Austin, TX' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    await waitFor(() =>
      expect(mocks.saveApplyPreferences).toHaveBeenCalledWith(
        expect.objectContaining({
          titles: ['Backend Engineer', 'Platform Engineer'],
          locationPrefs: [{ name: 'Austin, TX', modes: [] }],
        }),
      ),
    );
    expect(await screen.findByText('3 of 5 done')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enable AI Apply' })).toBeTruthy();
  });

  it('says how many titles fit instead of dropping the extra ones', async () => {
    mocks.getSetupStatus.mockResolvedValue(BASE);
    renderPage();
    fireEvent.change(await screen.findByLabelText('Job titles, separated by commas'), {
      target: { value: Array.from({ length: 11 }, (_, i) => `Role ${i}`).join(', ') },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    expect(await screen.findByText('Add up to 10 job titles. You have 11.')).toBeTruthy();
    expect(mocks.saveApplyPreferences).not.toHaveBeenCalled();
  });

  it('saves a new place for someone with more titles than the form takes', async () => {
    const titles = Array.from({ length: 12 }, (_, i) => `Role ${i}`);
    mocks.getSetupStatus.mockResolvedValue(BASE);
    mocks.getApplyPreferences.mockResolvedValue({ ...PREFS, titles });
    renderPage();
    await screen.findByDisplayValue(titles.join(', '));
    fireEvent.change(screen.getByLabelText('Where (optional)'), {
      target: { value: 'Austin, TX' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    await waitFor(() =>
      expect(mocks.saveApplyPreferences).toHaveBeenCalledWith(
        expect.objectContaining({ titles, locations: ['Austin, TX'] }),
      ),
    );
  });

  it('keeps new titles and all location details when saved preferences arrive late', async () => {
    const locationPrefs = [
      { name: 'Chicago', modes: ['hybrid'], lat: 41.878, lng: -87.63 },
      { name: 'Milwaukee', modes: ['on_site'], lat: 43.038, lng: -87.906 },
    ];
    const preferences = { ...PREFS, titles: ['Existing title'], locationPrefs, radiusKm: 50 };
    let finish!: (value: typeof preferences) => void;
    mocks.getSetupStatus.mockResolvedValue(BASE);
    mocks.getApplyPreferences.mockResolvedValue(preferences).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderPage();
    const titles = (await screen.findByLabelText(
      'Job titles, separated by commas',
    )) as HTMLInputElement;
    fireEvent.change(titles, { target: { value: 'Platform Engineer' } });
    await act(async () => finish(preferences));
    expect(titles.value).toBe('Platform Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    await waitFor(() =>
      expect(mocks.saveApplyPreferences).toHaveBeenCalledWith(
        expect.objectContaining({
          titles: ['Platform Engineer'],
          locationPrefs,
          radiusKm: 50,
        }),
      ),
    );
  });

  it('clears the previous location and saves Hybrid without a city', async () => {
    mocks.getSetupStatus.mockResolvedValue(BASE);
    mocks.getApplyPreferences.mockResolvedValue({
      ...PREFS,
      titles: ['Engineer'],
      locationPrefs: [{ name: 'Chicago', modes: [] }],
    });
    renderPage();
    const place = (await screen.findByLabelText('Where (optional)')) as HTMLInputElement;
    await waitFor(() => expect(place.value).toBe('Chicago'));
    fireEvent.change(place, { target: { value: '' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hybrid' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    await waitFor(() =>
      expect(mocks.saveApplyPreferences).toHaveBeenCalledWith(
        expect.objectContaining({
          locations: [],
          locationPrefs: [],
          remotePref: 'hybrid',
        }),
      ),
    );
  });

  it('prefills blank fields without replacing a title edited while the résumé loads', async () => {
    let finish!: (value: {
      available: true;
      metadata: { targetTitles: string[]; topSkills: string[] };
    }) => void;
    mocks.getSetupStatus.mockResolvedValue(BASE);
    mocks.getEnrichmentSummary.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /from résumé/i }));
    const title = screen.getByLabelText('Target roles, separated by commas') as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Site Reliability Engineer' } });
    await act(async () =>
      finish({
        available: true,
        metadata: { targetTitles: ['Backend Engineer'], topSkills: ['PostgreSQL'] },
      }),
    );
    expect(title.value).toBe('Site Reliability Engineer');
    expect((screen.getByLabelText('Your core skills') as HTMLInputElement).value).toBe(
      'PostgreSQL',
    );
  });

  it('asks for a plan when automatic applying is not included', async () => {
    mocks.getSetupStatus.mockResolvedValue({ ...BASE, preferences: true });
    mocks.saveAIApplySettings.mockRejectedValue(new ApiRequestError('upgrade', 402));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Enable AI Apply' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/need a plan/);
    expect(mocks.saveAIApplySettings).toHaveBeenCalledWith({ enabled: true, mode: 'manual' });
  });

  it('never turns AI Apply on for the member from an impersonated session', async () => {
    mocks.impersonating = true;
    mocks.getSetupStatus.mockResolvedValue({ ...BASE, preferences: true });
    renderPage();
    const button = await screen.findByRole('button', { name: 'Enable AI Apply' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(mocks.saveAIApplySettings).not.toHaveBeenCalled();
  });

  it('enables manual review without activating the catalog autopilot', async () => {
    mocks.getSetupStatus
      .mockResolvedValueOnce({ ...BASE, preferences: true })
      .mockResolvedValue({ ...BASE, preferences: true, matching: true });
    mocks.saveAIApplySettings.mockResolvedValue({});
    mocks.setAutopilot.mockResolvedValue({ enabled: true });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Enable AI Apply' }));
    expect(await screen.findByText('4 of 5 done')).toBeTruthy();
    expect(mocks.saveAIApplySettings).toHaveBeenCalledWith({ enabled: true, mode: 'manual' });
    expect(mocks.setAutopilot).not.toHaveBeenCalled();
  });

  it('skips a step for now and brings it back after the rest are done', async () => {
    mocks.getSetupStatus.mockResolvedValue({
      ...BASE,
      preferences: true,
      matching: true,
      companion: true,
    });
    renderPage();
    expect(
      (await screen.findByRole('progressbar', { name: 'Setup progress' })).getAttribute(
        'aria-valuetext',
      ),
    ).toBe('4 of 5 steps done');
    expect(screen.getByRole('button', { name: 'Make a kit' })).toBeTruthy();
    // The only unfinished step has nothing to give way to.
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
    cleanup();

    mocks.getSetupStatus.mockResolvedValue({ ...BASE, preferences: true, companion: true });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip for now' }));
    expect(screen.queryByRole('button', { name: 'Enable AI Apply' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Make a kit' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
  });

  it('celebrates a finished setup', async () => {
    mocks.getSetupStatus.mockResolvedValue({
      ...BASE,
      preferences: true,
      matching: true,
      kit: true,
      companion: true,
    });
    renderPage();
    expect(await screen.findByText(/You're all set/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Browse companies' })).toBeTruthy();
    expect(screen.getByTestId('get-started-quick-launch')).toBeTruthy();
  });

  it('keeps the page and its title when the steps fail to load, and retries in place', async () => {
    mocks.getSetupStatus.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(BASE);
    renderPage();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load your setup steps.');
    expect(screen.getByRole('heading', { level: 1, name: 'Get started' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('2 of 5 done')).toBeTruthy();
  });
  it('keeps the loaded checklist when a refresh after a saved step fails', async () => {
    mocks.getSetupStatus.mockResolvedValueOnce(BASE).mockRejectedValueOnce(new Error('down'));
    renderPage();
    expect(await screen.findByText('2 of 5 done')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Job titles, separated by commas'), {
      target: { value: 'Backend Engineer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not refresh your setup steps.');
    expect(screen.getByText('2 of 5 done')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Setup progress' })).toBeTruthy();
  });

  it('shows a Pro upgrade prompt when AI Apply is not included in the plan', async () => {
    mocks.getSetupStatus.mockResolvedValue({
      ...BASE,
      preferences: true,
      aiApplyEntitled: false,
    });
    renderPage();
    expect(
      await screen.findByText(
        'AI Apply is a Pro feature. Upgrade to enable it for roles you choose.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('AI Apply is ready for roles you choose.')).toBeNull();
    expect(await screen.findByText(/AI Apply is part of/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See Pro plans' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('career-pro-preview-toggle'));
    expect(screen.getByTestId('career-pro-preview-card').textContent).toContain(
      'AI Apply sends up to 200 applications a month',
    );
  });

  it('asks for the form basics AI Apply needs and saves only the answers changed', async () => {
    mocks.getSetupStatus
      .mockResolvedValueOnce({
        ...BASE,
        preferences: true,
        vault: false,
        vaultMissing: ['needsSponsorship', 'phone'],
      })
      .mockResolvedValue({ ...BASE, preferences: true });
    mocks.getApplicantProfile.mockResolvedValue({
      workAuthorized: true,
      needsSponsorship: null,
      phone: '',
      location: 'Austin, TX',
    });
    mocks.saveApplicantProfile.mockResolvedValue({});
    renderPage();
    expect(await screen.findByText(/Still needed: sponsorship, phone\./)).toBeTruthy();
    const sponsorship = await screen.findByRole('group', {
      name: 'Will you need visa sponsorship?',
    });
    await waitFor(() =>
      expect(
        (
          within(
            screen.getByRole('group', {
              name: 'Are you authorized to work where you are applying?',
            }),
          ).getByRole('radio', { name: 'Yes' }) as HTMLInputElement
        ).checked,
      ).toBe(true),
    );
    fireEvent.click(within(sponsorship).getByRole('radio', { name: 'No' }));
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: ' +1 555 0100 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answers' }));
    await waitFor(() =>
      expect(mocks.saveApplicantProfile).toHaveBeenCalledWith({
        needsSponsorship: false,
        phone: '+1 555 0100',
      }),
    );
    expect(await screen.findByText('Enable AI Apply')).toBeTruthy();
  });

  it('saves the location it composed from the address, which setup does not count on its own', async () => {
    mocks.getSetupStatus
      .mockResolvedValueOnce({
        ...BASE,
        preferences: true,
        vault: false,
        vaultMissing: ['location'],
      })
      .mockResolvedValue({ ...BASE, preferences: true });
    mocks.getApplicantProfile.mockResolvedValue({
      workAuthorized: true,
      needsSponsorship: false,
      phone: '+1 555 0100',
      location: '',
      city: '',
      region: 'Ontario',
      country: 'Canada',
    });
    mocks.saveApplicantProfile.mockResolvedValue({});
    renderPage();
    await waitFor(() =>
      expect((screen.getByLabelText(/^Location/) as HTMLInputElement).value).toBe(
        'Ontario, Canada',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save answers' }));
    await waitFor(() =>
      expect(mocks.saveApplicantProfile).toHaveBeenCalledWith({ location: 'Ontario, Canada' }),
    );
  });

  it('asks for all four basics before saving', async () => {
    mocks.getSetupStatus.mockResolvedValue({ ...BASE, preferences: true, vault: false });
    mocks.getApplicantProfile.mockResolvedValue(null);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Save answers' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Answer all four/);
    expect(mocks.saveApplicantProfile).not.toHaveBeenCalled();
  });

  it('never reads or writes the member’s profile basics from an impersonated session', async () => {
    mocks.impersonating = true;
    mocks.getSetupStatus.mockResolvedValue({ ...BASE, preferences: true, vault: false });
    renderPage();
    expect(await screen.findByText(/Only the member can fill in/)).toBeTruthy();
    expect(mocks.getApplicantProfile).not.toHaveBeenCalled();
  });

  it('requires the Companion once this browser runs it, and points to its setup', async () => {
    document.documentElement.dataset.linearJobCompanion = '0.9.0';
    mocks.bridge = { installed: true, connected: false };
    mocks.getSetupStatus.mockResolvedValue({ ...BASE, preferences: true, matching: true });
    renderPage();
    expect(await screen.findByText('4 of 6 done')).toBeTruthy();
    const connect = screen.getByRole('link', { name: 'Connect Job Companion' });
    expect(connect.getAttribute('href')).toBe('/jobs/apply/ai?view=setup#extension');
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(mocks.getSetupStatus).toHaveBeenCalledTimes(2));
  });

  it.each([
    [
      { accountMismatch: true },
      /paired with another Linear Jobs account/,
      'Reconnect Job Companion',
    ],
    [{ needsReconnect: true }, /needs to reconnect/, 'Reconnect Job Companion'],
    [{ pairingPending: true }, /Confirm in the Job Companion window/, 'Start again'],
  ])(
    'does not count a Companion with a connection problem as connected (%o)',
    async (problem, text, action) => {
      document.documentElement.dataset.linearJobCompanion = '0.9.0';
      mocks.bridge = { installed: true, connected: true, ...problem };
      mocks.getSetupStatus.mockResolvedValue({
        ...BASE,
        preferences: true,
        matching: true,
        kit: true,
      });
      renderPage();
      expect(await screen.findByText('5 of 6 done')).toBeTruthy();
      expect(screen.getByRole('status').textContent).toMatch(text);
      expect(screen.queryByText(/Connected in this browser/)).toBeNull();
      expect(screen.getByRole('link', { name: action }).getAttribute('href')).toBe(
        '/jobs/apply/ai?view=setup#extension',
      );
      expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
    },
  );

  it('requires the Companion on desktop Chrome even before it is installed', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    );
    mocks.getSetupStatus.mockResolvedValue({ ...BASE, preferences: true, matching: true });
    renderPage();
    expect(await screen.findByText('4 of 6 done')).toBeTruthy();
    expect(screen.queryByText(/Optional here/)).toBeNull();
  });

  it('lets an optional Companion step be skipped straight to all set', async () => {
    mocks.getSetupStatus.mockResolvedValue({
      ...BASE,
      preferences: true,
      matching: true,
      kit: true,
    });
    renderPage();
    expect(await screen.findByText('5 of 5 done')).toBeTruthy();
    expect(
      screen.getByText(/Optional here: the Job Companion runs in desktop Chrome/),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Set up Job Companion' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByText(/You're all set/)).toBeTruthy();
    expect(screen.queryByText(/You skipped/)).toBeNull();
  });

  it('leaves the Companion out when the extension is off for this site', async () => {
    mocks.extensionOn = false;
    mocks.getSetupStatus.mockResolvedValue({
      ...BASE,
      preferences: true,
      matching: true,
      kit: true,
    });
    renderPage();
    expect(await screen.findByText(/You're all set/)).toBeTruthy();
    expect(screen.queryByText('Connect Job Companion')).toBeNull();
  });
});
