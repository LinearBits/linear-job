/** @vitest-environment happy-dom */
import {
  fireEvent,
  render as testingRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  groupInterviews,
  interviewCountdown,
  interviewZoneTime,
  InterviewRequestsPanel,
} from './InterviewRequestsPanel';
import { InterviewCalendar } from './InterviewCalendar';
import { InterviewEventsProvider } from './interviewEventsStore';

const api = vi.hoisted(() => ({
  listInterviewEvents: vi.fn(),
  updateInterviewEvent: vi.fn(),
}));
const client = vi.hoisted(() => ({ apiRequestOrThrow: vi.fn() }));
vi.mock('@jobs/platform/api/platformClient', () => client);
const toasts = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => toasts }));

vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => api);

const download = vi.hoisted(() => ({ triggerDownload: vi.fn() }));
vi.mock('@jobs/shell/hub/resume-lab/applicantKitExport', () => download);

const request: InterviewEvent = {
  id: '11111111-1111-1111-1111-111111111111',
  sourceMessageId: 12,
  threadId: '22222222-2222-2222-2222-222222222222',
  status: 'action_required',
  title: 'Phone screen with Acme',
  counterpart: 'recruiter@acme.example',
  summary: 'The recruiter asked the candidate to choose a phone-screen time.',
  confidence: 93,
  actionUrl: 'https://scheduler.example.com/acme',
  createdAt: '2026-07-21T12:00:00Z',
  updatedAt: '2026-07-21T12:00:00Z',
};

/** Panels link into the Jobs router, so every render needs one. */
function render(ui: ReactElement) {
  return testingRender(ui, { wrapper: MemoryRouter });
}

describe('InterviewRequestsPanel', () => {
  beforeEach(() => {
    api.listInterviewEvents.mockReset().mockResolvedValue([request]);
    api.updateInterviewEvent.mockReset().mockResolvedValue({
      ...request,
      status: 'completed',
    });
  });

  it('shows a detected scheduling request and its safe employer action', async () => {
    render(<InterviewRequestsPanel />);

    expect(await screen.findByText('Phone screen with Acme')).toBeTruthy();
    const link = screen.getByRole('link', { name: /schedule on scheduler\.example\.com/i });
    expect(link.getAttribute('href')).toBe('https://scheduler.example.com/acme');
    expect(screen.getByText('93% sure this is an interview request')).toBeTruthy();
  });

  it('lets the candidate mark a request handled', async () => {
    render(<InterviewRequestsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /mark handled/i }));

    await waitFor(() => {
      expect(api.updateInterviewEvent).toHaveBeenCalledWith(request.id, 'complete');
    });
    expect(screen.queryByText('Phone screen with Acme')).toBeNull();
    expect(screen.getAllByRole('status')[0]!.textContent).toBe(
      'Marked “Phone screen with Acme” handled.',
    );
  });

  it('acts on a second request while the first is still saving', async () => {
    const other: InterviewEvent = {
      ...request,
      id: '33333333-3333-3333-3333-333333333333',
      title: 'Phone screen with Globex',
    };
    api.listInterviewEvents.mockResolvedValue([request, other]);
    let finishFirst: (value: InterviewEvent) => void = () => {};
    api.updateInterviewEvent
      .mockImplementationOnce(
        () => new Promise<InterviewEvent>((resolve) => (finishFirst = resolve)),
      )
      .mockResolvedValueOnce({ ...other, status: 'completed' });
    render(<InterviewRequestsPanel />);
    const buttons = await screen.findAllByRole('button', { name: /mark handled/i });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]!);
    fireEvent.click(buttons[1]!);
    await waitFor(() => expect(api.updateInterviewEvent).toHaveBeenCalledTimes(2));
    expect(api.updateInterviewEvent).toHaveBeenNthCalledWith(1, request.id, 'complete');
    expect(api.updateInterviewEvent).toHaveBeenNthCalledWith(2, other.id, 'complete');
    finishFirst({ ...request, status: 'completed' });
    await waitFor(() => expect(screen.queryByText('Phone screen with Acme')).toBeNull());
  });

  it('counts down in minutes, then hours today, then calendar days', () => {
    const now = new Date(2026, 10, 15, 9, 0).getTime();
    const at = (h: number, m = 0, day = 15) => new Date(2026, 10, day, h, m).toISOString();
    expect(interviewCountdown(at(9, 45), now)).toBe('In 45m');
    expect(interviewCountdown(at(10, 20), now)).toBe('In 1h');
    expect(interviewCountdown(at(23, 0), now)).toBe('In 14h');
    expect(interviewCountdown(at(8, 0, 16), now)).toBe('Tomorrow');
    expect(interviewCountdown(at(8, 0, 18), now)).toBe('In 3d');
    expect(interviewCountdown(at(8, 0), now)).toBeNull();
  });

  it('keeps Open email and Dismiss in the card’s More menu', async () => {
    render(<InterviewRequestsPanel />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'More actions: Phone screen with Acme' }),
    );
    const menu = await screen.findByRole('dialog', {
      name: 'More actions: Phone screen with Acme',
    });
    expect(
      within(menu)
        .getByRole('link', { name: /open email/i })
        .getAttribute('href'),
    ).toBe(`/jobs/pipeline/inbox?thread=${request.threadId}`);
    expect(within(menu).queryByRole('button', { name: /add to calendar/i })).toBeNull();
    fireEvent.click(within(menu).getByRole('button', { name: /dismiss/i }));

    await waitFor(() => {
      expect(api.updateInterviewEvent).toHaveBeenCalledWith(request.id, 'dismiss');
    });
  });

  it('does not promote an insecure email link into a scheduling action', async () => {
    api.listInterviewEvents.mockResolvedValue([
      { ...request, actionUrl: 'http://scheduler.example.com/acme' },
    ]);
    render(<InterviewRequestsPanel />);

    expect(await screen.findByText('Phone screen with Acme')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /schedule on/i })).toBeNull();
  });

  it('shows a first-party employer interview without candidate-owned status actions', async () => {
    api.listInterviewEvents.mockResolvedValue([
      {
        id: '33333333-3333-3333-3333-333333333333',
        source: 'first_party',
        threadId: request.threadId,
        applicationId: '44444444-4444-4444-4444-444444444444',
        jobId: '55555555-5555-5555-5555-555555555555',
        status: 'scheduled',
        title: 'Product Engineer interview',
        counterpart: 'Acme',
        summary: 'Acme scheduled a first-party interview.',
        confidence: 100,
        startsAt: '2099-07-29T23:00:00Z',
        endsAt: '2099-07-30T00:00:00Z',
        actionUrl: 'https://meet.example.com/interview',
        createdAt: '2026-07-21T12:00:00Z',
        updatedAt: '2026-07-21T12:00:00Z',
      },
    ]);

    render(<InterviewRequestsPanel />);

    expect(await screen.findByText('Employer scheduled')).toBeTruthy();
    expect(screen.getByRole('link', { name: /join on meet\.example\.com/i })).toBeTruthy();
    expect(screen.queryByText('93% sure this is an interview request')).toBeNull();
    expect(screen.queryByRole('button', { name: /mark handled/i })).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: 'More actions: Product Engineer interview' }),
    );
    const menu = await screen.findByRole('dialog', {
      name: 'More actions: Product Engineer interview',
    });
    expect(
      within(menu)
        .getByRole('link', { name: /open conversation/i })
        .getAttribute('href'),
    ).toBe(`/jobs/pipeline/inbox?thread=${request.threadId}`);
    expect(within(menu).queryByRole('button', { name: /dismiss/i })).toBeNull();
    fireEvent.click(within(menu).getByRole('button', { name: /^Add to calendar/ }));
    const [blob, filename] = download.triggerDownload.mock.calls.at(-1) as [Blob, string];
    expect(filename).toBe('product-engineer-interview.ics');
    expect(blob.type).toBe('text/calendar;charset=utf-8');
    expect(await blob.text()).toContain('DTSTART:20990729T230000Z');
  });

  it('marks an interview that already ended as past and drops its join link', async () => {
    api.listInterviewEvents.mockResolvedValue([
      {
        id: '66666666-6666-6666-6666-666666666666',
        source: 'first_party',
        threadId: request.threadId,
        status: 'scheduled',
        title: 'Past loop',
        counterpart: 'Acme',
        summary: '',
        confidence: 100,
        startsAt: '2020-01-01T10:00:00Z',
        endsAt: '2020-01-01T11:00:00Z',
        actionUrl: 'https://meet.example.com/old',
        createdAt: '2020-01-01T00:00:00Z',
        updatedAt: '2020-01-01T00:00:00Z',
      },
    ]);

    render(<InterviewRequestsPanel />);

    // Past interviews sit below, folded away, never ahead of upcoming ones.
    expect(await screen.findByText('No interviews coming up')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Past interviews/ }));
    expect(screen.getByText('Took place')).toBeTruthy();
    expect(screen.queryByText('Employer scheduled')).toBeNull();
    expect(screen.queryByRole('link', { name: /join on/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More actions: Past loop' }));
    const menu = await screen.findByRole('dialog', { name: 'More actions: Past loop' });
    expect(within(menu).queryByRole('button', { name: /add to calendar/i })).toBeNull();
  });

  it('does not render a dead conversation link when no thread exists', async () => {
    api.listInterviewEvents.mockResolvedValue([
      {
        ...request,
        source: 'first_party',
        sourceMessageId: 0,
        threadId: '',
      },
    ]);

    render(<InterviewRequestsPanel />);

    expect(await screen.findByText('Phone screen with Acme')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /open conversation/i })).toBeNull();
  });

  it('lists upcoming interviews soonest first, ahead of past ones', () => {
    const now = Date.parse('2026-11-18T12:00:00Z');
    const at = (iso: string, extra: Partial<InterviewEvent> = {}): InterviewEvent => ({
      ...request,
      id: iso,
      status: 'scheduled',
      startsAt: iso,
      ...extra,
    });
    const groups = groupInterviews(
      [
        at('2026-11-16T15:00:00Z'),
        at('2026-11-25T15:00:00Z'),
        at('2026-11-19T05:30:00Z'),
        at('2026-11-10T15:00:00Z', { status: 'completed' }),
        at('2026-11-20T15:00:00Z', { status: 'dismissed' }),
        { ...request, id: 'reply' },
      ],
      now,
    );
    expect(groups.reply.map((e) => e.id)).toEqual(['reply']);
    expect(groups.upcoming.map((e) => e.id)).toEqual([
      '2026-11-19T05:30:00Z',
      '2026-11-25T15:00:00Z',
    ]);
    expect(groups.past.map((e) => e.id)).toEqual(['2026-11-16T15:00:00Z', '2026-11-10T15:00:00Z']);
  });

  it('shows the interview’s own clock only when it reads differently', () => {
    // 23:30 in Chicago is still the same evening in Los Angeles, the next morning in London.
    const late = '2026-11-19T05:30:00Z';
    expect(interviewZoneTime(late, 'America/Chicago', 'America/Chicago')).toBeNull();
    expect(interviewZoneTime(late, 'America/Los_Angeles', 'America/Chicago')).toMatch(/9:30/);
    expect(interviewZoneTime(late, 'America/Los_Angeles', 'America/Chicago')).not.toMatch(
      /Thu|Wed/,
    );
    expect(interviewZoneTime(late, 'Europe/London', 'America/Chicago')).toMatch(/Thu.*5:30/);
    expect(interviewZoneTime(late, 'Not/AZone', 'America/Chicago')).toBeNull();
    expect(interviewZoneTime(late, '', 'America/Chicago')).toBeNull();
  });

  it('offers Undo after marking handled, which reopens the request', async () => {
    toasts.push.mockReset();
    api.updateInterviewEvent.mockImplementation(async (id: string, action: string) => ({
      ...request,
      id,
      status: action === 'reopen' ? 'action_required' : 'completed',
    }));
    render(<InterviewRequestsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /mark handled/i }));
    await waitFor(() => expect(toasts.push).toHaveBeenCalled());
    expect(screen.queryByText('Phone screen with Acme')).toBeNull();
    const [, , action] = toasts.push.mock.calls[0] as [string, string, { onClick: () => void }];
    action.onClick();
    expect(await screen.findByText('Phone screen with Acme')).toBeTruthy();
    expect(api.updateInterviewEvent).toHaveBeenLastCalledWith(request.id, 'reopen');
  });

  it('moves the same interview between calendar days and keeps its completed date', async () => {
    const scheduled = {
      ...request,
      status: 'scheduled',
      startsAt: new Date(2099, 6, 21, 10).toISOString(),
    };
    const moved = {
      ...scheduled,
      startsAt: new Date(2099, 6, 26, 14).toISOString(),
      updatedAt: '2099-07-20T12:00:00Z',
    };
    api.updateInterviewEvent
      .mockResolvedValueOnce(scheduled)
      .mockResolvedValueOnce(moved)
      .mockResolvedValueOnce({ ...moved, status: 'completed' });
    render(
      <InterviewEventsProvider>
        <InterviewRequestsPanel />
        <InterviewCalendar now={new Date(2099, 6, 20)} />
      </InterviewEventsProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.change(screen.getByLabelText('Interview date and time'), {
      target: { value: '2099-07-21T10:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save to calendar' }));
    expect(await screen.findByRole('gridcell', { name: 'Jul 21, 1 interview' })).toBeTruthy();
    expect(api.updateInterviewEvent).toHaveBeenCalledWith(request.id, 'schedule', {
      startsAt: scheduled.startsAt,
      timezone: expect.any(String),
      expectedUpdatedAt: request.updatedAt,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reschedule' }));
    fireEvent.change(screen.getByLabelText('Interview date and time'), {
      target: { value: '2099-07-26T14:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save new time' }));
    const day = await screen.findByRole('gridcell', { name: 'Jul 26, 1 interview' });
    expect(screen.queryByRole('gridcell', { name: 'Jul 21, 1 interview' })).toBeNull();
    fireEvent.click(day);
    fireEvent.click(screen.getByRole('button', { name: 'More actions: Phone screen with Acme' }));
    const menu = await screen.findByRole('dialog', {
      name: 'More actions: Phone screen with Acme',
    });
    fireEvent.click(within(menu).getByRole('button', { name: /mark done/i }));
    expect(await screen.findByText('Done')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Past interviews/ })).toBeTruthy();
    expect(api.listInterviewEvents).toHaveBeenCalledTimes(1);
  });

  it('takes a dismissed interview off the calendar at once', async () => {
    api.listInterviewEvents.mockResolvedValue([
      { ...request, status: 'scheduled', startsAt: '2099-07-29T15:00:00Z' },
    ]);
    api.updateInterviewEvent.mockResolvedValue({ ...request, status: 'dismissed' });
    render(
      <InterviewEventsProvider>
        <InterviewRequestsPanel />
        <InterviewCalendar now={new Date('2099-07-20T12:00:00Z')} />
      </InterviewEventsProvider>,
    );
    expect(await screen.findByRole('gridcell', { name: /, 1 interview$/ })).toBeTruthy();
    expect(api.listInterviewEvents).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'More actions: Phone screen with Acme' }));
    const menu = await screen.findByRole('dialog', {
      name: 'More actions: Phone screen with Acme',
    });
    fireEvent.click(within(menu).getByRole('button', { name: /dismiss/i }));
    await waitFor(() => expect(screen.queryByRole('gridcell', { name: /interview/ })).toBeNull());
  });
});
