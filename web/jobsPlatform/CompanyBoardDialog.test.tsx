/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { platformAuthRequest } from '@linearbits/shared/api/client';
import { CompanyBoardDialog } from './CompanyBoardDialog';
import {
  addCompanyBoard,
  discoverCompanySource,
  updateCompanyBoard,
  type CompanyBoard,
} from './jobsAdminApi';

vi.mock('@linearbits/shared/api/client', async () => ({
  ...(await vi.importActual<typeof import('@linearbits/shared/api/client')>(
    '@linearbits/shared/api/client',
  )),
  platformAuthRequest: vi.fn(),
}));
vi.mock('./jobsAdminApi', async () => ({
  ...(await vi.importActual<typeof import('./jobsAdminApi')>('./jobsAdminApi')),
  addCompanyBoard: vi.fn(),
  discoverCompanySource: vi.fn(),
  updateCompanyBoard: vi.fn(),
}));
import { TestJobsAdminHostProvider } from './testHost.testSupport';

const feedBoard: CompanyBoard = {
  id: 'c-1',
  name: 'Acme',
  slug: 'acme',
  atsProvider: 'remotive',
  boardToken: '',
  pollEnabled: false,
  autoCreated: true,
  logoUrl: '',
  activeJobCount: 3,
  createdAt: '2026-11-01T00:00:00Z',
};

const toast = vi.fn();

function renderDialog(board: CompanyBoard) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(
    <TestJobsAdminHostProvider toast={toast}>
      <CompanyBoardDialog open board={board} onClose={onClose} onSaved={onSaved} />
    </TestJobsAdminHostProvider>,
  );
  return { onSaved, onClose };
}

describe('CompanyBoardDialog', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  // The feed re-upserts the row's name on every sweep, so a rename here was
  // silently reverted: the dialog shows the board and offers no Save.
  it('shows a feed-created board read-only, with no Save', () => {
    const { onClose } = renderDialog(feedBoard);

    expect(screen.getByText(/Remotive feed owns this board’s name and details/)).toBeTruthy();
    for (const label of [/^Company name/, /^Source/, /^Board identifier/]) {
      expect(screen.getByLabelText<HTMLInputElement>(label).readOnly).toBe(true);
    }
    expect(screen.getByLabelText<HTMLInputElement>(/^Company name/).value).toBe('Acme');
    expect(screen.getByLabelText<HTMLInputElement>(/^Source/).value).toBe('Remotive');
    expect(screen.getByLabelText<HTMLInputElement>(/^Board identifier/).value).toBe('None');
    expect(screen.queryByLabelText(/^Applicant tracking system/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
    expect(platformAuthRequest).not.toHaveBeenCalled();
    expect(updateCompanyBoard).not.toHaveBeenCalled();
  });

  // Employer catalog boards are curated rows on the 'manual' source: the editor
  // fell back to Greenhouse for them, and every save was refused.
  it('shows an employer catalog board read-only rather than as a Greenhouse board', () => {
    renderDialog({
      ...feedBoard,
      name: 'Initech',
      atsProvider: 'manual',
      boardToken: 'employer:org-1',
      autoCreated: false,
    });

    expect(screen.getByText(/Employer postings own this board/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/^Source/).value).toBe('Employer postings');
    expect(screen.getByLabelText<HTMLInputElement>(/^Board identifier/).value).toBe(
      'employer:org-1',
    );
    expect(screen.getByLabelText<HTMLInputElement>(/^Company name/).readOnly).toBe(true);
    expect(screen.queryByLabelText(/^Applicant tracking system/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
  });

  it('keeps provider and identifier editable on a curated board', async () => {
    const curated: CompanyBoard = {
      ...feedBoard,
      atsProvider: 'lever',
      boardToken: 'acme',
      autoCreated: false,
    };
    vi.mocked(updateCompanyBoard).mockResolvedValue({ ok: true, status: 200, data: curated });
    renderDialog(curated);

    expect(screen.getByLabelText<HTMLSelectElement>(/^Applicant tracking system/).value).toBe(
      'lever',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save board' }));
    await waitFor(() =>
      expect(updateCompanyBoard).toHaveBeenCalledWith('c-1', {
        name: 'Acme',
        atsProvider: 'lever',
        boardToken: 'acme',
        careersUrl: '',
      }),
    );
    expect(platformAuthRequest).not.toHaveBeenCalled();
  });

  it('discovers provider and token from any company website URL', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    vi.mocked(discoverCompanySource).mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        discovery: {
          inputUrl: 'https://www.allstate.com',
          careersUrl: 'https://allstate.wd5.myworkdayjobs.com/allstate_careers',
          provider: 'workday',
          boardToken: 'allstate.wd5/allstate_careers',
          companyName: 'Allstate',
          method: 'embedded_ats',
          liveJobCount: 42,
          sampleTitles: ['Senior Software Engineer'],
          summary:
            'Detected workday (allstate.wd5/allstate_careers) via embedded_ats — 42 live job(s)',
        },
        existingCompany: null,
      },
    });
    vi.mocked(addCompanyBoard).mockResolvedValue({
      ok: true,
      status: 201,
      data: {
        ...feedBoard,
        id: 'c-allstate',
        name: 'Allstate',
        atsProvider: 'workday',
        boardToken: 'allstate.wd5/allstate_careers',
        autoCreated: false,
      },
    });

    render(
      <TestJobsAdminHostProvider toast={toast}>
        <CompanyBoardDialog open board={null} onClose={onClose} onSaved={onSaved} />
      </TestJobsAdminHostProvider>,
    );
    fireEvent.change(screen.getByPlaceholderText(/https:\/\/www\.allstate\.com/i), {
      target: { value: 'https://www.allstate.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Detect' }));

    await waitFor(() =>
      expect(discoverCompanySource).toHaveBeenCalledWith('https://www.allstate.com'),
    );
    expect(screen.getByText(/42 live job/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Add board' }));
    await waitFor(() =>
      expect(addCompanyBoard).toHaveBeenCalledWith({
        name: 'Allstate',
        atsProvider: 'workday',
        boardToken: 'allstate.wd5/allstate_careers',
        careersUrl: 'https://allstate.wd5.myworkdayjobs.com/allstate_careers',
      }),
    );
    expect(onSaved).toHaveBeenCalled();
  });
});
