/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Tracker } from './Tracker';
import { entries, readTracker, trackerSnapshot, value } from './TrackerBook';
import { trackerExport } from './TrackerExport';
import { applyTrackerChanges, trackerChanges } from './TrackerDraft';
import { openTracker, readFile, sealTracker } from './workspaceApi';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';

vi.mock('./workspaceApi', () => ({
  readFile: vi.fn(),
  openTracker: vi.fn(),
  sealTracker: vi.fn(),
}));
afterEach(() => {
  cleanup();
  localStorage.removeItem(STORAGE_KEYS.PRIVATE_TRACKER_DRAFT(file.id));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const file = { id: '1', path: 'Example.xlsx', size: 0, sha256: '', modified: '' };
const pdf = { ...file, id: '2', path: 'Samples/Draft 1.pdf' };
const files = [file, pdf];
const labels = [
  'Applications',
  'Overview',
  'Locations',
  'Sources',
  'Project ideas',
  'Pay comparison',
];

function row(n: number, values: Record<string, string>) {
  return (
    '<x:row r="' +
    n +
    '">' +
    Object.entries(values)
      .map(([c, text]) => '<x:c r="' + c + n + '" t="str"><x:v>' + text + '</x:v></x:c>')
      .join('') +
    '</x:row>'
  );
}

function syntheticBook() {
  const zip = new JSZip();
  const ns = 'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const rels = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  zip.file(
    'xl/workbook.xml',
    '<x:workbook ' +
      ns +
      ' ' +
      rels +
      '><x:sheets>' +
      labels.map((name, i) => '<x:sheet name="' + name + '" r:id="rId' + (i + 1) + '"/>').join('') +
      '</x:sheets></x:workbook>',
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      labels
        .map(
          (_, i) =>
            '<Relationship Id="rId' +
            (i + 1) +
            '" Target="/xl/worksheets/sheet' +
            (i + 1) +
            '.xml"/>',
        )
        .join('') +
      '</Relationships>',
  );
  zip.file(
    'xl/styles.xml',
    '<x:styleSheet ' +
      ns +
      '><x:numFmts><x:numFmt numFmtId="180" formatCode="mmm d, yyyy"/></x:numFmts><x:cellXfs><x:xf numFmtId="0"/><x:xf numFmtId="180"/></x:cellXfs></x:styleSheet>',
  );
  zip.file('xl/sharedStrings.xml', '<x:sst ' + ns + '><x:si><x:t>Sample team</x:t></x:si></x:sst>');
  const contents = [
    row(5, {
      A: 'Organization',
      B: 'Role',
      C: 'Type',
      D: 'Stage',
      E: 'Review date',
      G: 'Next step',
      H: 'Source',
      N: 'Record',
      O: 'File',
    }) +
      '<x:row r="6"><x:c r="A6" t="s"><x:v>0</x:v></x:c><x:c r="B6" t="inlineStr"><x:is><x:t>Test engineer</x:t></x:is></x:c>' +
      '<x:c r="C6" t="str"><x:v>Contract</x:v></x:c><x:c r="D6" t="str"><x:v>New</x:v></x:c>' +
      '<x:c r="E6" t="n" s="1"><x:v>45292</x:v></x:c>' +
      '<x:c r="G6" t="str"><x:f>WEBSERVICE("https://example.invalid")</x:f><x:v>Cached text</x:v></x:c>' +
      '<x:c r="H6" t="str"><x:f>HYPERLINK("https://example.org","Website")</x:f></x:c>' +
      '<x:c r="N6" t="str"><x:f>HYPERLINK("javascript:alert(1)","Unsafe")</x:f></x:c>' +
      '<x:c r="O6" t="str"><x:f>HYPERLINK("Samples/Draft%201.pdf","File")</x:f></x:c></x:row>' +
      '<x:row r="7"><x:c r="A7"/><x:c r="H7" t="str"><x:f>HYPERLINK(A1,"Computed")</x:f></x:c></x:row>',
    row(5, { A: 'Stage', B: 'Contract', C: 'Part-time', D: 'Full-time', E: 'Other', F: 'Total' }) +
      ['New', 'Verify', 'Waiting', 'Applied', 'Interview', 'Offer', 'Closed', 'All records']
        .map((stage, i) => row(6 + i, { A: stage }))
        .join('') +
      row(15, { A: 'Open work', D: 'Reviews' }) +
      row(16, { A: 'Open records', D: 'Overdue' }),
    row(5, { A: 'Market' }) + row(6, { A: 'Example market' }),
    row(5, { A: 'Site' }) + row(6, { A: 'A source' }),
    row(5, { A: 'Idea' }) + row(6, { A: 'A project' }),
    row(5, { A: 'Plan', B: 'Input', C: 'Amount', D: 'Details' }) +
      ['Hours', 'Rate', 'Tasks', 'Per task', 'Project', 'Time worked', 'Fees']
        .map((label, i) => row(6 + i, { B: label }))
        .join('') +
      row(14, { A: 'Basis', B: 'Gross', C: 'Net rate', D: 'Notes' }) +
      row(15, { A: 'Hourly' }) +
      row(16, { A: 'Tasks' }) +
      row(17, { A: 'Project' }),
  ];
  contents.forEach((body, i) => {
    zip.file(
      'xl/worksheets/sheet' + (i + 1) + '.xml',
      '<x:worksheet ' +
        ns +
        '><x:sheetData>' +
        body +
        '</x:sheetData>' +
        (i === 0
          ? '<x:dataValidations><x:dataValidation type="list" sqref="D6:D105"><x:formula1>"New,Closed"</x:formula1></x:dataValidation></x:dataValidations>'
          : '') +
        '</x:worksheet>',
    );
  });
  return zip;
}

const generate = (zip = syntheticBook()) => zip.generateAsync({ type: 'arraybuffer' });
async function mount() {
  vi.mocked(readFile).mockResolvedValue(new Blob([await generate()]));
  const openFile = vi.fn();
  render(<Tracker files={files} file={file} openFile={openFile} readText={vi.fn()} />);
  return openFile;
}

describe('private tracker', () => {
  it('saves only sealed edits, restores them on reopen and can return to the original', async () => {
    const key = STORAGE_KEYS.PRIVATE_TRACKER_DRAFT(file.id);
    const changes = [[0, 6, 'B', 'Updated role']];
    vi.mocked(sealTracker).mockResolvedValue('ciphertext');
    vi.mocked(openTracker).mockResolvedValue(changes);
    await mount();
    fireEvent.click(await screen.findByText('Test engineer'));
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Updated role' } });
    fireEvent.click(screen.getByText('Apply changes'));
    expect(localStorage.getItem(key)).toBeNull();
    fireEvent.click(screen.getByText('Save in browser'));
    await screen.findByText(/Saved in this browser/);
    expect(sealTracker).toHaveBeenCalledWith(file, changes, expect.any(AbortSignal));
    expect(localStorage.getItem(key)).toBe('ciphertext');
    cleanup();
    await mount();
    expect(await screen.findByText('Updated role')).toBeTruthy();
    expect(openTracker).toHaveBeenCalledWith(file, 'ciphertext', expect.any(AbortSignal));
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(screen.getByText('Reset to original'));
    expect(localStorage.getItem(key)).toBe('ciphertext');
    fireEvent.click(screen.getByText('Reset to original'));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(key)).toBeNull();
    expect(screen.getByText('Test engineer')).toBeTruthy();
  });

  it('keeps an unreadable copy and never overwrites another tab’s edits', async () => {
    const key = STORAGE_KEYS.PRIVATE_TRACKER_DRAFT(file.id);
    localStorage.setItem(key, 'first');
    vi.mocked(openTracker)
      .mockRejectedValueOnce(new Error('sensitive details'))
      .mockResolvedValueOnce([]);
    vi.mocked(sealTracker).mockResolvedValue('second');
    await mount();
    expect((await screen.findByRole('alert')).textContent).toContain('saved copy is unchanged');
    expect(screen.queryByText('sensitive details')).toBeNull();
    expect(localStorage.getItem(key)).toBe('first');
    fireEvent.click(screen.getByText('Retry'));
    fireEvent.click(await screen.findByText('Pay comparison'));
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '10' } });
    localStorage.setItem(key, 'other');
    fireEvent.click(screen.getByText('Save in browser'));
    expect((await screen.findByRole('alert')).textContent).toContain('Another tab');
    expect(localStorage.getItem(key)).toBe('other');
    expect((screen.getByLabelText('Hours') as HTMLInputElement).value).toBe('10');
  });

  it('aborts a pending browser save when leaving the account', async () => {
    const key = STORAGE_KEYS.PRIVATE_TRACKER_DRAFT(file.id);
    let resolve!: (value: string) => void;
    vi.mocked(sealTracker).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    await mount();
    fireEvent.click(await screen.findByText('Pay comparison'));
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '12' } });
    fireEvent.click(screen.getByText('Save in browser'));
    const signal = vi.mocked(sealTracker).mock.calls[0]![2];
    cleanup();
    expect(signal.aborted).toBe(true);
    resolve('late result');
    await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
  });

  it('restores additions and cleared cells without altering the source or trusting calculated fields', async () => {
    const book = await readTracker(await generate());
    const changes = [
      [0, 6, 'B', ''],
      [0, 7, 'A', 'Another team'],
      [5, 6, 'C', '12.5'],
    ];
    const next = applyTrackerChanges(book, changes);
    expect(trackerChanges(book, next)).toEqual(changes);
    expect(value(book[0]?.rows[6], 'B')).toBe('Test engineer');
    expect(next[5]?.rows[6]?.C?.numeric).toBe(true);
    for (const edit of [
      [1, 6, 'A', 'x'],
      [0, 5, 'A', 'x'],
      [0, 7, '__proto__', 'x'],
      [5, 15, 'B', 'x'],
      [5, 8, 'C', '-1'],
      [0, 6, 'B', {}],
    ]) {
      expect(() => applyTrackerChanges(book, [edit])).toThrow();
    }
  });

  it('reads namespaced OOXML, ignores empty rows and uses cached formula values', async () => {
    const book = await readTracker(await generate());
    expect(book.map((s) => s.name)).toEqual(labels);
    const apps = book[0]!;
    expect(entries(apps)).toEqual([6]);
    expect(value(apps.rows[6], 'A')).toBe('Sample team');
    expect(value(apps.rows[6], 'B')).toBe('Test engineer');
    expect(value(apps.rows[6], 'E')).toBe('2024-01-01');
    expect(value(apps.rows[6], 'G')).toBe('Cached text');
    expect(apps.choices['D']).toEqual(['New', 'Closed']);
    const summary = trackerSnapshot(book, '2024-01-02')[1]!;
    expect(value(summary.rows[6], 'B')).toBe('1');
    expect(value(summary.rows[13], 'F')).toBe('1');
    expect(value(summary.rows[16], 'E')).toBe('1');
  });

  it('blocks XML declarations and external workbook parts', async () => {
    const zip = syntheticBook();
    zip.file('xl/workbook.xml', '<!DOCTYPE workbook><workbook/>');
    await expect(readTracker(await generate(zip))).rejects.toThrow();
    const external = syntheticBook();
    external.file(
      'xl/_rels/workbook.xml.rels',
      '<Relationships><Relationship Id="rId1" Target="https://example.org"/></Relationships>',
    );
    await expect(readTracker(await generate(external))).rejects.toThrow();
  });

  it('keeps failed reads private, retries on demand and aborts on unmount', async () => {
    vi.mocked(readFile)
      .mockRejectedValueOnce(new Error('storage trouble at private-path'))
      .mockResolvedValueOnce(new Blob([await generate()]));
    const { unmount } = render(
      <Tracker files={files} file={file} openFile={vi.fn()} readText={vi.fn()} />,
    );
    const failure = await screen.findByRole('alert');
    expect(failure.textContent).not.toContain('private-path');
    fireEvent.click(within(failure).getByRole('button', { name: 'Retry' }));
    await screen.findByText('Test engineer');
    expect(vi.mocked(readFile).mock.calls[0]?.[1].aborted).toBe(true);
    unmount();
    expect(vi.mocked(readFile).mock.calls[1]?.[1].aborted).toBe(true);
  });

  it('searches and filters, opens only permitted links and updates the overview after edits', async () => {
    const open = await mount();
    const role = await screen.findByRole('button', { name: 'Test engineer' });
    expect(role.closest('.ph-no-capture')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Website' }).getAttribute('rel')).toBe(
      'noopener noreferrer',
    );
    expect(screen.queryByRole('link', { name: 'Unsafe' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'File' }));
    expect(open).toHaveBeenCalledWith(pdf, undefined);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'other' } });
    expect(screen.getByText('No matching records')).toBeTruthy();
    fireEvent.click(screen.getByText('Clear filters'));
    fireEvent.change(screen.getByLabelText('Filter by Stage'), { target: { value: 'Closed' } });
    expect(screen.getByText('No matching records')).toBeTruthy();
    fireEvent.click(screen.getByText('Clear filters'));
    fireEvent.click(screen.getByRole('button', { name: 'Test engineer' }));
    const edit = screen.getByRole('dialog');
    fireEvent.change(within(edit).getByLabelText('Stage'), { target: { value: 'Closed' } });
    fireEvent.submit(edit.querySelector('form')!);
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByText('Overview'));
    expect(screen.getByText('Open records').parentElement?.textContent).toBe('Open records0');
    fireEvent.click(screen.getByText('Applications'));
    fireEvent.click(screen.getByText('Add application'));
    const add = screen.getByRole('dialog');
    fireEvent.change(within(add).getByLabelText('Organization'), {
      target: { value: 'New company' },
    });
    fireEvent.change(within(add).getByLabelText('Role'), { target: { value: 'A new role' } });
    fireEvent.submit(add.querySelector('form')!);
    expect(screen.getByRole('button', { name: 'A new role' })).toBeTruthy();
  });

  it('calculates gross and net pay without treating missing values as zero', async () => {
    await mount();
    fireEvent.click(await screen.findByText('Pay comparison'));
    const set = (field: string, input: string) =>
      fireEvent.change(screen.getByLabelText(field), { target: { value: input } });
    set('Hours', '10');
    set('Rate', '20');
    set('Tasks', '5');
    set('Per task', '15');
    set('Project', '40');
    expect(screen.getByText('$200.00')).toBeTruthy();
    expect(screen.getByText('$75.00')).toBeTruthy();
    expect(screen.getByText('$40.00')).toBeTruthy();
    set('Time worked', '10');
    expect(screen.queryByText('$20.00')).toBeNull();
    set('Fees', '0');
    expect(screen.getByText('$20.00')).toBeTruthy();
    set('Tasks', '2.5');
    expect(screen.getByText('Download XLSX').hasAttribute('disabled')).toBe(true);
    expect(screen.queryByText('$75.00')).toBeNull();
  });

  it('exports an inert XLSX snapshot and escapes formula-shaped edits', async () => {
    const book = await readTracker(await generate());
    book[0]!.rows[6]!.G = { text: '=1+2 & <x/>' };
    const copy = await trackerExport(trackerSnapshot(book), files, file);
    const zip = await JSZip.loadAsync(copy);
    const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(xml).not.toContain('<f>');
    expect(xml).not.toContain('javascript:');
    expect(xml).toContain('Samples/Draft 1.pdf');
    expect(xml).toContain('=1+2 &amp; &lt;x/&gt;');
    const recovered = await readTracker(copy);
    expect(value(recovered[0]?.rows[6], 'G')).toBe('=1+2 & <x/>');
  });
});
