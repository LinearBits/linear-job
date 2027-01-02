/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it } from 'vitest';
import {
  CSV_IMPORT_LIMIT,
  mapImportColumns,
  parseCsv,
  parseImportDate,
  parseImportStatus,
  planCsvImport,
} from './trackerCsvImport';

describe('parseCsv', () => {
  it('reads quoted commas, doubled quotes, line breaks inside quotes, and CRLF rows', () => {
    const text =
      '\uFEFFtitle,company,notes\r\n"Engineer, Platform",Acme,"said ""hi"""\r\n' +
      'Designer,Beta,"two\nlines"\r\n';
    expect(parseCsv(text)).toEqual([
      ['title', 'company', 'notes'],
      ['Engineer, Platform', 'Acme', 'said "hi"'],
      ['Designer', 'Beta', 'two\nlines'],
    ]);
  });

  it('accepts LF and lone CR row ends, skips blank lines, and keeps empty cells', () => {
    expect(parseCsv('a,b\n\n1,\r2,3')).toEqual([
      ['a', 'b'],
      ['1', ''],
      ['2', '3'],
    ]);
  });

  it('reads rows pasted from a spreadsheet (tabs) and semicolon exports', () => {
    expect(parseCsv('URL\tTitle\tCompany\nhttps://a.example/1\tEngineer, Platform\tAcme')).toEqual([
      ['URL', 'Title', 'Company'],
      ['https://a.example/1', 'Engineer, Platform', 'Acme'],
    ]);
    expect(parseCsv('URL;Title;Company\r\nhttps://a.example/1;"Dev; Ops";Acme')).toEqual([
      ['URL', 'Title', 'Company'],
      ['https://a.example/1', 'Dev; Ops', 'Acme'],
    ]);
  });
});

describe('column and cell mapping', () => {
  it('matches headers case-insensitively across common spellings', () => {
    expect(
      mapImportColumns([
        'Job Title',
        'COMPANY NAME',
        'Posting URL',
        'Application Status',
        'Date Applied',
      ]),
    ).toEqual({ title: 0, company: 1, url: 2, status: 3, applied: 4 });
    expect(mapImportColumns(['Role', 'Employer', 'link', 'stage', 'applied_on'])).toEqual({
      title: 0,
      company: 1,
      url: 2,
      status: 3,
      applied: 4,
    });
  });

  it('reads stage words and dates', () => {
    expect(parseImportStatus('Phone Screen')).toBe('interviewing');
    expect(parseImportStatus('APPLIED')).toBe('applied');
    expect(parseImportStatus('maybe')).toBeNull();
    expect(parseImportDate('2026-11-02')).toBe('2026-11-02');
    expect(parseImportDate('11/2/2026')).toBe('2026-11-02');
    expect(parseImportDate('soon')).toBeNull();
  });

  it('keeps the written day for spelled-out dates east of UTC', () => {
    const zone = process.env.TZ;
    process.env.TZ = 'Europe/Berlin';
    try {
      expect(parseImportDate('Mar 5, 2026')).toBe('2026-03-05');
      expect(parseImportDate('5 March 2026')).toBe('2026-03-05');
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('rejects impossible dates instead of rolling into the next month', () => {
    expect(parseImportDate('2026-02-30')).toBeNull();
    expect(parseImportDate('13/2/2026')).toBeNull();
    expect(parseImportDate('2026/02/29')).toBeNull();
    expect(parseImportDate('2024-02-29')).toBe('2024-02-29');
  });
});

describe('planCsvImport', () => {
  it('flags an invalid applied date without importing that row as sent today', () => {
    const { rows } = planCsvImport(
      'url,title,status,applied date\nhttps://acme.example/jobs/1,Backend,Applied,2026-02-30',
    );
    expect(rows[0]).toMatchObject({ ok: false, reason: 'Invalid applied date' });
  });

  it('marks each row valid or skipped with a reason', () => {
    const plan = planCsvImport(
      [
        'url,title,company,status,applied date',
        'https://acme.example/jobs/1,Backend,Acme,Interviewing,',
        ',No link,Beta,,',
        'mailto:hr@x.example,Mail,Gamma,,',
        'https://acme.example/jobs/1,Dup,Acme,,',
        'boards.greenhouse.io/delta/jobs/7,,Delta,,',
        'https://epsilon.example/careers/2,Data,,,2026-10-01',
      ].join('\n'),
    );
    expect(plan.problem).toBeNull();
    const summary = plan.rows.map((row) =>
      row.ok ? { line: row.line, stage: row.stage, company: row.company } : row.reason,
    );
    expect(summary).toEqual([
      { line: 2, stage: 'applied', company: 'Acme' },
      'No link',
      'Not a web link',
      'Same link as row 2',
      'No role title',
      { line: 7, stage: 'applied', company: 'Epsilon' },
    ]);
    const first = plan.rows[0];
    expect(first?.ok && first.note).toBe('Interviewing lands in Applied; move it after');
  });

  it('leaves closed roles out instead of reopening them as Applied', () => {
    const plan = planCsvImport(
      [
        'url,title,company,stage',
        'https://a.example/1,One,A,Rejected',
        'https://a.example/2,Two,A,withdrawn',
        'https://a.example/3,Three,A,Offer',
      ].join('\n'),
    );
    expect(plan.rows.map((row) => (row.ok ? row.stage : row.reason))).toEqual([
      'Rejected: closed roles are not imported',
      'Withdrawn: closed roles are not imported',
      'applied',
    ]);
  });

  it('needs a link column and at least one data row', () => {
    expect(planCsvImport('title,company\nA,B').problem).toMatch(/No link column/);
    expect(planCsvImport('url,title').problem).toMatch(/no applications/);
    expect(planCsvImport('').problem).toBe('The file has no rows.');
  });

  it(`reads at most ${CSV_IMPORT_LIMIT} rows and says how many were left out`, () => {
    const lines = ['url,title,company'];
    for (let i = 0; i < CSV_IMPORT_LIMIT + 5; i += 1) {
      lines.push(`https://jobs.example/${i},Role ${i},Acme`);
    }
    const plan = planCsvImport(lines.join('\r\n'));
    expect(plan.rows).toHaveLength(CSV_IMPORT_LIMIT);
    expect(plan.overflow).toBe(5);
  });

  it('keeps closed and won applications out of the active pipeline', () => {
    expect(parseImportStatus('No response')).toBe('no_response');
    expect(parseImportStatus('Ghosted')).toBe('no_response');
    expect(parseImportStatus('Offer accepted')).toBe('accepted');
    expect(parseImportStatus('Tentative · Review')).toBe('tentative');
  });

  it('rejects impossible calendar dates while keeping valid leap and written dates', () => {
    expect(parseImportDate('2026-02-31')).toBeNull();
    expect(parseImportDate('Feb 30, 2026')).toBeNull();
    expect(parseImportDate('2025-02-29')).toBeNull();
    expect(parseImportDate('2026-04-31')).toBeNull();
    expect(parseImportDate('2024-02-29')).toBe('2024-02-29');
    expect(parseImportDate('Feb 29, 2024')).toBe('2024-02-29');
    expect(parseImportDate('Nov 2, 2026')).toBe('2026-11-02');
    expect(parseImportDate('2 November 2026')).toBe('2026-11-02');
  });

  it('only reserves duplicate URLs for eligible valid rows', () => {
    const invalidThenValid = planCsvImport(
      [
        'URL,Title,Status',
        'https://jobs.example.com/item,,Saved',
        'https://jobs.example.com/item,Engineer,Applied',
      ].join('\n'),
    );
    expect(invalidThenValid.rows).toEqual([
      expect.objectContaining({ ok: false, line: 2, reason: 'No role title' }),
      expect.objectContaining({ ok: true, line: 3, stage: 'applied', title: 'Engineer' }),
    ]);

    const twoValid = planCsvImport(
      [
        'URL,Title,Status',
        'https://jobs.example.com/item,Engineer,Saved',
        'https://jobs.example.com/item,Senior Engineer,Applied',
      ].join('\n'),
    );
    expect(twoValid.rows).toEqual([
      expect.objectContaining({ ok: true, line: 2, stage: 'saved' }),
      expect.objectContaining({ ok: false, line: 3, reason: 'Same link as row 2' }),
    ]);

    const allInvalid = planCsvImport(
      [
        'URL,Title,Status',
        'https://jobs.example.com/item,,Saved',
        'https://jobs.example.com/item,,Applied',
      ].join('\n'),
    );
    expect(allInvalid.rows.map((r) => (r.ok ? r.stage : r.reason))).toEqual([
      'No role title',
      'No role title',
    ]);
  });
});
