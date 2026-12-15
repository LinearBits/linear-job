/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DirectoryPage } from './DirectoryPage';

const mockListResumeDirectoryResult = vi.hoisted(() => vi.fn());
const mockGetResumeResult = vi.hoisted(() => vi.fn());
const mockEnsureSignedIn = vi.hoisted(() => vi.fn());

vi.mock('./data/resumesApi', () => ({
  getResumeResult: (...args: unknown[]) => mockGetResumeResult(...args),
  listResumeDirectoryResult: mockListResumeDirectoryResult,
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({ ensureSignedIn: mockEnsureSignedIn }),
}));

function directoryEntries(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `resume-${index + 1}`,
    title: index === 0 ? 'Java Engineer' : `Resume ${index + 1}`,
    originalFilename: `resume-${index + 1}.pdf`,
    updatedAt: '2026-07-21T00:00:00.000Z',
    isMine: false,
    ownerDisplayName: `Owner ${index + 1}`,
    ownerAvatarSeed: `seed-${index + 1}`,
  }));
}

function renderDirectory(
  props: Partial<{
    query: string;
    onQueryChange: (query: string) => void;
    onOpenStudio: () => void;
    onSelect: () => void;
    onCustomize: () => void;
  }> = {},
) {
  const onQueryChange = props.onQueryChange ?? vi.fn();
  const onOpenStudio = props.onOpenStudio ?? vi.fn();
  return {
    onQueryChange,
    onOpenStudio,
    ...render(
      <DirectoryPage
        query={props.query ?? ''}
        onQueryChange={onQueryChange}
        onOpenStudio={onOpenStudio}
        onSelect={props.onSelect ?? (() => {})}
        onCustomize={props.onCustomize ?? (() => {})}
      />,
    ),
  };
}

describe('DirectoryPage', () => {
  beforeEach(() => {
    mockEnsureSignedIn.mockReset();
    mockEnsureSignedIn.mockResolvedValue('guest-profile');
    mockListResumeDirectoryResult.mockReset();
    mockGetResumeResult.mockReset();
    mockListResumeDirectoryResult.mockResolvedValue({
      ok: true,
      data: directoryEntries(13),
    });
  });

  it('hides seed filenames in the public directory', async () => {
    mockListResumeDirectoryResult.mockResolvedValue({
      ok: true,
      data: directoryEntries(1).map((entry) => ({ ...entry, originalFilename: 'seed.txt' })),
    });
    renderDirectory();
    await screen.findByText('Java Engineer');
    expect(screen.queryByText('seed.txt')).toBeNull();
  });

  it('ensures a session before loading the directory', async () => {
    renderDirectory();

    await screen.findByText('Java Engineer');
    expect(mockEnsureSignedIn).toHaveBeenCalled();
    expect(mockListResumeDirectoryResult).toHaveBeenCalled();
    expect(mockEnsureSignedIn.mock.invocationCallOrder[0]).toBeLessThan(
      mockListResumeDirectoryResult.mock.invocationCallOrder[0]!,
    );
  });

  it('shows a recoverable error when session bootstrap fails', async () => {
    mockEnsureSignedIn.mockResolvedValue(null);

    renderDirectory();

    expect(
      await screen.findByText(
        'Couldn’t start a browsing session. Check that you’re online, then retry.',
      ),
    ).toBeTruthy();
    expect(mockListResumeDirectoryResult).not.toHaveBeenCalled();

    mockEnsureSignedIn.mockResolvedValue('guest-profile');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Java Engineer')).toBeTruthy();
  });

  it('does not open a resume when session bootstrap fails', async () => {
    const onSelect = vi.fn();
    mockListResumeDirectoryResult.mockResolvedValue({
      ok: true,
      data: directoryEntries(1),
    });
    renderDirectory({ onSelect });
    await screen.findByText('Java Engineer');

    mockEnsureSignedIn.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: 'View Java Engineer' }));

    expect(
      await screen.findByText(
        'Couldn’t start a browsing session. Check that you’re online, then retry.',
      ),
    ).toBeTruthy();
    expect(mockGetResumeResult).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('focuses and announces the new results page', async () => {
    renderDirectory();

    await screen.findByText('Java Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Next public résumés page' }));

    const results = await screen.findByLabelText('Public résumés, page 2 of 2');
    await waitFor(() => expect(document.activeElement).toBe(results));

    const announcement = screen.getByText('Showing public résumés page 2 of 2.');
    expect(announcement.getAttribute('role')).toBe('status');
    expect(announcement.getAttribute('aria-live')).toBe('polite');
  });

  it('hydrates search from the query prop and filters results', async () => {
    renderDirectory({ query: 'java' });

    expect(await screen.findByDisplayValue('java')).toBeTruthy();
    expect(await screen.findByText('Java Engineer')).toBeTruthy();
    expect(screen.queryByText('Resume 2')).toBeNull();
    expect(screen.getByText('1 match')).toBeTruthy();
  });

  it('debounces query changes into onQueryChange', async () => {
    const { onQueryChange } = renderDirectory({ query: '' });
    await screen.findByText('Java Engineer');

    fireEvent.change(screen.getByLabelText('Search public résumés'), {
      target: { value: 'java' },
    });
    expect(onQueryChange).not.toHaveBeenCalled();

    await waitFor(() => expect(onQueryChange).toHaveBeenCalledWith('java'), { timeout: 1000 });
  });

  it('keeps a trailing space when the trimmed query comes back from the URL', async () => {
    const { rerender } = renderDirectory({ query: '' });
    await screen.findByText('Java Engineer');
    const box = screen.getByLabelText('Search public résumés') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'java ' } });
    rerender(
      <DirectoryPage
        query="java"
        onQueryChange={vi.fn()}
        onOpenStudio={vi.fn()}
        onSelect={() => {}}
        onCustomize={() => {}}
      />,
    );
    expect(box.value).toBe('java ');
  });

  it('shows no-match actions and clears search', async () => {
    const onQueryChange = vi.fn();
    const onOpenStudio = vi.fn();
    renderDirectory({ query: 'zzz-nope', onQueryChange, onOpenStudio });

    expect(await screen.findByText('No matches')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onQueryChange).toHaveBeenCalledWith('');

    fireEvent.click(screen.getByRole('button', { name: 'Open Résumé Studio' }));
    expect(onOpenStudio).toHaveBeenCalled();
  });

  it('only disables the card being opened', async () => {
    let resolveGet!: (value: unknown) => void;
    mockGetResumeResult.mockReturnValue(
      new Promise((resolve) => {
        resolveGet = resolve;
      }),
    );
    mockListResumeDirectoryResult.mockResolvedValue({
      ok: true,
      data: directoryEntries(2),
    });

    renderDirectory();
    await screen.findByText('Java Engineer');

    fireEvent.click(screen.getByRole('button', { name: 'View Java Engineer' }));
    expect(
      (screen.getByRole('button', { name: 'Opening Java Engineer' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'View Resume 2' }) as HTMLButtonElement).disabled,
    ).toBe(false);

    await act(async () => {
      resolveGet({ ok: false, error: 'boom' });
    });
  });

  it('filters by engineering track and opens Quick Peek modal', async () => {
    mockListResumeDirectoryResult.mockResolvedValue({
      ok: true,
      data: directoryEntries(2),
    });
    mockGetResumeResult.mockResolvedValue({
      ok: true,
      data: {
        id: 'resume-1',
        title: 'Java Engineer',
        originalFilename: 'resume-1.pdf',
        updatedAt: '2026-07-21T00:00:00.000Z',
        isPublic: true,
        mapping: {
          contact: {
            name: 'Java Dev',
            headline: 'Principal Java Architect',
            email: '',
            phone: '',
            location: '',
            links: [],
          },
          summary: 'Distributed JVM microservices specialist.',
          skills: [{ name: 'Java', category: 'Languages', tags: [], weight: 1 }],
          experience: [],
          projects: [],
          education: [],
          certifications: [],
        },
      },
    });

    const onCustomize = vi.fn();
    renderDirectory({ onCustomize });
    await screen.findByText('Java Engineer');

    // Track filter to Backend keeps Java Engineer and hides Resume 2
    fireEvent.click(screen.getByRole('button', { name: 'Backend' }));
    expect(screen.getByText('Java Engineer')).toBeTruthy();
    expect(screen.queryByText('Resume 2')).toBeNull();

    // Quick Peek modal opens and allows jumping to Tailor
    fireEvent.click(screen.getByRole('button', { name: 'Quick peek Java Engineer' }));
    expect(await screen.findByTestId('directory-quick-peek-modal')).toBeTruthy();
    expect(screen.getByText('Distributed JVM microservices specialist.')).toBeTruthy();
    // Keyboard users land inside the modal and can leave it with Escape.
    expect(screen.getByTestId('directory-quick-peek-modal').contains(document.activeElement)).toBe(
      true,
    );
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('directory-quick-peek-modal')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Quick peek Java Engineer' }));
    await screen.findByTestId('directory-quick-peek-modal');
    fireEvent.click(screen.getByRole('button', { name: /Tailor this résumé/ }));
    expect(onCustomize).toHaveBeenCalledWith(expect.objectContaining({ id: 'resume-1' }));
  });
});
