/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ createKit: vi.fn() }));
vi.mock('./kitsApi', () => api);
vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  listResumesResult: vi.fn(async () => ({ ok: true, data: [{ id: 'r1', title: 'Main résumé' }] })),
}));

import { NewKitDialog } from './NewKitDialog';

const POSTING =
  'Senior Backend Engineer at Globex. You will build Go services and Postgres pipelines for payments.';

const KIT = {
  applicationId: 'a1',
  jobTitle: 'Senior Backend Engineer',
  company: 'Globex',
  status: 'saved',
  createdAt: '2026-11-15T00:00:00Z',
  resumeVariantId: 'v1',
  coverLetter: {
    id: 'c1',
    title: 't',
    jobTitle: '',
    jobCompany: '',
    body: 'Dear Globex team…',
    tone: 'professional',
    source: 'ai',
    model: '',
    createdAt: '',
    updatedAt: '',
  },
  followUp: { subject: 'Following up', body: 'Hello Globex team,', draftedAt: '', usedAi: true },
};

function renderDialog(onCreated = vi.fn()) {
  render(
    <MemoryRouter>
      <NewKitDialog onClose={vi.fn()} onCreated={onCreated} />
    </MemoryRouter>,
  );
  return onCreated;
}

describe('NewKitDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.createKit.mockResolvedValue({ kit: KIT, warnings: [], usedAi: true });
  });
  afterEach(() => cleanup());

  it('waits for a full posting, then builds the kit and shows its documents', async () => {
    const onCreated = renderDialog();
    fireEvent.change(screen.getByLabelText('Job description'), { target: { value: 'Too short' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Résumé & Tailoring/ }));
    await screen.findByRole('option', { name: 'Main résumé' });
    expect((screen.getByRole('button', { name: 'Build kit' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.change(screen.getByLabelText('Job description'), { target: { value: POSTING } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Résumé & Tailoring/ }));
    fireEvent.change(screen.getByLabelText('Notes for the writer (optional)'), {
      target: { value: 'Lead with payments' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Build kit' }));
    await waitFor(() =>
      expect(api.createKit).toHaveBeenCalledWith({
        resumeId: 'r1',
        jobDescription: POSTING,
        instructions: 'Lead with payments',
        tone: 'professional',
      }),
    );
    expect(await screen.findByText('Your application kit')).toBeTruthy();
    expect(screen.getByText('Dear Globex team…')).toBeTruthy();
    expect(screen.getByText('Following up')).toBeTruthy();
    expect(
      screen.getByText('A tailored copy of your résumé is attached to this application.'),
    ).toBeTruthy();
    expect(onCreated).toHaveBeenCalled();
  });

  it('shows the server’s plain reason when the posting does not name the title and company', async () => {
    api.createKit.mockRejectedValue(
      new Error(
        'We could not read the job title and company from the posting. Add them and try again.',
      ),
    );
    renderDialog();
    fireEvent.change(screen.getByLabelText('Job description'), { target: { value: POSTING } });
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Build kit' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Build kit' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Add them and try again/);
  });

  it('adds https:// to a bare job link and refuses one that is not a web address', async () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText('Job description'), { target: { value: POSTING } });
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Build kit' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    const link = screen.getByLabelText('Job link (optional)');
    fireEvent.change(link, { target: { value: 'not a link' } });
    fireEvent.blur(link);
    expect(screen.getByText(/Enter the job link as a web address/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Build kit' }));
    expect(api.createKit).not.toHaveBeenCalled();
    fireEvent.change(link, { target: { value: 'jobs.globex.com/123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Build kit' }));
    await waitFor(() =>
      expect(api.createKit).toHaveBeenCalledWith(
        expect.objectContaining({ jobUrl: 'https://jobs.globex.com/123' }),
      ),
    );
  });

  it('offers Retry when the résumés cannot be read, instead of asking to add one', async () => {
    const { listResumesResult } = await import('@jobs/shell/resumes/data/resumesApi');
    vi.mocked(listResumesResult)
      .mockResolvedValueOnce({ ok: false, error: 'offline', status: 0 } as never)
      .mockResolvedValueOnce({ ok: true, data: [{ id: 'r1', title: 'Main résumé' }] } as never);
    renderDialog();
    fireEvent.click(screen.getByRole('tab', { name: /Résumé & Tailoring/ }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not load your résumés/);
    expect(screen.queryByText('Add a résumé first')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('option', { name: 'Main résumé' })).toBeTruthy();
  });
});
