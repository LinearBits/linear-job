// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Records } from './Records';
import type { WorkspaceFile } from './workspaceTypes';

afterEach(cleanup);

function file(id: string, path: string, role?: string): WorkspaceFile {
  return { id, path, size: 1212, modified: '2022-01-01', sha256: 'abcd', ...(role && { role }) };
}

const index = file('a', 'library/home.html', 'records-index');
const bundle = file('b', 'library/output.pdf');
const original = file('c', 'library/source.pdf');
const message = file('d', 'library/mail.eml');
const extra = file('e', 'archive/backups.zip');
const calculator = file('f', 'library/tool.html', 'hours-calculator');
const files = [index, bundle, original, message, extra, calculator];
const sample = {
  section: '01 Examples',
  sub: 'Shelf',
  date: '2022-08-12',
  fmt: 'PDF',
  sources: [],
};
const data = {
  records: [
    { ...sample, id: 0, path: 'output.pdf', label: 'Portfolio', members: [2], combined: true },
    {
      ...sample,
      id: 1,
      path: 'mail.eml',
      label: 'Letter',
      fmt: 'EML',
      sender: 'Example',
      subject: 'Notes',
      body: '<img src="https://example.invalid/track"> text',
      attached: [2],
    },
  ],
  originals: [
    {
      ...sample,
      id: 2,
      path: 'source.pdf',
      label: 'Appendix',
      recordYear: '2019',
      parent: 0,
      span: '2-5, 8',
      start: 2,
      previousLabel: 'Résumé X-99',
      sources: [{ source: 'Box', date: '2019', url: 'javascript:alert(1)' }],
    },
  ],
  guide: [['Example guide', 'Sample contents']],
  special: { Originals: [2] },
};

const html =
  '<script type="application/json" id="records">' +
  JSON.stringify(data) +
  '</script>' +
  "<script>const collections=[['originals','Originals','folder']]; for(const x of ['Portfolio'])quick(x,x);</script>";
const worksheet =
  '<main><div class="inputs">' +
  '<label>Reading<input type="number" min="0" step="0.5"></label>' +
  '<label>Editing<input type="number" min="0" step="0.5"></label>' +
  '</div><aside><progress max="11"></progress></aside><p>Use whole or half hours.</p>' +
  '<script>document.title="malicious"</script><img src="https://example.invalid"></main>';
const readText = async (target: WorkspaceFile) => (target === index ? html : worksheet);

it('resolves a source inside the archive without treating a local URL as a browser link', async () => {
  const openFile = vi.fn();
  const load = async () => html.replace('javascript:alert(1)', 'file:///old/library/output.pdf');
  render(<Records files={files} readText={load} openFile={openFile} anchor="originals" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details for Appendix' }));
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open Box' }));
  expect(openFile).toHaveBeenCalledWith(bundle, undefined);
});

it('finds a combined document by the source year, source, and punctuation-free historical name and opens the selected page', async () => {
  const openFile = vi.fn();
  render(<Records files={files} readText={readText} openFile={openFile} />);
  const search = await screen.findByRole('searchbox');
  fireEvent.keyDown(document, { key: '/' });
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: 'resume X99' } });
  fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2019' } });
  fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'Box' } });
  expect(screen.queryByText('Letter')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Details for Portfolio' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('Appendix')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Page 2-5' }));
  expect(openFile).toHaveBeenCalledWith(bundle, 'page=2');
});

it('resolves collection anchors and never turns source markup or unsafe URLs into active elements', async () => {
  const openFile = vi.fn();
  render(<Records files={files} readText={readText} openFile={openFile} anchor="originals" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details for Appendix' }));
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open at page 2' }));
  expect(openFile).toHaveBeenCalledWith(bundle, 'page=2');
  fireEvent.change(screen.getByLabelText('Collection'), { target: { value: 'emails' } });
  fireEvent.click(screen.getByRole('button', { name: 'Letter' }));
  expect(screen.getByText(/<img src=/)).toBeTruthy();
  expect(document.querySelector('img')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open PDF' }));
  expect(openFile).toHaveBeenCalledWith(original, undefined);
});

it('switches to all files, filters and clears without losing access to original documents', async () => {
  const openFile = vi.fn();
  render(<Records files={files} readText={readText} openFile={openFile} />);
  fireEvent.click(await screen.findByRole('radio', { name: /All files/ }));
  fireEvent.change(screen.getByLabelText('Format'), { target: { value: 'ZIP' } });
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
  expect(screen.getByText('No files match your filters.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  fireEvent.click(screen.getByRole('button', { name: 'backups.zip' }));
  expect(openFile).toHaveBeenCalledWith(extra);
});

it('falls back to raw files after an index error and retries without rendering the private error', async () => {
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error('sensitive detail'))
    .mockResolvedValueOnce(html);
  render(<Records files={files} readText={load} openFile={vi.fn()} />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText(/sensitive detail/)).toBeNull();
  expect(screen.getByText('backups.zip')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: 'Letter' })).toBeTruthy();
});

it('aborts a pending private index read when the view closes', () => {
  const load = vi.fn((_file: WorkspaceFile, _signal: AbortSignal) => new Promise<string>(() => {}));
  const view = render(<Records files={files} readText={load} openFile={vi.fn()} />);
  expect(screen.getByRole('status').textContent).toBe('Loading records…');
  view.unmount();
  expect(load.mock.calls[0]?.[1].aborted).toBe(true);
});

it('requires a manifest match before presenting the index', async () => {
  const load = async () => html.replace('output.pdf', '../outside.pdf');
  render(<Records files={files} readText={load} openFile={vi.fn()} />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Letter')).toBeNull();
  expect(screen.getByText('output.pdf')).toBeTruthy();
});

it('limits large groups to 50 initial rows and allows regrouping, expanding and compacting', () => {
  const archive = Array.from({ length: 52 }, (_, i) =>
    file(String(i), 'archive/record-' + i + '.txt'),
  );
  render(<Records files={archive} readText={readText} openFile={vi.fn()} />);
  const browser = screen.getByRole('region', { name: 'Record browser' });
  expect(browser.dataset.analyticsSensitive).toBe('true');
  fireEvent.change(screen.getByLabelText('Group by'), { target: { value: 'Year' } });
  fireEvent.click(screen.getByRole('button', { name: /Collapse all/ }));
  expect(screen.queryByText('record-0.txt')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Expand all/ }));
  expect(screen.queryByText('record-51.txt')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Show 2 more/ }));
  expect(screen.getByText('record-51.txt')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
  expect(browser.dataset.compact).toBe('true');
});

it('uses only the worksheet labels, constraints and target, and keeps hours ephemeral', async () => {
  render(<Records files={files} file={calculator} readText={readText} openFile={vi.fn()} />);
  const dialog = within(await screen.findByRole('dialog'));
  const reading = await dialog.findByRole('spinbutton', { name: /Reading/ });
  fireEvent.input(reading, { target: { value: '5.5' } });
  expect(dialog.getByText(/5.5 hours remaining/)).toBeTruthy();
  fireEvent.input(dialog.getByRole('spinbutton', { name: /Editing/ }), { target: { value: '6' } });
  expect(dialog.getByText(/Target reached/)).toBeTruthy();
  fireEvent.input(reading, { target: { value: '-1' } });
  expect(dialog.getByText(/Check the highlighted hours/)).toBeTruthy();
  expect(document.querySelector('img')).toBeNull();
  expect(document.title).not.toBe('malicious');
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
  fireEvent.click(screen.getByRole('button', { name: 'Hours calculator' }));
  expect(await screen.findByText(/0 of 11 hours entered/)).toBeTruthy();
});
