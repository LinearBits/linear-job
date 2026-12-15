/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createEventType: vi.fn(),
  getAvailability: vi.fn(),
  listEventTypes: vi.fn(),
  replaceRules: vi.fn(),
}));

vi.mock('@/platform/api/calendlyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/calendlyApi')>()),
  createEventType: (...args: unknown[]) => mocks.createEventType(...args),
  getAvailability: (...args: unknown[]) => mocks.getAvailability(...args),
  listEventTypes: (...args: unknown[]) => mocks.listEventTypes(...args),
  replaceRules: (...args: unknown[]) => mocks.replaceRules(...args),
}));

vi.mock('@/surfaces/career/calendly/ShareEventModal', () => ({
  ShareEventModal: ({ open, eventType }: { open: boolean; eventType: { title: string } | null }) =>
    open && eventType ? <div role="dialog" aria-label={`Share ${eventType.title}`} /> : null,
}));

vi.mock('@jobs/shell/components/LearnLink', () => ({
  LearnLink: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { ScheduleInterviewDrawer } from './ScheduleInterviewDrawer';

const job = {
  id: 'job-1',
  source: 'remote',
  title: 'Backend Engineer',
  companyName: 'Linear Bits',
} as unknown as JobSummary;

const eventType = {
  id: 'event-type-1',
  publicToken: 'public-1',
  linkEnabled: true,
  title: 'Interview — Linear Bits',
  durationMinutes: 45,
  kind: 'interview',
  jobId: 'job-1',
  jobTitle: 'Backend Engineer',
  jobCompany: 'Linear Bits',
};

function renderDrawer() {
  return render(
    <MemoryRouter>
      <ScheduleInterviewDrawer job={job} application={null} onClose={() => {}} />
    </MemoryRouter>,
  );
}

describe('ScheduleInterviewDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listEventTypes.mockResolvedValue([]);
    mocks.getAvailability.mockResolvedValue({ rules: [], overrides: [] });
  });

  afterEach(() => cleanup());

  it('reopens the existing interview link for this job and shares it', async () => {
    mocks.listEventTypes.mockResolvedValue([eventType]);
    renderDrawer();

    fireEvent.click(await screen.findByRole('button', { name: 'Share link' }));

    expect(screen.getByRole('dialog', { name: 'Share Interview — Linear Bits' })).toBeTruthy();
    expect(mocks.createEventType).not.toHaveBeenCalled();
  });

  it('creates the link with default hours when none are set, then opens sharing', async () => {
    mocks.replaceRules.mockResolvedValue({
      rules: [{ id: 'r1', dayOfWeek: 1, startMinute: 540, endMinute: 1020 }],
      overrides: [],
    });
    mocks.createEventType.mockResolvedValue(eventType);
    renderDrawer();

    fireEvent.click(await screen.findByRole('button', { name: 'Create booking link' }));

    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: 'Share Interview — Linear Bits' })).toBeTruthy(),
    );
    expect(mocks.replaceRules).toHaveBeenCalledTimes(1);
    expect(mocks.createEventType).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'interview', jobId: 'job-1' }),
    );
  });

  it('does not create a link when the weekly hours could not be saved', async () => {
    mocks.replaceRules.mockResolvedValue(null);
    renderDrawer();

    fireEvent.click(await screen.findByRole('button', { name: 'Create booking link' }));

    expect(
      await screen.findByText(
        'Your weekly hours could not be set. Set them in the Scheduler, then try again.',
      ),
    ).toBeTruthy();
    expect(mocks.createEventType).not.toHaveBeenCalled();
  });

  it('says so when scheduling cannot be read, and retries', async () => {
    mocks.listEventTypes.mockResolvedValueOnce(null);
    renderDrawer();

    expect(await screen.findByText('Scheduling could not be loaded.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: /Create booking link/ })).toBeTruthy();
    expect(mocks.listEventTypes).toHaveBeenCalledTimes(2);
  });
});
