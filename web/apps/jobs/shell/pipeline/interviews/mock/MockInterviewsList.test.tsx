/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  listMockInterviews: vi.fn(),
  createMockInterview: vi.fn(),
  deleteMockInterview: vi.fn(),
}));
const sources = vi.hoisted(() => ({
  listResumesResult: vi.fn(),
  fetchApplicationsPage: vi.fn(),
}));

const integrations = vi.hoisted(() => ({ getProfileIntegrations: vi.fn() }));

vi.mock('@/platform/api/profileIntegrationsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/profileIntegrationsApi')>()),
  ...integrations,
  getIntegrationCatalog: vi.fn().mockResolvedValue(null),
}));
vi.mock('./mockInterviewApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mockInterviewApi')>()),
  ...api,
}));
vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  listResumesResult: sources.listResumesResult,
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  fetchApplicationsPage: sources.fetchApplicationsPage,
}));

import { MockInterviewsList } from './MockInterviewsList';

function app(id: string, status: string, jobTitle: string) {
  return { id, status, jobTitle, jobCompany: 'Acme', jobId: '', job: null };
}

function renderList(path = '/jobs/pipeline/interviews/mock') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/jobs/pipeline/interviews/mock" element={<MockInterviewsList />} />
        <Route path="/jobs/pipeline/interviews/mock/:id" element={<p>Session page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MockInterviewsList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    integrations.getProfileIntegrations.mockResolvedValue({ ok: false });
    sources.listResumesResult.mockResolvedValue({
      ok: true,
      data: [{ id: 'r1', title: 'Main résumé' }],
    });
    sources.fetchApplicationsPage.mockResolvedValue({
      applications: [
        app('a1', 'applied', 'Data Engineer'),
        app('a2', 'interviewing', 'Backend Engineer'),
      ],
      total: 2,
    });
    api.listMockInterviews.mockResolvedValue([]);
    api.createMockInterview.mockResolvedValue({ id: 'mi-9' });
    api.deleteMockInterview.mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());

  it('starts a mock interview for the role in interview first', async () => {
    renderList();
    expect(await screen.findByText('No mock interviews yet')).toBeTruthy();
    const role = (await screen.findByDisplayValue(
      'Backend Engineer · Acme (interviewing)',
    )) as HTMLSelectElement;
    expect(role.value).toBe('a2');
    fireEvent.click(screen.getByRole('button', { name: 'Start mock interview' }));
    await waitFor(() =>
      expect(api.createMockInterview).toHaveBeenCalledWith({
        resumeId: 'r1',
        questionCount: 6,
        applicationId: 'a2',
      }),
    );
    expect(await screen.findByText('Session page')).toBeTruthy();
  });

  it('always sends the picked question count, the default included', async () => {
    renderList();
    await screen.findByDisplayValue('Backend Engineer · Acme (interviewing)');
    fireEvent.change(screen.getByLabelText('Questions'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start mock interview' }));
    await waitFor(() =>
      expect(api.createMockInterview).toHaveBeenCalledWith(
        expect.objectContaining({ questionCount: 10 }),
      ),
    );
  });

  it('starts from a pasted job and keeps the button off until a role is given', async () => {
    renderList();
    fireEvent.click(await screen.findByRole('radio', { name: 'Paste a job' }));
    const start = screen.getByRole('button', { name: 'Start mock interview' }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('Senior Backend Engineer'), {
      target: { value: 'SRE' },
    });
    fireEvent.change(screen.getByPlaceholderText('Paste the posting so the questions match it'), {
      target: { value: 'Kubernetes and on-call.' },
    });
    fireEvent.click(start);
    await waitFor(() =>
      expect(api.createMockInterview).toHaveBeenCalledWith({
        resumeId: 'r1',
        questionCount: 6,
        title: 'SRE',
        company: '',
        jobDescription: 'Kubernetes and on-call.',
      }),
    );
  });

  it('presets the role from the link and shows server errors', async () => {
    api.createMockInterview.mockRejectedValue(
      new Error('You have started 20 mock interviews today.'),
    );
    renderList('/jobs/pipeline/interviews/mock?applicationId=a1');
    const role = (await screen.findByDisplayValue('Data Engineer · Acme')) as HTMLSelectElement;
    expect(role.value).toBe('a1');
    fireEvent.click(screen.getByRole('button', { name: 'Start mock interview' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'You have started 20 mock interviews today.',
    );
  });

  it('names the connected AI instead of asking to connect one', async () => {
    integrations.getProfileIntegrations.mockResolvedValue({
      ok: true,
      data: { openai: { configured: false }, ai: { activeProvider: 'anthropic', providers: [] } },
    });
    renderList();
    expect(await screen.findByText(/Questions and feedback come from Claude/)).toBeTruthy();
    expect(screen.queryByText('AI keys')).toBeNull();
  });

  it('lists past interviews and deletes one after confirming', async () => {
    api.listMockInterviews.mockResolvedValue([
      {
        id: 'mi-1',
        title: 'Backend Engineer',
        company: 'Acme',
        source: 'ai',
        status: 'completed',
        score: 81,
        summary: { strengths: [], improve: [] },
        answered: 8,
        total: 8,
        createdAt: '2026-11-15T00:00:00Z',
        updatedAt: '2026-11-15T00:00:00Z',
      },
    ]);
    renderList();
    expect(await screen.findByText('81/100')).toBeTruthy();
    // One link per row: the title is text, so a reader does not tab past two links to it.
    expect(screen.getAllByRole('link', { name: /Backend Engineer/ })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Review Backend Engineer' })).toBeTruthy();
    expect(screen.getByText(/Nov 1[45], 2026/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete mock interview for Backend Engineer' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.deleteMockInterview).toHaveBeenCalledWith('mi-1'));
    expect(await screen.findByText('No mock interviews yet')).toBeTruthy();
  });

  it('names a catalog role by its posting when the captured title is empty', async () => {
    sources.fetchApplicationsPage.mockResolvedValue({
      applications: [
        {
          ...app('a3', 'applied', ''),
          jobCompany: '',
          job: { id: 'j3', title: 'Platform Engineer', companyName: 'Globex' },
        },
      ],
      total: 1,
    });
    renderList();
    expect(await screen.findByDisplayValue('Platform Engineer · Globex')).toBeTruthy();
  });

  it('says when the pipeline could not be read, and retries', async () => {
    sources.fetchApplicationsPage.mockRejectedValueOnce(new Error('offline'));
    renderList();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not load your pipeline.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(
      (screen.getByRole('radio', { name: 'A role in my pipeline' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('does not call a failed history empty', async () => {
    api.listMockInterviews.mockRejectedValue(new Error('Server error'));
    renderList();
    expect(await screen.findByText('Server error')).toBeTruthy();
    expect(screen.queryByText('No mock interviews yet')).toBeNull();
  });
});
