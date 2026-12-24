/** @vitest-environment happy-dom */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Guides } from './Guides';
import { guideDestination } from './GuidesData';
import type { WorkspaceFile } from './workspaceTypes';

afterEach(cleanup);

const page: WorkspaceFile = {
  id: '1',
  path: 'Notes/index.html',
  size: 0,
  sha256: '',
  modified: '',
};
const draft = { ...page, id: '2', path: 'Files/Draft 1.pdf' };
const other = { ...page, id: '3', path: 'index.html' };
const files = [page, draft, other];

function show(markup: string, anchor = '') {
  const openFile = vi.fn();
  const props = { file: page, files, anchor, readText: async () => markup, openFile };
  const result = render(<Guides {...props} />);
  return { openFile, ...result };
}

describe('private guides', () => {
  it('resolves local links within the manifest and keeps browser bookmarks private', () => {
    expect(guideDestination(files, page, '../Files/Draft%201.pdf')).toEqual({ file: draft });
    expect(guideDestination(files, page, 'file:///old/Notes/index.html#lead')).toEqual({
      file: page,
      anchor: 'lead',
    });
    expect(guideDestination(files, page, '#target%201')).toEqual({
      file: page,
      anchor: 'target 1',
    });
    expect(guideDestination(files, page, '../Files/')).toEqual({ folder: [draft] });
    expect(guideDestination(files, page, 'https://example.org/')).toEqual({
      url: 'https://example.org/',
    });
    for (const href of [
      'javascript:alert(1)',
      'data:text/html,blocked',
      'http://example.org',
      '//example.org',
      'https://u:p@example.org',
      'file://remote/index.html',
      'file:///elsewhere',
      '%xx',
      '../missing',
    ]) {
      expect(guideDestination(files, page, href)).toBeUndefined();
    }
  });

  it('renders only app controls and permitted text from imported HTML', async () => {
    const { container, openFile } = show(
      '<main><section class="fixed" onclick="throw 1" style="position:fixed">' +
        '<script>document.title="bad"</script><style>p{display:none}</style>' +
        '<img src="https://example.org/pixel"><iframe src="https://example.org/"></iframe>' +
        '<a href="javascript:alert(1)">Untrusted</a><a href="https://example.org/">Public page</a>' +
        '<a href="../Files/Draft%201.pdf">Résumé</a>' +
        '<label><input type="checkbox" onchange="throw 1">Practice</label></section></main>',
    );
    const local = await screen.findByRole('button', { name: 'Résumé' });
    expect(
      container.querySelector('script,iframe,img,style,.fixed,[onclick],[onchange]'),
    ).toBeNull();
    expect(screen.queryByRole('link', { name: 'Untrusted' })).toBeNull();
    const link = screen.getByRole('link', { name: 'Public page' });
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.closest('.ph-no-capture')).toBeTruthy();
    fireEvent.click(local);
    expect(openFile).toHaveBeenCalledWith(draft, undefined);
    const check = screen.getByRole('checkbox', { name: 'Practice' }) as HTMLInputElement;
    fireEvent.click(check);
    expect(check.checked).toBe(true);
  });

  it('searches nested entries, restores folded sections and reveals the requested entry', async () => {
    const { container } = show(
      '<main><div class="dates"><a href="#two">Next</a></div>' +
        '<details class="group"><summary>Review <span class="sectionCount"></span></summary>' +
        '<details class="entry" id="one"><summary>Résumé</summary><p>Remote role</p></details>' +
        '<details class="entry" id="two"><summary>Contract</summary><p>In person</p></details>' +
        '</details></main>',
      'one',
    );
    const query = await screen.findByRole('searchbox');
    await waitFor(() => expect(container.querySelectorAll('details[open]')).toHaveLength(2));
    fireEvent.change(query, { target: { value: 'review remote resume' } });
    expect(screen.queryByText('Contract')).toBeNull();
    expect(screen.getByText('1 of 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(container.querySelectorAll('details[open]')).toHaveLength(0);
    fireEvent.change(query, { target: { value: 'zzzz' } });
    expect(screen.getByText('No matching entries')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(container.querySelectorAll('details[open]')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(container.querySelector('[data-guide-focus]')?.textContent).toContain('Contract');
    expect(container.querySelectorAll('details[open]')).toHaveLength(3);
  });

  it('switches research views, applies multiple criteria and preserves choices per view', async () => {
    show(
      '<main><div class="tabs"><a href="#one">Board</a><a href="#two">Sources</a></div>' +
        '<div id="one" data-view><div class="filters"><select data-filter="type" aria-label="Type">' +
        '<option value="">All</option><option value="remote">Remote</option></select></div>' +
        '<article data-item data-type="contract,remote">Analyst</article><article data-item data-type="hybrid">Director</article></div>' +
        '<div id="two" data-view hidden><article data-item>Local network</article></div></main>',
    );
    const select = await screen.findByRole('combobox', { name: 'Type' });
    fireEvent.change(select, { target: { value: 'remote' } });
    expect(screen.queryByText('Director')).toBeNull();
    expect(screen.getByText('Analyst')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sources' }));
    expect(screen.queryByText('Analyst')).toBeNull();
    expect(screen.getByText('Local network')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.queryByText('Director')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'director' } });
    expect(screen.getByText('No matching entries')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all entries' }));
    expect(screen.getByText('Director')).toBeTruthy();
  });

  it('searches exported bookmark folders and jumps using local shortcuts', async () => {
    const { openFile } = show(
      '<DL><p><DT><H3>Reading list</H3><DL><p><DT><A HREF="file:///old/Files/Draft%201.pdf">Document</A></DL></DL>' +
        '<dialog><div class="jumpList"><a href="../index.html#details" data-hint="source">More</a></div></dialog>',
    );
    const search = await screen.findByRole('searchbox', { name: 'Search this guide' });
    fireEvent.change(search, { target: { value: 'reading' } });
    expect(screen.getByText('Document')).toBeTruthy();
    fireEvent.keyDown(search, { key: 'k', ctrlKey: true });
    const links = screen.getByRole('searchbox', { name: 'Search links' });
    fireEvent.change(links, { target: { value: 'source' } });
    fireEvent.keyDown(links, { key: 'Enter' });
    expect(openFile).toHaveBeenCalledWith(other, 'details');
  });

  it('keeps failed reads private and retries on demand', async () => {
    const readText = vi
      .fn()
      .mockRejectedValueOnce(new Error('private path'))
      .mockResolvedValue('<main><p>Ready</p></main>');
    render(<Guides file={page} files={files} openFile={vi.fn()} readText={readText} />);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByText('private path')).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText('Ready')).toBeTruthy();
  });

  it('offers only the linked folder and waits for an explicit selection', async () => {
    const { openFile } = show('<main><a href="../Files/">Drafts</a></main>');
    const folder = await screen.findByRole('button', { name: 'Drafts' });
    folder.focus();
    fireEvent.click(folder);
    expect(screen.queryByText(other.path)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(openFile).not.toHaveBeenCalled();
    fireEvent.click(folder);
    fireEvent.click(screen.getByRole('button', { name: draft.path }));
    expect(openFile).toHaveBeenCalledWith(draft, undefined);
  });

  it('aborts the previous read before showing another file', async () => {
    const readText = vi.fn((_file: WorkspaceFile, _signal: AbortSignal) =>
      Promise.resolve('<main><p>New page</p></main>'),
    );
    readText.mockImplementationOnce(() => new Promise<string>(() => {}));
    const props = { files, openFile: vi.fn(), readText };
    const view = render(<Guides {...props} file={page} />);
    view.rerender(<Guides {...props} file={other} />);
    expect(readText.mock.calls[0]?.[1].aborted).toBe(true);
    expect(await screen.findByText('New page')).toBeTruthy();
  });
});
