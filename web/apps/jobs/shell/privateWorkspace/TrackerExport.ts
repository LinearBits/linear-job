import { columns, type Sheet } from './TrackerBook';
import { guideDestination } from './GuidesData';
import type { WorkspaceFile } from './workspaceTypes';

const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const docRel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg = 'http://schemas.openxmlformats.org/package/2006';
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

function escape(text: string) {
  return text
    .replace(/\p{Cc}/gu, (c) => ('\n\t\r'.includes(c) ? c : ''))
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function rels(items: string[]) {
  return '<Relationships xmlns="' + pkg + '/relationships">' + items.join('') + '</Relationships>';
}

function relation(index: number, kind: string, target: string) {
  return (
    '<Relationship Id="rId' +
    index +
    '" Type="' +
    docRel +
    '/' +
    kind +
    '" Target="' +
    escape(target) +
    '"' +
    (kind === 'hyperlink' ? ' TargetMode="External"' : '') +
    '/>'
  );
}

// Export a new values-only workbook. Never copy active formulas, embedded
// objects, external relationships or executable parts from a source file.
// User input always goes into text cells, even if it starts with '='.
export async function trackerExport(sheets: Sheet[], files: WorkspaceFile[], file: WorkspaceFile) {
  const { default: Zip } = await import('jszip');
  const zip = new Zip();
  const names: string[] = [];
  const workbookLinks: string[] = [];
  const types = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="' + mime + '.sheet.main+xml"/>',
  ];
  sheets.forEach((sheet, i) => {
    const index = i + 1;
    const part = 'sheet' + index + '.xml';
    names.push(
      '<sheet name="' + escape(sheet.name) + '" sheetId="' + index + '" r:id="rId' + index + '"/>',
    );
    workbookLinks.push(relation(index, 'worksheet', 'worksheets/' + part));
    types.push(
      '<Override PartName="/xl/worksheets/' + part + '" ContentType="' + mime + '.worksheet+xml"/>',
    );
    const urls: string[] = [];
    const links: string[] = [];
    const rows = Object.entries(sheet.rows).map(([n, row]) => {
      const cells = Object.keys(row)
        .sort((a, b) => a.length - b.length || a.localeCompare(b))
        .map((col) => {
          const cell = row[col];
          if (!cell?.text) return '';
          const ref = col + n;
          const dest = cell.href && guideDestination(files, file, cell.href);
          let text = cell.text;
          if (dest && 'url' in dest) {
            const id = urls.length + 1;
            urls.push(relation(id, 'hyperlink', dest.url));
            links.push('<hyperlink ref="' + ref + '" r:id="rId' + id + '"/>');
          } else if (dest && 'file' in dest) {
            text += ' (' + dest.file.path + ')';
          }
          if (cell.numeric && Number.isFinite(Number(text)))
            return '<c r="' + ref + '"><v>' + Number(text) + '</v></c>';
          return (
            '<c r="' +
            ref +
            '" t="inlineStr"><is><t xml:space="preserve">' +
            escape(text) +
            '</t></is></c>'
          );
        });
      return '<row r="' + n + '">' + cells.join('') + '</row>';
    });
    const validations = Object.entries(sheet.choices).map(
      ([col, list]) =>
        '<dataValidation type="list" allowBlank="1" sqref="' +
        col +
        '6:' +
        col +
        '1048576"><formula1>"' +
        escape(list.join(',')) +
        '"</formula1></dataValidation>',
    );
    const cols = columns(sheet);
    const lastRow = Math.max(...Object.keys(sheet.rows).map(Number));
    const filter =
      !['Overview', 'Pay comparison'].includes(sheet.name) && lastRow > 5
        ? '<autoFilter ref="A5:' + cols.at(-1) + lastRow + '"/>'
        : '';
    zip.file(
      'xl/worksheets/' + part,
      '<worksheet xmlns="' +
        main +
        '" xmlns:r="' +
        docRel +
        '">' +
        '<sheetViews><sheetView workbookViewId="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
        '<sheetFormatPr defaultColWidth="24" defaultRowHeight="15"/>' +
        '<sheetData>' +
        rows.join('') +
        '</sheetData>' +
        filter +
        (validations.length
          ? '<dataValidations count="' +
            validations.length +
            '">' +
            validations.join('') +
            '</dataValidations>'
          : '') +
        (links.length ? '<hyperlinks>' + links.join('') + '</hyperlinks>' : '') +
        '</worksheet>',
    );
    if (urls.length) zip.file('xl/worksheets/_rels/' + part + '.rels', rels(urls));
  });
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="' + pkg + '/content-types">' + types.join('') + '</Types>',
  );
  zip.file('_rels/.rels', rels([relation(1, 'officeDocument', 'xl/workbook.xml')]));
  zip.file(
    'xl/workbook.xml',
    '<workbook xmlns="' +
      main +
      '" xmlns:r="' +
      docRel +
      '"><sheets>' +
      names.join('') +
      '</sheets></workbook>',
  );
  zip.file('xl/_rels/workbook.xml.rels', rels(workbookLinks));
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}

export function downloadTracker(data: ArrayBuffer) {
  const url = URL.createObjectURL(new Blob([data], { type: mime + '.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Application Tracker - snapshot.xlsx';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
