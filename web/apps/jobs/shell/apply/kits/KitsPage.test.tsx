/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ listKits: vi.fn(), getKit: vi.fn(), createKit: vi.fn() }));
const toast = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => toast }));
vi.mock('./kitsApi', () => api);
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));

import { KitsPage } from './KitsPage';

const ROW = {
  applicationId: 'a1',
  jobTitle: 'Data Analyst',
  company: 'Globex',
  location: 'Austin, TX',
  status: 'saved',
  createdAt: '2026-11-15T00:00:00Z',
};

describe('KitsPage', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lists kits and opens one with its documents and posting', async () => {
    api.listKits.mockResolvedValue([ROW]);
    api.getKit.mockResolvedValue({
      ...ROW,
      jobDescription: 'The posting text',
      followUp: { subject: 'Checking in', body: 'Hello', draftedAt: '', usedAi: false },
    });
    render(
      <MemoryRouter>
        <KitsPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /Data Analyst/ }));
    expect(await screen.findByText('Checking in')).toBeTruthy();
    expect(screen.getByText('Template, edit before sending')).toBeTruthy();
    expect(screen.getByText('The posting text')).toBeTruthy();
    expect(api.getKit).toHaveBeenCalledWith('a1', expect.any(AbortSignal));
  });

  it('links the posting only when it is a web address', async () => {
    api.listKits.mockResolvedValue([ROW]);
    api.getKit.mockResolvedValue({
      ...ROW,
      jobDescription: 'The posting text',
      jobUrl: 'javascript:alert(1)',
    });
    const view = render(
      <MemoryRouter initialEntries={['/jobs/apply/kits?kit=a1']}>
        <KitsPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('The posting text')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Posting/ })).toBeNull();
    view.unmount();

    api.getKit.mockResolvedValue({
      ...ROW,
      jobDescription: 'The posting text',
      jobUrl: 'https://jobs.example.com/1',
    });
    render(
      <MemoryRouter initialEntries={['/jobs/apply/kits?kit=a1']}>
        <KitsPage />
      </MemoryRouter>,
    );
    expect((await screen.findByRole('link', { name: /Posting/ })).getAttribute('href')).toBe(
      'https://jobs.example.com/1',
    );
  });

  it('invites a first kit when there are none', async () => {
    api.listKits.mockResolvedValue([]);
    render(
      <MemoryRouter>
        <KitsPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('No kits yet')).toBeTruthy();
    // The page keeps its two panes: the kit list and what a kit holds.
    expect(screen.getByRole('region', { name: 'Your kits' })).toBeTruthy();
    expect(screen.getByText('Each kit you build holds:')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New kit' })).toBeTruthy();
  });

  it('opens the newest kit beside the list on a wide screen, linked to its application', async () => {
    api.listKits.mockResolvedValue([ROW]);
    api.getKit.mockResolvedValue({ ...ROW, jobDescription: 'The posting text' });
    function Search() {
      return <output data-testid="search">{useLocation().search}</output>;
    }
    render(
      <MemoryRouter>
        <KitsPage />
        <Search />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Data Analyst · Globex' })).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?kit=a1');
    expect(screen.getByRole('link', { name: 'Open in tracker' }).getAttribute('href')).toBe(
      '/jobs/pipeline?app=a1',
    );
  });

  it('keeps the open kit in the address, so a reload reopens it, and retries a failed open', async () => {
    api.listKits.mockResolvedValue([{ ...ROW, company: '' }]);
    api.getKit
      .mockRejectedValueOnce(new Error('Could not reach the server.'))
      .mockResolvedValueOnce({ ...ROW, company: '', jobDescription: 'The posting text' });
    function Search() {
      return <output data-testid="search">{useLocation().search}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/jobs/apply/kits?kit=a1']}>
        <KitsPage />
        <Search />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Could not reach the server.')).toBeTruthy();
    expect(api.getKit).toHaveBeenCalledWith('a1', expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    // No company: the heading drops the separator instead of ending in " · ".
    expect(await screen.findByRole('heading', { name: 'Data Analyst' })).toBeTruthy();
    expect(screen.getByTestId('search').textContent).toBe('?kit=a1');
    expect(screen.getByTestId('download-complete-kit-md')).toBeTruthy();
  });

  it('says so when the kit file could not be downloaded', async () => {
    api.listKits.mockResolvedValue([ROW]);
    api.getKit.mockResolvedValue({ ...ROW, jobDescription: 'The posting text' });
    render(
      <MemoryRouter initialEntries={['/jobs/apply/kits?kit=a1']}>
        <KitsPage />
      </MemoryRouter>,
    );
    const download = await screen.findByTestId('download-complete-kit-md');
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('blocked');
    });
    fireEvent.click(download);
    expect(toast.push).toHaveBeenCalledWith('Could not download the kit. Try again.', 'bad');
  });

  it('keeps the open kit and says so when its refresh fails', async () => {
    api.listKits.mockResolvedValue([ROW]);
    api.getKit.mockResolvedValueOnce({ ...ROW, jobDescription: 'The posting text' });
    const page = (
      <MemoryRouter initialEntries={['/jobs/apply/kits?kit=a1']}>
        <KitsPage />
      </MemoryRouter>
    );
    const view = render(page);
    expect(await screen.findByText('The posting text')).toBeTruthy();
    view.unmount();

    api.getKit.mockRejectedValue(new Error('Could not reach the server.'));
    render(page);
    expect(await screen.findByText('Could not refresh this kit')).toBeTruthy();
    expect(screen.getByText('The posting text')).toBeTruthy();

    api.getKit.mockResolvedValue({ ...ROW, jobDescription: 'The newer posting' });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('The newer posting')).toBeTruthy();
    expect(screen.queryByText('Could not refresh this kit')).toBeNull();
  });

  it('filters kits by role or company when multiple kits exist', async () => {
    api.getKit.mockResolvedValue(ROW);
    api.listKits.mockResolvedValue([
      ROW,
      { ...ROW, applicationId: 'a2', jobTitle: 'Staff Rust Engineer', company: 'Initech' },
    ]);
    render(
      <MemoryRouter>
        <KitsPage />
      </MemoryRouter>,
    );
    const searchInput = await screen.findByTestId('kits-search-input');
    fireEvent.change(searchInput, { target: { value: 'Initech' } });
    expect(screen.getByRole('button', { name: /Staff Rust Engineer/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Data Analyst/ })).toBeNull();
  });

  it('keeps the loaded kits when a later refresh fails', async () => {
    api.listKits.mockResolvedValueOnce([ROW]).mockRejectedValue(new Error('offline'));
    api.getKit.mockResolvedValue({ ...ROW, jobDescription: 'The posting text' });
    api.createKit.mockResolvedValue({ kit: ROW });
    const view = render(
      <MemoryRouter>
        <KitsPage />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('button', { name: /Data Analyst/ })).toBeTruthy();
    view.unmount();
    render(
      <MemoryRouter>
        <KitsPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Could not refresh your kits')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Data Analyst/ })).toBeTruthy();
  });
});
