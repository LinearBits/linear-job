/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSetupStatus: vi.fn(),
  getApplyPreferences: vi.fn(),
  getEnrichmentSummary: vi.fn(),
  saveApplyPreferences: vi.fn(),
  saveAIApplySettings: vi.fn(),
  setAutopilot: vi.fn(),
  impersonating: false,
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
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));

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

describe('Get started', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.impersonating = false;
    mocks.getApplyPreferences.mockResolvedValue(PREFS);
    mocks.saveApplyPreferences.mockImplementation(async (p) => p);
  });
  afterEach(() => cleanup());

  it('opens the first unfinished step and saves targets', async () => {
    mocks.getSetupStatus
      .mockResolvedValueOnce(BASE)
      .mockResolvedValue({ ...BASE, preferences: true });
    renderPage();
    expect(await screen.findByText('1 of 4 done')).toBeTruthy();
    expect(
      screen.getByRole('progressbar', { name: 'Setup progress' }).getAttribute('aria-valuenow'),
    ).toBe('1');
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
    expect(await screen.findByText('2 of 4 done')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn on matching' })).toBeTruthy();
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
    fireEvent.click(await screen.findByRole('radio', { name: /Apply for me/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn on matching' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/need a plan/);
    expect(mocks.saveAIApplySettings).toHaveBeenCalledWith({ enabled: true, mode: 'auto' });
  });

  it('never turns AI Apply on for the member from an impersonated session', async () => {
    mocks.impersonating = true;
    mocks.getSetupStatus.mockResolvedValue({ ...BASE, preferences: true });
    renderPage();
    const button = await screen.findByRole('button', { name: 'Turn on matching' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(mocks.saveAIApplySettings).not.toHaveBeenCalled();
  });

  it('turns matching on for a candidate who reviews every match', async () => {
    mocks.getSetupStatus
      .mockResolvedValueOnce({ ...BASE, preferences: true })
      .mockResolvedValue({ ...BASE, preferences: true, matching: true });
    mocks.saveAIApplySettings.mockResolvedValue({});
    mocks.setAutopilot.mockResolvedValue({ enabled: true });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on matching' }));
    expect(await screen.findByText('3 of 4 done')).toBeTruthy();
    expect(mocks.saveAIApplySettings).toHaveBeenCalledWith({ enabled: true, mode: 'manual' });
    expect(mocks.setAutopilot).toHaveBeenCalledWith('resume');
  });

  it('skips a step for now and brings it back after the rest are done', async () => {
    mocks.getSetupStatus.mockResolvedValue({ ...BASE, preferences: true, matching: true });
    renderPage();
    expect(
      (await screen.findByRole('progressbar', { name: 'Setup progress' })).getAttribute(
        'aria-valuetext',
      ),
    ).toBe('3 of 4 steps done');
    expect(screen.getByRole('button', { name: 'Make a kit' })).toBeTruthy();
    // The only unfinished step has nothing to give way to.
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
    cleanup();

    mocks.getSetupStatus.mockResolvedValue({ ...BASE, resume: true, preferences: true });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip for now' }));
    expect(screen.queryByRole('button', { name: 'Turn on matching' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Make a kit' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
  });

  it('celebrates a finished setup', async () => {
    mocks.getSetupStatus.mockResolvedValue({
      ...BASE,
      preferences: true,
      matching: true,
      kit: true,
    });
    renderPage();
    expect(await screen.findByText(/You're all set/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review matches' })).toBeTruthy();
    expect(screen.getByTestId('get-started-quick-launch')).toBeTruthy();
  });

  it('keeps the page and its title when the steps fail to load, and retries in place', async () => {
    mocks.getSetupStatus.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(BASE);
    renderPage();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load your setup steps.');
    expect(screen.getByRole('heading', { level: 1, name: 'Get started' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('1 of 4 done')).toBeTruthy();
  });
  it('keeps the loaded checklist when a refresh after a saved step fails', async () => {
    mocks.getSetupStatus.mockResolvedValueOnce(BASE).mockRejectedValueOnce(new Error('down'));
    renderPage();
    expect(await screen.findByText('1 of 4 done')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Job titles, separated by commas'), {
      target: { value: 'Backend Engineer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not refresh your setup steps.');
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Setup progress' })).toBeTruthy();
  });

  it('shows a Pro upgrade prompt when AI Apply is not included in the plan', async () => {
    mocks.getSetupStatus.mockResolvedValue({
      ...BASE,
      preferences: true,
      aiApplyEntitled: false,
    });
    renderPage();
    expect(await screen.findByText(/Matching and AI Apply are part of/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See Pro plans' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('career-pro-preview-toggle'));
    expect(screen.getByTestId('career-pro-preview-card').textContent).toContain(
      'AI Apply sends up to 200 applications a month',
    );
  });
});
