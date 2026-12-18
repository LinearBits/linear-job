/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  interviewsFlag: true,
  scheduling: true,
  eventTypes: [] as unknown[] | null,
}));
const listEventTypes = vi.hoisted(() => vi.fn());
const copyText = vi.hoisted(() => vi.fn());

vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureGate: () => (keys: readonly string[]) =>
    !keys.includes('jobs_interviews') || state.interviewsFlag,
}));
vi.mock('@/platform/api/calendlyApi', () => ({ listEventTypes }));
vi.mock('@/platform/clipboard', () => ({ copyText }));
vi.mock('../useSchedulingAvailable', () => ({ useSchedulingAvailable: () => state.scheduling }));
const bridge = vi.hoisted(() => ({ next: null as unknown }));
vi.mock('./learnInterviewBridge', () => ({
  useNextJobsInterview: () => bridge.next,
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
  state.interviewsFlag = true;
  state.scheduling = true;
  listEventTypes.mockReset();
  listEventTypes.mockResolvedValue([]);
  copyText.mockReset().mockResolvedValue(true);
  bridge.next = null;
});

afterEach(cleanup);

describe('InterviewSidebar', () => {
  it('shows the next scheduled Jobs interview and routes mock prep inside Jobs', () => {
    const next = {
      eventId: 'e1',
      day: '2026-11-20',
      startsAt: '2026-11-20T15:00:00',
      title: 'Onsite',
      companyName: 'Google',
      countdownLabel: 'In 2 days',
      location: 'Google Meet',
    };
    bridge.next = next;
    renderSidebar();
    expect(screen.getByRole('note').textContent).toContain('Google');
    expect(screen.getByRole('note').textContent).toContain('In 2 days');
    expect(screen.getByRole('note').querySelector('time')?.dateTime).toBe(next.startsAt);
    expect(screen.queryByText('Practice in Learn')).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Practice in Mock Interviews' }).getAttribute('href'),
    ).toBe('/jobs/pipeline/interviews/mock');
  });

  it('offers Mock Interviews when no upcoming round is scheduled', () => {
    renderSidebar();
    expect(screen.queryByText('Practice in Learn')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Mock Interviews' }).getAttribute('href')).toBe(
      '/jobs/pipeline/interviews/mock',
    );
  });

  it('hides mock interview section when jobs_interviews is switched off', () => {
    state.interviewsFlag = false;
    renderSidebar();
    expect(screen.queryByText('Practice in Learn')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Mock interviews' })).toBeNull();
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
    state.interviewsFlag = false;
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
