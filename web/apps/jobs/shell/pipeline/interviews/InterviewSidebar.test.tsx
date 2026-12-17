/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  setupFlag: true,
  learn: true,
  missingItem: false,
  scheduling: true,
  profile: {} as Record<string, unknown>,
  eventTypes: [] as unknown[] | null,
}));
const nav = vi.hoisted(() => ({ openProblem: vi.fn(), enterLearn: vi.fn() }));
const openInterviewSetup = vi.hoisted(() => vi.fn());
const listEventTypes = vi.hoisted(() => vi.fn());
const copyText = vi.hoisted(() => vi.fn());
const nextItem = vi.hoisted(() => ({ id: 'two-sum' as string | null }));

vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureGate: () => (keys: readonly string[]) =>
    (!keys.includes('interview_setup') || state.setupFlag) &&
    (!keys.includes('learn') || state.learn),
}));
vi.mock('@/store/persistence/learnProfile', () => ({
  useDeviceLearnProfile: () => ({ profile: state.profile }),
}));
vi.mock('@/store/persistence/progress', () => ({ useProgressStats: () => ({}) }));
vi.mock('@/content/catalogStore', () => ({
  useLiveCatalog: () => ({ getItem: () => (state.missingItem ? undefined : {}) }),
}));
vi.mock('@/store/workspace', () => ({ useWorkspaceNavigation: () => nav }));
vi.mock('@/surfaces/learning/learn/interview-setup/interviewSetupStore', () => ({
  openInterviewSetup,
}));
vi.mock('@/surfaces/learning/learn/interview-setup/interviewSetup', () => ({
  interviewChipLabel: (profile: { targetCompanyId?: string }) =>
    profile.targetCompanyId ? 'Google · 11 days' : null,
}));
vi.mock('@/surfaces/learning/learn/dashboard/learningInsights', () => ({
  normalizeLearningProfile: (profile: unknown) => profile,
}));
vi.mock('@/surfaces/learning/learn/plans/data/companyPlanTemplates', () => ({
  nextCompanyTemplateItemId: (_company: string, skip: (id: string) => boolean) =>
    nextItem.id && !skip(nextItem.id) ? nextItem.id : null,
}));
vi.mock('@/platform/api/calendlyApi', () => ({ listEventTypes }));
vi.mock('@/platform/clipboard', () => ({ copyText }));
vi.mock('../useSchedulingAvailable', () => ({ useSchedulingAvailable: () => state.scheduling }));
const bridge = vi.hoisted(() => ({ next: null as unknown, adopt: vi.fn() }));
vi.mock('./learnInterviewBridge', () => ({
  useNextJobsInterview: () => bridge.next,
  adoptJobsInterview: bridge.adopt,
  learnProfileMatches: (profile: { interviewDate?: string }, next: { day: string }) =>
    profile.interviewDate === next.day,
}));

import { InterviewSidebar } from './InterviewSidebar';

function renderSidebar() {
  return render(
    <MemoryRouter>
      <InterviewSidebar />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  state.setupFlag = true;
  state.learn = true;
  state.missingItem = false;
  state.scheduling = true;
  state.profile = {};
  nextItem.id = 'two-sum';
  nav.openProblem.mockReset();
  nav.enterLearn.mockReset();
  openInterviewSetup.mockReset();
  listEventTypes.mockReset();
  listEventTypes.mockResolvedValue([]);
  copyText.mockReset().mockResolvedValue(true);
  bridge.next = null;
  bridge.adopt.mockReset();
});

afterEach(cleanup);

describe('InterviewSidebar', () => {
  it('offers the next scheduled Jobs interview as the Learn interview', () => {
    const next = {
      eventId: 'e1',
      day: '2026-11-20',
      startsAt: '2026-11-20T15:00:00',
      title: 'Onsite',
      companyName: 'Google',
      learnCompanyId: 'google',
    };
    bridge.next = next;
    renderSidebar();
    expect(screen.getByRole('note').textContent).toContain('Google');
    expect(screen.getByRole('note').textContent).toContain('Use this company and date');
    expect(screen.getByRole('note').querySelector('time')?.dateTime).toBe(next.startsAt);
    expect(screen.queryByRole('button', { name: 'Set your interview' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Set manually' }));
    expect(openInterviewSetup).toHaveBeenCalledOnce();
    expect(bridge.adopt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Prepare for this interview' }));
    expect(bridge.adopt).toHaveBeenCalledWith(next);
  });

  it('makes it clear when only the date will change in Learn', () => {
    bridge.next = {
      day: '2026-11-20',
      startsAt: '2026-11-20T15:00:00',
      title: 'Final round',
      learnCompanyId: null,
    };
    state.profile = { targetCompanyId: 'google' };
    renderSidebar();
    expect(screen.getByRole('note').textContent).toContain('Your practice company stays the same.');
    expect(screen.getByText('Google · 11 days')).toBeTruthy();
    expect(bridge.adopt).not.toHaveBeenCalled();
  });

  it('stays quiet once Learn already has that interview', () => {
    bridge.next = { day: '2026-11-20', startsAt: '2026-11-20T15:00:00', title: 'x' };
    state.profile = { interviewDate: '2026-11-20' };
    renderSidebar();
    expect(screen.queryByRole('button', { name: 'Prepare for this interview' })).toBeNull();
  });

  it('asks for the interview when none is set, then opens setup', () => {
    renderSidebar();
    fireEvent.click(screen.getByRole('button', { name: 'Set your interview' }));
    expect(openInterviewSetup).toHaveBeenCalledWith({ source: 'chip' });
  });

  it('shows the interview and opens its next problem', () => {
    state.profile = { targetCompanyId: 'google' };
    renderSidebar();
    expect(screen.getByText('Google · 11 days')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Practice the next problem/ }));
    expect(nav.openProblem).toHaveBeenCalledWith('two-sum');

    fireEvent.click(screen.getByRole('button', { name: 'Change your interview' }));
    expect(openInterviewSetup).toHaveBeenCalledOnce();
  });

  it.each(['complete', 'unavailable'])('opens Learn for a %s company plan', (reason) => {
    state.profile = { targetCompanyId: 'google' };
    if (reason === 'complete') nextItem.id = null;
    else state.missingItem = true;
    renderSidebar();
    fireEvent.click(screen.getByRole('button', { name: 'Open Learn' }));
    expect(nav.enterLearn).toHaveBeenCalledOnce();
    expect(nav.openProblem).not.toHaveBeenCalled();
  });

  it.each(['setupFlag', 'learn'] as const)('hides prep when %s is switched off', (flag) => {
    state[flag] = false;
    renderSidebar();
    expect(screen.queryByText('Practice in Learn')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set your interview' })).toBeNull();
  });

  it('lists live booking links with a copy button', async () => {
    listEventTypes.mockResolvedValue([
      {
        id: 'e1',
        title: 'Tech screen',
        durationMinutes: 45,
        linkEnabled: true,
        publicToken: 't',
        status: 'active',
      },
      {
        id: 'e2',
        title: 'Hidden',
        durationMinutes: 30,
        linkEnabled: false,
        publicToken: 'u',
        status: 'active',
      },
      {
        id: 'e3',
        title: 'Old role',
        durationMinutes: 30,
        linkEnabled: true,
        publicToken: 'old',
        status: 'archived',
      },
      {
        id: 'e4',
        title: 'Missing token',
        durationMinutes: 30,
        linkEnabled: true,
        publicToken: '',
        status: 'active',
      },
    ]);
    renderSidebar();
    expect(await screen.findByText('Tech screen')).toBeTruthy();
    expect(screen.queryByText('Hidden')).toBeNull();
    expect(screen.queryByText('Old role')).toBeNull();
    expect(screen.queryByText('Missing token')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Copy Tech screen link' }));
    expect(await screen.findByRole('button', { name: 'Tech screen link copied' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Scheduler/ }).getAttribute('href')).toBe(
      '/jobs/pipeline/scheduler',
    );
    expect(screen.getByRole('link', { name: 'Availability' }).getAttribute('href')).toBe(
      '/jobs/pipeline/scheduler#availability',
    );
    expect(screen.getByRole('link', { name: 'Bookings' }).getAttribute('href')).toBe(
      '/jobs/pipeline/scheduler#bookings',
    );
  });

  it('provides the booking URL for manual copy when clipboard access fails', async () => {
    listEventTypes.mockResolvedValue([
      {
        id: 'e1',
        title: 'Tech screen',
        durationMinutes: 45,
        linkEnabled: true,
        publicToken: 'abc',
        status: 'active',
      },
    ]);
    copyText.mockResolvedValueOnce(false);
    renderSidebar();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy Tech screen link' }));
    const field = await screen.findByRole('textbox', { name: /Couldn’t copy/ });
    expect((field as HTMLInputElement).value).toMatch(/\/book\/abc$/);
    expect(field.hasAttribute('readonly')).toBe(true);
  });

  it('says when booking links fail to load and retries', async () => {
    listEventTypes.mockResolvedValueOnce(null);
    renderSidebar();
    expect(await screen.findByText('Couldn’t load your booking links.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/No active booking links/)).toBeTruthy();
    expect(listEventTypes).toHaveBeenCalledTimes(2);
  });

  it('renders no column at all when both cards are off', () => {
    state.setupFlag = false;
    state.scheduling = false;
    renderSidebar();
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('leaves booking links out while scheduling is closed', () => {
    state.scheduling = false;
    renderSidebar();
    expect(screen.queryByText('Booking links')).toBeNull();
    expect(listEventTypes).not.toHaveBeenCalled();
  });

  it('opens the prep notes sheet and switches between cheatsheet and debrief', () => {
    renderSidebar();
    expect(screen.queryByTestId('interview-cheatsheet-view')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Prep notes/ }));
    expect(screen.getByRole('dialog', { name: 'Prep notes' })).toBeTruthy();
    expect(screen.getByTestId('interview-cheatsheet-view')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Debrief' }));
    expect(screen.getByTestId('interview-debrief-view')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Rate confidence 5 of 5' }));
    expect(
      screen.getByRole('button', { name: 'Rate confidence 5 of 5' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(screen.queryByRole('dialog', { name: 'Prep notes' })).toBeNull();
  });

  it('keeps a signed-out visitor’s prep notes on this device', () => {
    localStorage.clear();
    renderSidebar();
    fireEvent.click(screen.getByRole('button', { name: /Prep notes/ }));
    expect(screen.getByText('Saved on this device')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Debrief' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rate confidence 2 of 5' }));
    expect(JSON.parse(localStorage.getItem('jobs.interviewPrepPad.v1') ?? '{}')).toMatchObject({
      mode: 'debrief',
      confidence: 2,
    });
  });
});
