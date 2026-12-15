import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_FORMATS } from '../lib/fileIntake';
import type { FileFormatDescriptor } from '../lib/types';
import { htmlToText } from './html';
import {
  checkSignature,
  decodeText,
  ExtractionError,
  extractResumeFile,
  normalizeExtractedText,
} from './index';
import { OFFICE_ZIP_LIMITS, odtContentText, wordStoryText } from './office';
import { assemblePdfText } from './pdf';
import { rtfToText } from './rtf';
import { inspectZip } from './zipInspect';

function format(id: string): FileFormatDescriptor {
  const found = SUPPORTED_FORMATS.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no ${id} format`);
  return found;
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

async function docxFile(body: string, rels = ''): Promise<File> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file('word/document.xml', `<w:document ${W}><w:body>${body}</w:body></w:document>`);
  if (rels) zip.file('word/_rels/document.xml.rels', `<Relationships>${rels}</Relationships>`);
  const bytes = await zip.generateAsync({ type: 'arraybuffer' });
  return new File([bytes], 'resume.docx');
}

/** Rewrites every central-directory entry to claim `declared` uncompressed bytes. */
function claimUncompressed(buffer: ArrayBuffer, declared: number): ArrayBuffer {
  const copy = buffer.slice(0);
  const view = new DataView(copy);
  for (let at = 0; at + 46 <= copy.byteLength; at += 1) {
    if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, declared, true);
  }
  return copy;
}

describe('browser extractors', () => {
  it('reads Word paragraphs, list items, links, breaks, and tables', async () => {
    const file = await docxFile(
      [
        '<w:p><w:r><w:t>Maya Chen</w:t></w:r></w:p>',
        '<w:p><w:hyperlink r:id="rId7"><w:r><w:t>Portfolio</w:t></w:r></w:hyperlink></w:p>',
        '<w:p/>',
        '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">Led &amp; shipped</w:t></w:r></w:p>',
        '<w:p><w:r><w:t>Line</w:t><w:br/><w:t>Two</w:t><w:tab/><w:t>Tabbed</w:t></w:r></w:p>',
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Go</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Rust</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
      ].join(''),
      '<Relationship Id="rId7" Target="https://maya.dev" TargetMode="External"/>',
    );
    const extracted = await extractResumeFile(file, format('docx'));
    expect(extracted.text).toBe(
      'Maya Chen\nPortfolio (https://maya.dev)\n\n• Led & shipped\nLine\nTwo\tTabbed\nGo\tRust',
    );
    expect(extracted.metrics).toMatchObject({ paragraphs: 4, tables: 1 });
    expect(extracted.file).toMatchObject({ name: 'resume.docx', formatId: 'docx' });
    expect(extracted.warnings).toContain(
      'Very little text was extracted; verify the result against the source document.',
    );
  });

  it('lifts text-box paragraphs out of their run', () => {
    expect(
      wordStoryText(
        `<w:p><w:r><w:t>Outer</w:t><w:txbxContent><w:p><w:r><w:t>Inner</w:t></w:r></w:p></w:txbxContent></w:r></w:p>`,
      ).lines,
    ).toEqual(['Inner', 'Outer']);
  });

  it('reads a text box once when Word stores it as a choice and a fallback', () => {
    const box = '<w:txbxContent><w:p><w:r><w:t>Inner</w:t></w:r></w:p></w:txbxContent>';
    const alternate = (choice: string, fallback: string) =>
      `<mc:AlternateContent><mc:Choice Requires="wps">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
    expect(
      wordStoryText(
        `<w:p><w:r><w:t>Outer</w:t>${alternate(`<w:drawing>${box}</w:drawing>`, `<w:pict>${box}</w:pict>`)}</w:r></w:p>`,
      ).lines,
    ).toEqual(['Inner', 'Outer']);
    expect(
      wordStoryText(
        `<w:p><w:r><w:t>Smile </w:t>${alternate('<w16se:symEx w16se:char="1F600"/>', '<w:t>😀</w:t>')}</w:r></w:p>`,
      ).lines,
    ).toEqual(['Smile 😀']);
  });

  it('keeps the text around a nested Word table', () => {
    const cell = (text: string, rest = '') =>
      `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p>${rest}</w:tc>`;
    const inner = `<w:tbl><w:tr>${cell('A')}${cell('B')}</w:tr></w:tbl>`;
    const story = wordStoryText(
      `<w:tbl><w:tr>${cell('Left')}${cell('Before', `${inner}<w:p><w:r><w:t>After</w:t></w:r></w:p>`)}${cell('Right')}</w:tr></w:tbl>`,
    );
    expect(story.lines).toEqual(['Left\tBefore / A\tB / After\tRight']);
    expect(story.tables).toBe(1);
  });

  it('keeps the text around a nested OpenDocument table', () => {
    const cell = (text: string, rest = '') =>
      `<table:table-cell><text:p>${text}</text:p>${rest}</table:table-cell>`;
    const inner = `<table:table><table:table-row>${cell('A')}${cell('B')}</table:table-row></table:table>`;
    expect(
      odtContentText(
        `<office:text><table:table><table:table-row>${cell('Left')}${cell('Before', `${inner}<text:p>After</text:p>`)}${cell('Right')}</table:table-row></table:table></office:text>`,
      ).lines,
    ).toEqual(['Left\tBefore / A\tB / After\tRight']);
  });

  it('refuses a crafted archive before inflating it', async () => {
    const honest = await (await docxFile('<w:p><w:r><w:t>Maya</w:t></w:r></w:p>')).arrayBuffer();
    expect(() => inspectZip(honest, OFFICE_ZIP_LIMITS)).not.toThrow();

    const bomb = new File([claimUncompressed(honest, 0x7fffffff)], 'resume.docx');
    await expect(extractResumeFile(bomb, format('docx'))).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
    });

    const ratio = new File([claimUncompressed(honest, 5 * 1024 * 1024)], 'resume.docx');
    await expect(extractResumeFile(ratio, format('docx'))).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
    });

    const truncated = new File([honest.slice(0, honest.byteLength - 4)], 'resume.docx');
    await expect(extractResumeFile(truncated, format('docx'))).rejects.toMatchObject({
      code: 'CORRUPT_DOCUMENT',
    });
  });

  it('refuses files whose bytes contradict their type', async () => {
    const fake = new File(['plain text, not a PDF'], 'resume.pdf');
    await expect(extractResumeFile(fake, format('pdf'))).rejects.toMatchObject({
      code: 'SPOOFED_FORMAT',
    });
    expect(() =>
      checkSignature('docx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
    ).toThrow(ExtractionError);
    expect(() => checkSignature('txt', new TextEncoder().encode('%PDF-1.7'))).toThrow(
      /binary document/,
    );
  });

  it('reports empty documents as having no text', async () => {
    await expect(
      extractResumeFile(new File(['   \n  '], 'resume.txt'), format('txt')),
    ).rejects.toMatchObject({ code: 'NO_TEXT' });
  });

  it('reads OpenDocument paragraphs, lists, spaces, links, and tables', () => {
    const { lines, paragraphs } = odtContentText(
      [
        '<office:document-content><office:body><office:text>',
        '<text:h>Jordan Lee</text:h>',
        '<text:p>A<text:s text:c="2"/>B<text:tab/>C</text:p>',
        '<text:list><text:list-item><text:p>Built tools</text:p></text:list-item></text:list>',
        '<text:p><text:a xlink:href="https://jl.dev">Site</text:a></text:p>',
        '<table:table><table:table-row><table:table-cell><text:p>SQL</text:p></table:table-cell><table:table-cell><text:p>Go</text:p></table:table-cell></table:table-row></table:table>',
        '<text:p><office:annotation><text:p>hidden</text:p></office:annotation>Shown</text:p>',
        '</office:text></office:body></office:document-content>',
      ].join(''),
    );
    expect(lines).toEqual([
      'Jordan Lee',
      'A  B\tC',
      '• Built tools',
      'Site (https://jl.dev)',
      'SQL\tGo',
      'Shown',
    ]);
    expect(paragraphs).toBe(5);
  });

  it('turns RTF into text without its tables of fonts and colours', () => {
    const rtf =
      '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{\\colortbl;\\red0\\green0\\blue0;}{\\*\\generator Word;}' +
      "\\f0 Maya Chen\\par Caf\\'e9 \\u8212? team\\tab lead\\par\\bullet  Shipped\\line done}";
    expect(rtfToText(rtf)).toBe('Maya Chen\nCafé — team\tlead\n• Shipped\ndone');
  });

  it('turns HTML into lines without scripts and keeps link targets', () => {
    expect(
      normalizeExtractedText(
        htmlToText(
          [
            '<html><head><title>x</title><style>p{}</style></head><body>',
            '<h1>Maya&nbsp;Chen</h1>\n<script>alert(1)</script>',
            '<p>See <a href="https://maya.dev">site</a> or <a href="mailto:m@x.io">mail</a></p>',
            '<hr><table><tr><td>Go</td><td>Rust</td></tr></table>',
            '<ul>\n  <li>One</li>\n  <li>Two<br>wrapped</li>\n</ul></body></html>',
          ].join(''),
        ),
      ),
    ).toBe(
      'Maya Chen\nSee site (https://maya.dev) or mail (m@x.io)\n\nGo\tRust\n• One\n• Two\nwrapped',
    );
  });

  it('assembles PDF runs into lines, spaces, and paragraph gaps', () => {
    const run = (str: string, x: number, y: number, width: number, hasEOL = false) => ({
      str,
      transform: [10, 0, 0, 10, x, y],
      width,
      hasEOL,
    });
    expect(
      assemblePdfText([
        run('Maya', 50, 700, 22),
        run('Chen', 75, 700, 22, true),
        run('Engineer', 50, 688, 40),
        run('2021', 300, 688, 20),
        run('Summary', 50, 650, 40),
      ]),
    ).toBe('Maya Chen\nEngineer   2021\n\nSummary');
  });

  it('decodes UTF-8 and falls back to Windows-1252 with a warning', () => {
    expect(decodeText(new TextEncoder().encode('Zoë')).text).toBe('Zoë');
    const legacy = decodeText(new Uint8Array([0x5a, 0x6f, 0xeb]));
    expect(legacy.text).toBe('Zoë');
    expect(legacy.warnings).toHaveLength(1);
  });

  it('normalizes whitespace and collapses blank runs', () => {
    expect(normalizeExtractedText('\n\n  A  \r\n\r\n\r\n\tB \n\n')).toBe('A\n\nB');
  });
});
