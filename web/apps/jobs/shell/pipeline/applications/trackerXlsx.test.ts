/**
 * @vitest-environment happy-dom
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { planSpreadsheetImport } from './trackerLeadImport';
import { buildTrackerXlsxBlob, parseXlsxWorkbook } from './trackerXlsx';

describe('trackerXlsx & trackerLeadImport', () => {
  it('parses sharedStrings, HYPERLINK formulas, Excel serial dates, and multi-sheet lead fields', async () => {
    const zip = new JSZip();
    zip.file(
      'xl/sharedStrings.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>Priority</t></si>
        <si><t>Status</t></si>
        <si><t>Job Title</t></si>
        <si><t>Company</t></si>
        <si><t>Job Type</t></si>
        <si><t>Rate / Salary</t></si>
        <si><t>Source</t></si>
        <si><t>Follow-Up Date</t></si>
        <si><t>URL</t></si>
        <si><t>High</t></si>
        <si><t>External ATS - Follow Up</t></si>
        <si><t>AI Platform Engineer</t></si>
        <si><t>KKR</t></si>
        <si><t>Contract (2-yr)</t></si>
        <si><t>$960 - $1,250/day ($120-$156/hr)</t></si>
        <si><t>Greenhouse (KKR)</t></si>
      </sst>`,
    );
    zip.file(
      'xl/workbook.xml',
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <sheets><sheet name="Follow_Up_Queue" sheetId="1" r:id="rId1"/></sheets>
      </workbook>`,
    );
    zip.file(
      'xl/_rels/workbook.xml.rels',
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml"/>
      </Relationships>`,
    );
    // Serial 46374 = 2026-12-18 in Excel 1900 epoch (25569 = 1970-01-01)
    zip.file(
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
        <row r="1">
          <c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c>
          <c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c>
          <c r="G1" t="s"><v>6</v></c><c r="H1" t="s"><v>7</v></c><c r="I1" t="s"><v>8</v></c>
        </row>
        <row r="2">
          <c r="A2" t="s"><v>9</v></c><c r="B2" t="s"><v>10</v></c><c r="C2" t="s"><v>11</v></c>
          <c r="D2" t="s"><v>12</v></c><c r="E2" t="s"><v>13</v></c><c r="F2" t="s"><v>14</v></c>
          <c r="G2" t="s"><v>15</v></c><c r="H2"><v>46374</v></c>
          <c r="I2"><f>HYPERLINK("https://www.kkr.com/careers/post?gh_jid=1","Apply")</f><v>Apply</v></c>
        </row>
      </sheetData></worksheet>`,
    );

    const bytes = await zip.generateAsync({ type: 'arraybuffer' });
    const wb = await parseXlsxWorkbook(bytes);
    expect(wb.sheetNames).toEqual(['Follow_Up_Queue']);

    const sheet = wb.sheets.Follow_Up_Queue!;
    const plan = planSpreadsheetImport(sheet.headers, sheet.rows);
    expect(plan.problem).toBeNull();
    expect(plan.rows).toHaveLength(1);
    const row = plan.rows[0]!;
    expect(row.ok).toBe(true);
    if (row.ok) {
      expect(row.url).toBe('https://www.kkr.com/careers/post?gh_jid=1');
      expect(row.stage).toBe('saved');
      expect(row.leadFields).toEqual({
        priority: 'high',
        employmentType: 'contract',
        leadSource: 'company_site',
        compMin: 960,
        compMax: 1250,
        compCurrency: 'USD',
        compUnit: 'day',
        nextFollowUpAt: new Date(2026, 11, 18, 9).toISOString(),
      });
    }
  });

  it('round-trips buildTrackerXlsxBlob back through parseXlsxWorkbook with 3 sheets', async () => {
    const blob = await buildTrackerXlsxBlob({
      applications: [
        {
          id: 'app-1',
          jobId: 'job-1',
          profileId: 'p-1',
          status: 'applied',
          notes: 'Submitted tailored resume',
          jobTitle: 'Staff Go Engineer',
          jobCompany: 'Acme Corp',
          canonicalUrl: 'https://acme.example/jobs/1',
          priority: 'high',
          leadSource: 'company_site',
          employmentType: 'contract',
          compMin: 120,
          compMax: 140,
          compCurrency: 'USD',
          compUnit: 'hour',
          appliedAt: '2026-12-17T12:00:00Z',
          nextFollowUpAt: '2026-12-20T14:00:00Z',
          nextAction: 'Follow up with recruiter',
          createdAt: '2026-12-17T12:00:00Z',
          updatedAt: '2026-12-17T12:00:00Z',
        },
      ],
      due: [
        {
          id: 'due-1',
          targetType: 'application',
          applicationId: 'app-1',
          jobTitle: 'Staff Go Engineer',
          company: 'Acme Corp',
          status: 'applied',
          cadenceKind: 'explicit_reminder',
          priority: 1,
          daysWaiting: 2,
          reason: 'Follow up with recruiter',
          suggestedSubject: 'Following up',
          suggestedBody: 'Hi',
          dueAt: '2026-12-17T14:00:00Z',
        },
      ],
      upcoming: [],
      history: [
        {
          id: 'h-1',
          targetType: 'application',
          applicationId: 'app-1',
          jobTitle: 'Staff Go Engineer',
          company: 'Acme Corp',
          kind: 'outreach',
          channel: 'linkedin',
          note: 'Messaged recruiter on LinkedIn',
          occurredAt: '2026-12-17T15:00:00Z',
        },
      ],
    });

    const parsed = await parseXlsxWorkbook(await blob.arrayBuffer());
    expect(parsed.sheetNames).toEqual(['Follow_Up_Queue', 'Applications', 'Follow_Up_History']);
    expect(parsed.sheets.Follow_Up_Queue?.rows[0]?.[3]).toBe('Staff Go Engineer');
    expect(parsed.sheets.Applications?.rows[0]?.[12]).toBe('https://acme.example/jobs/1');
    expect(parsed.sheets.Follow_Up_History?.rows[0]?.[7]).toBe('Messaged recruiter on LinkedIn');
  });

  async function workbookWithSheet(sheetData: string): Promise<ArrayBuffer> {
    const zip = new JSZip();
    zip.file(
      'xl/workbook.xml',
      `<workbook xmlns:r="r"><sheets><sheet name="Jobs" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    );
    zip.file(
      'xl/_rels/workbook.xml.rels',
      `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
    );
    zip.file(
      'xl/worksheets/sheet1.xml',
      `<worksheet><sheetData>${sheetData}</sheetData></worksheet>`,
    );
    return zip.generateAsync({ type: 'arraybuffer' });
  }

  it('keeps the cell after an empty styled one in its own column', async () => {
    const buffer = await workbookWithSheet(
      `<row r="1"><c r="A1" t="str"><v>Company</v></c><c r="B1" t="str"><v>URL</v></c></row>
       <row r="2"><c r="A2" s="3"/><c r="B2" t="str"><v>https://acme.com/jobs/1</v></c></row>`,
    );
    const sheet = (await parseXlsxWorkbook(buffer)).sheets.Jobs!;
    expect(sheet.rows).toEqual([['', 'https://acme.com/jobs/1']]);
  });

  it('reads past an impossible character reference', async () => {
    const buffer = await workbookWithSheet(
      `<row r="1"><c r="A1" t="str"><v>A&#x110000;B&#9999999;</v></c></row>`,
    );
    expect((await parseXlsxWorkbook(buffer)).sheets.Jobs!.headers).toEqual(['AB']);
  });

  it('writes local dates and drops characters Excel refuses', async () => {
    const appliedAt = new Date(2026, 11, 16, 23, 30).toISOString();
    const blob = await buildTrackerXlsxBlob({
      applications: [
        {
          id: 'a1',
          status: 'applied',
          appliedAt,
          notes: 'line\u000Bbreak\u0000',
          jobTitle: 'Engineer',
        } as unknown as Application,
      ],
    });
    const parsed = await parseXlsxWorkbook(await blob.arrayBuffer());
    const { headers, rows } = parsed.sheets.Applications!;
    expect(rows[0]![headers.indexOf('Applied Date')]).toBe('2026-12-16');
    expect(rows[0]![headers.indexOf('Notes')]).toBe('linebreak');
  });

  it('puts an imported follow-up date on that local day', () => {
    const plan = planSpreadsheetImport(
      ['Job Title', 'URL', 'Follow-Up Date', 'Salary'],
      [
        ['Engineer', 'https://acme.com/jobs/1', '2026-12-20', '$180-200k'],
        ['Engineer', 'https://acme.com/jobs/2', '', '$120,000 + 401k match'],
        ['Engineer', 'https://acme.com/jobs/3', '', '$50/hr + 401(k)'],
        ['Engineer', 'https://acme.com/jobs/4', '', '401 (K) match, $60-70/hr (W2)'],
      ],
    );
    const lead = (index: number) => {
      const row = plan.rows[index]!;
      return row.ok ? row.leadFields : undefined;
    };
    expect(new Date(lead(0)!.nextFollowUpAt!).getDate()).toBe(20);
    expect(lead(0)).toMatchObject({ compMin: 180_000, compMax: 200_000, compUnit: 'year' });
    expect(lead(1)).toMatchObject({ compMin: 120_000 });
    expect(lead(1)!.compMax).toBeUndefined();
    expect(lead(2)).toMatchObject({ compMin: 50, compUnit: 'hour' });
    expect(lead(2)!.compMax).toBeUndefined();
    expect(lead(3)).toMatchObject({ compMin: 60, compMax: 70, compUnit: 'hour' });
  });
});
