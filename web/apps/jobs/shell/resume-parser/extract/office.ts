import type JSZip from 'jszip';
import { ExtractionError } from './errors';
import { scanXml } from './xml';
import { inspectZip, type ZipLimits } from './zipInspect';

const LIST_BULLET = '• ';
const MAX_XML_BYTES = 20 * 1024 * 1024;

export const OFFICE_ZIP_LIMITS: ZipLimits = {
  maxEntries: 2000,
  maxTotalBytes: 100 * 1024 * 1024,
  maxEntryBytes: MAX_XML_BYTES,
  maxRatio: 200,
  ratioFloorBytes: 8 * 1024 * 1024,
};

async function readEntry(zip: JSZip, path: string): Promise<string | null> {
  const entry = zip.file(path);
  if (!entry) return null;
  const text = await entry.async('string');
  if (text.length > MAX_XML_BYTES) {
    throw new ExtractionError('FILE_TOO_LARGE', 'The document expands beyond the safe size limit.');
  }
  if (/<!ENTITY/i.test(text)) {
    throw new ExtractionError('CORRUPT_DOCUMENT', 'The document declares custom XML entities.');
  }
  return text;
}

async function openZip(data: ArrayBuffer): Promise<JSZip> {
  inspectZip(data, OFFICE_ZIP_LIMITS);
  const { default: JSZipClass } = await import('jszip');
  try {
    return await JSZipClass.loadAsync(data);
  } catch {
    throw new ExtractionError('CORRUPT_DOCUMENT', 'The document archive is corrupt.');
  }
}

function withLink(label: string, url: string): string {
  const text = label.trim();
  const target = url.trim();
  if (text && target && text !== target) return `${text} (${target})`;
  return text || target;
}

function relationshipTargets(xml: string | null): Map<string, string> {
  const targets = new Map<string, string>();
  if (!xml) return targets;
  for (const event of scanXml(xml)) {
    if (event.kind === 'open' && event.name.endsWith('Relationship')) {
      const id = event.attrs['Id'];
      const target = event.attrs['Target'];
      if (id && target && event.attrs['TargetMode'] === 'External') targets.set(id, target);
    }
  }
  return targets;
}

interface WordStory {
  readonly paragraphs: number;
  readonly tables: number;
  readonly lines: string[];
}

/**
 * Paragraph and table text of one WordprocessingML part, in document order. A
 * text box nests whole paragraphs inside a run; each becomes its own line. A
 * nested table's rows read as part of the cell that holds it.
 */
export function wordStoryText(
  xml: string,
  links: ReadonlyMap<string, string> = new Map(),
): WordStory {
  const lines: string[] = [];
  let paragraphs = 0;
  let tables = 0;
  const open: { parts: string[]; isList: boolean }[] = [];
  let inText = false;
  let inProperties = false;
  let hyperlink: { url: string; parts: string[] } | null = null;
  let tableDepth = 0;
  const rows: string[][] = [];
  const cells: string[][] = [];
  // One flag per open mc:AlternateContent: whether its Choice has yielded text.
  const alternates: boolean[] = [];
  let skippedFallbacks = 0;

  const emit = (value: string) => (hyperlink?.parts ?? open[open.length - 1]?.parts)?.push(value);
  const finishParagraph = (parts: readonly string[], isList: boolean) => {
    let value = parts.join('').trim();
    if (value && isList && !/^[•\-*]/.test(value)) value = `${LIST_BULLET}${value}`;
    if (tableDepth > 0) {
      if (value) cells[cells.length - 1]?.push(value);
    } else if (value) {
      paragraphs += 1;
      lines.push(value);
    } else {
      lines.push('');
    }
  };

  for (const event of scanXml(xml)) {
    if (skippedFallbacks > 0) {
      // A Fallback repeats its Choice (a text box again, as VML), so it is read only
      // when the Choice had no text of its own.
      if (event.kind === 'close' && event.name === 'mc:Fallback') skippedFallbacks -= 1;
      else if (event.kind === 'open' && event.name === 'mc:Fallback' && !event.selfClosing) {
        skippedFallbacks += 1;
      }
      continue;
    }
    if (event.kind === 'text') {
      if (inText) {
        emit(event.value);
        if (event.value.trim()) alternates.fill(true);
      }
      continue;
    }
    const name = event.name;
    const current = open[open.length - 1];
    if (event.kind === 'open') {
      if (name === 'w:p') {
        if (event.selfClosing) finishParagraph([], false);
        else open.push({ parts: [], isList: false });
      } else if (name === 'w:pPr' && !event.selfClosing) inProperties = true;
      else if (inProperties && current && name === 'w:numPr') current.isList = true;
      else if (
        inProperties &&
        current &&
        name === 'w:pStyle' &&
        /list/i.test(event.attrs['w:val'] ?? '')
      ) {
        current.isList = true;
      } else if (name === 'w:t' && !event.selfClosing) inText = true;
      else if (name === 'w:tab' && !inProperties) emit('\t');
      else if (name === 'w:br' || name === 'w:cr') emit('\n');
      else if (name === 'w:hyperlink' && !event.selfClosing) {
        hyperlink = { url: links.get(event.attrs['r:id'] ?? '') ?? '', parts: [] };
      } else if (name === 'w:tbl') {
        tableDepth += 1;
        if (tableDepth === 1) tables += 1;
      } else if (name === 'w:tr' && !event.selfClosing) rows.push([]);
      else if (name === 'w:tc' && !event.selfClosing) cells.push([]);
      else if (name === 'mc:AlternateContent' && !event.selfClosing) alternates.push(false);
      else if (name === 'mc:Fallback' && !event.selfClosing && alternates.at(-1)) {
        skippedFallbacks = 1;
      }
      continue;
    }
    if (name === 'w:t') inText = false;
    else if (name === 'w:pPr') inProperties = false;
    else if (name === 'w:hyperlink' && hyperlink) {
      const value = withLink(hyperlink.parts.join(''), hyperlink.url);
      hyperlink = null;
      emit(value);
    } else if (name === 'w:p') {
      const finished = open.pop();
      if (finished) finishParagraph(finished.parts, finished.isList);
    } else if (name === 'w:tc') {
      const cell = cells.pop();
      if (cell && cell.length > 0) rows[rows.length - 1]?.push(cell.join(' / '));
    } else if (name === 'w:tr') {
      const row = rows.pop();
      if (row && row.length > 0) (cells[cells.length - 1] ?? lines).push(row.join('\t'));
    } else if (name === 'w:tbl') tableDepth = Math.max(0, tableDepth - 1);
    else if (name === 'mc:AlternateContent') alternates.pop();
  }
  return { paragraphs, tables, lines };
}

function storyPaths(zip: JSZip, kind: 'header' | 'footer'): string[] {
  return Object.keys(zip.files)
    .filter((path) => new RegExp(`^word/${kind}\\d*\\.xml$`).test(path))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export async function extractDocx(data: ArrayBuffer): Promise<{
  readonly text: string;
  readonly metrics: Record<string, number>;
}> {
  const zip = await openZip(data);
  if (zip.file('EncryptionInfo') || zip.file('EncryptedPackage')) {
    throw new ExtractionError(
      'ENCRYPTED_DOCUMENT',
      'Password-protected Word files are not supported.',
    );
  }
  const mimetype = await readEntry(zip, 'mimetype');
  if (mimetype?.trim() === 'application/vnd.oasis.opendocument.text') {
    throw new ExtractionError(
      'SPOOFED_FORMAT',
      'The file content is an OpenDocument file, not Word.',
    );
  }
  const contentTypes = await readEntry(zip, '[Content_Types].xml');
  const documentXml = await readEntry(zip, 'word/document.xml');
  if (
    !contentTypes ||
    !documentXml ||
    !contentTypes.includes('wordprocessingml.document.main+xml')
  ) {
    throw new ExtractionError('SPOOFED_FORMAT', 'The archive is not a Word document.');
  }
  const body = wordStoryText(
    documentXml,
    relationshipTargets(await readEntry(zip, 'word/_rels/document.xml.rels')),
  );
  const stories = async (kind: 'header' | 'footer') => {
    const lines: string[] = [];
    for (const path of storyPaths(zip, kind)) {
      const xml = await readEntry(zip, path);
      if (!xml) continue;
      const rels = await readEntry(zip, path.replace(/^word\//, 'word/_rels/') + '.rels');
      const story = wordStoryText(xml, relationshipTargets(rels));
      lines.push(...story.lines.filter(Boolean));
    }
    return lines;
  };
  // Headers usually carry the name and contact line, so they lead the text.
  const headers = await stories('header');
  const footers = await stories('footer');
  return {
    text: [...headers, '', ...body.lines, '', ...footers].join('\n'),
    metrics: { paragraphs: body.paragraphs, tables: body.tables },
  };
}

/** Paragraph, list, and table text of an OpenDocument `content.xml`. */
export function odtContentText(xml: string): {
  readonly lines: string[];
  readonly paragraphs: number;
} {
  const lines: string[] = [];
  let paragraphs = 0;
  let inBody = false;
  let paragraphDepth = 0;
  let paragraph: string[] = [];
  let listDepth = 0;
  let skipDepth = 0;
  let link: { url: string; parts: string[] } | null = null;
  let tableDepth = 0;
  const rows: string[][] = [];
  const cells: string[][] = [];

  const push = (value: string) => {
    if (skipDepth > 0 || paragraphDepth === 0) return;
    (link ? link.parts : paragraph).push(value);
  };

  for (const event of scanXml(xml)) {
    if (event.kind === 'text') {
      if (inBody) push(event.value);
      continue;
    }
    const name = event.name;
    if (event.kind === 'open') {
      if (name === 'office:text') inBody = true;
      if (!inBody) continue;
      if (name === 'office:annotation' || name === 'text:note') {
        if (!event.selfClosing) skipDepth += 1;
      } else if (name === 'text:p' || name === 'text:h') {
        if (event.selfClosing) {
          if (paragraphDepth === 0 && tableDepth === 0) lines.push('');
        } else {
          if (paragraphDepth === 0) paragraph = [];
          paragraphDepth += 1;
        }
      } else if (name === 'text:list-item' && !event.selfClosing) listDepth += 1;
      else if (name === 'text:s') {
        const count = Number.parseInt(event.attrs['text:c'] ?? '1', 10);
        push(' '.repeat(Math.min(Math.max(1, Number.isFinite(count) ? count : 1), 1000)));
      } else if (name === 'text:tab') push('\t');
      else if (name === 'text:line-break') push('\n');
      else if (name === 'text:a' && !event.selfClosing) {
        link = { url: event.attrs['xlink:href'] ?? '', parts: [] };
      } else if (name === 'table:table' && !event.selfClosing) tableDepth += 1;
      else if (name === 'table:table-row' && !event.selfClosing) rows.push([]);
      else if (name === 'table:table-cell' && !event.selfClosing) cells.push([]);
      continue;
    }
    if (name === 'office:text') inBody = false;
    if (!inBody) continue;
    if (name === 'office:annotation' || name === 'text:note')
      skipDepth = Math.max(0, skipDepth - 1);
    else if (name === 'text:a' && link) {
      const value = withLink(link.parts.join(''), link.url);
      link = null;
      push(value);
    } else if ((name === 'text:p' || name === 'text:h') && paragraphDepth > 0) {
      paragraphDepth -= 1;
      if (paragraphDepth > 0) continue;
      let value = paragraph.join('').trim();
      if (value && listDepth > 0 && !/^[•\-*]/.test(value)) value = `${LIST_BULLET}${value}`;
      if (tableDepth > 0) {
        if (value) cells[cells.length - 1]?.push(value);
      } else if (value) {
        paragraphs += 1;
        lines.push(value);
      } else {
        lines.push('');
      }
    } else if (name === 'text:list-item') listDepth = Math.max(0, listDepth - 1);
    else if (name === 'table:table-cell') {
      const cell = cells.pop();
      if (cell && cell.length > 0) rows[rows.length - 1]?.push(cell.join(' / '));
    } else if (name === 'table:table-row') {
      const row = rows.pop();
      if (row && row.length > 0) (cells[cells.length - 1] ?? lines).push(row.join('\t'));
    } else if (name === 'table:table') tableDepth = Math.max(0, tableDepth - 1);
  }
  return { lines, paragraphs };
}

export async function extractOdt(data: ArrayBuffer): Promise<{
  readonly text: string;
  readonly metrics: Record<string, number>;
}> {
  const zip = await openZip(data);
  const mimetype = (await readEntry(zip, 'mimetype'))?.trim();
  if (mimetype && mimetype !== 'application/vnd.oasis.opendocument.text') {
    throw new ExtractionError('SPOOFED_FORMAT', 'The archive is not an OpenDocument text file.');
  }
  const manifest = await readEntry(zip, 'META-INF/manifest.xml');
  if (manifest && /manifest:encryption-data/.test(manifest)) {
    throw new ExtractionError(
      'ENCRYPTED_DOCUMENT',
      'Password-protected OpenDocument files are not supported.',
    );
  }
  const content = await readEntry(zip, 'content.xml');
  if (!content) throw new ExtractionError('SPOOFED_FORMAT', 'The archive has no document content.');
  const { lines, paragraphs } = odtContentText(content);
  return { text: lines.join('\n'), metrics: { paragraphs } };
}
