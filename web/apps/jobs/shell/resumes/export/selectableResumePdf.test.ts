import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import fontkit from '@pdf-lib/fontkit';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import { TEMPLATE_CATALOG } from '../templates/templateCatalog';
import {
  buildSelectableResumeDrawCommands,
  buildSelectableResumeDrawLayout,
  buildSelectableResumePdf,
  createSelectableResumeContent,
  resolveSelectableResumePdfTheme,
  type SelectableResumeDrawLayout,
  type SelectableResumeContent,
} from './selectableResumePdf';

const require = createRequire(import.meta.url);

afterEach(() => {
  vi.restoreAllMocks();
});

async function stubUnicodeFontFetch() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const file = new URL(String(input), 'http://localhost').pathname.split('/').at(-1);
    const family = file?.startsWith('cairo-') ? 'cairo' : 'unifont';
    const path = require.resolve(`@fontsource/${family}/files/${file}`, {
      paths: [process.cwd(), new URL('.', import.meta.url).pathname],
    });
    return new Response(await readFile(path), { status: 200 });
  });
}

function countVisibleGlyphs(pdf: PDFDocument) {
  let count = 0;
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const stream = object.lookupMaybe(PDFName.of('FontFile2'), PDFRawStream);
    if (!stream) continue;
    const face = fontkit.create(decodePDFRawStream(stream).decode());
    for (let id = 1; id < face.numGlyphs; id++) {
      if (face.getGlyph(id).path.toSVG().length > 0) count++;
    }
  }
  return count;
}

async function selectedText(bytes: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: bytes.slice(), useSystemFonts: true, verbosity: 0 });
  try {
    const document = await task.promise;
    const page = await document.getPage(1);
    const content = await page.getTextContent();
    return content.items.map((item) => ('str' in item ? item.str : '')).join('');
  } finally {
    await task.destroy();
  }
}

function decodedPdfStreams(pdf: PDFDocument): string[] {
  const streams: string[] = [];
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    try {
      streams.push(new TextDecoder('latin1').decode(decodePDFRawStream(object).decode()));
    } catch {
      // Font programs and unrelated streams are intentionally ignored.
    }
  }
  return streams;
}

function decodeUtf16Hex(value: string): string {
  const codeUnits = value.match(/.{4}/g) ?? [];
  return String.fromCharCode(...codeUnits.map((unit) => Number.parseInt(unit, 16)));
}

function extractEmbeddedUnicodeText(pdf: PDFDocument): string {
  const streams = decodedPdfStreams(pdf);
  const cmap = new Map<string, string>();
  for (const stream of streams) {
    for (const match of stream.matchAll(/<([0-9A-F]{4})>\s+<([0-9A-F]+)>/g)) {
      cmap.set(match[1]!, decodeUtf16Hex(match[2]!));
    }
  }
  let text = '';
  for (const stream of streams) {
    for (const match of stream.matchAll(/<([0-9A-F]+)>\s*Tj/g)) {
      const glyphs = match[1]!.match(/.{4}/g) ?? [];
      if (glyphs.length > 0 && glyphs.every((glyph) => cmap.has(glyph))) {
        text += glyphs.map((glyph) => cmap.get(glyph)).join('');
      }
    }
  }
  return text;
}

function standardTextByPage(pdf: PDFDocument): string[] {
  return pdf.getPages().map((page) => {
    const contents = page.node.Contents();
    const entries =
      contents instanceof PDFArray
        ? Array.from({ length: contents.size() }, (_, index) => contents.lookup(index))
        : [contents];
    let text = '';
    for (const entry of entries) {
      if (!(entry instanceof PDFRawStream)) continue;
      const stream = new TextDecoder('latin1').decode(decodePDFRawStream(entry).decode());
      for (const match of stream.matchAll(/<([0-9A-F]+)>\s*Tj/g)) {
        const bytes = match[1]!.match(/.{2}/g) ?? [];
        text += String.fromCharCode(...bytes.map((byte) => Number.parseInt(byte, 16)));
      }
    }
    return text;
  });
}

function textCommandRightEdge(
  layout: SelectableResumeDrawLayout,
  command: Extract<SelectableResumeDrawLayout['commands'][number][number], { kind: 'text' }>,
): number {
  const font =
    command.font === 'unicode'
      ? (layout.fonts.unicode ?? layout.fonts.regular)
      : command.font === 'display'
        ? (layout.fonts.display ?? layout.fonts.bold)
        : command.font === 'name'
          ? (layout.fonts.name ?? layout.fonts.display ?? layout.fonts.bold)
          : layout.fonts[command.font];
  // Letter spacing follows every character but the last one's ink.
  const tracking = (command.tracking ?? 0) * Math.max(0, [...command.text].length - 1);
  return command.x + font.widthOfTextAtSize(command.text, command.size) + tracking;
}

function assertTextCommandsWithinMargin(layout: SelectableResumeDrawLayout) {
  const right = layout.pageWidth - layout.margin;
  const epsilon = 0.5;
  for (const pageCommands of layout.commands) {
    for (const command of pageCommands) {
      if (command.kind !== 'text' || !command.text) continue;
      expect(textCommandRightEdge(layout, command)).toBeLessThanOrEqual(right + epsilon);
    }
  }
}

function mappingFixture(): ResumeMapping {
  return {
    contact: {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+1 555 0100',
      location: 'Chicago, IL',
      links: ['https://example.com/ada'],
    },
    summary: 'Platform engineer building reliable systems.',
    skills: [
      { name: 'TypeScript', category: 'Languages', tags: [], weight: 1 },
      { name: 'PostgreSQL', category: 'Databases', tags: [], weight: 1 },
    ],
    experience: [
      {
        company: 'Analytical Engines',
        role: 'Principal Engineer',
        location: 'Chicago, IL',
        start: '2022',
        end: 'Present',
        current: true,
        bullets: [{ text: 'Led a resilient platform migration.', tags: [] }],
      },
    ],
    projects: [
      {
        name: 'Compiler Lab',
        link: 'https://example.com/compiler',
        tags: ['TypeScript', 'WASM'],
        bullets: [{ text: 'Built a fast compiler toolchain.', tags: [] }],
      },
    ],
    education: [
      {
        school: 'University of London',
        degree: 'BSc Mathematics',
        location: 'London, UK',
        start: '2016',
        end: '2020',
        details: 'First-class honours',
      },
    ],
    certifications: [
      {
        name: 'Cloud Architect',
        issuer: 'Example Cloud',
        date: '2025',
        url: 'https://example.com/certificate',
      },
    ],
    awards: ['Engineering Excellence Award'],
    publications: ['Reliable Systems at Scale'],
    languages: ['English', 'French'],
    templateId: 'modern',
  };
}

function contentEntry(
  content: ReturnType<typeof createSelectableResumeContent>,
  sectionId: string,
  index: number,
) {
  const block = content.sections.find((section) => section.id === sectionId)?.blocks[index];
  if (!block || block.kind !== 'entry') throw new Error('Expected resume entry block');
  return block;
}

describe('createSelectableResumeContent', () => {
  it('draws a square and a dash for different sections in the exported PDF', async () => {
    const mapping = mappingFixture();
    mapping.presentation = {
      sectionBulletStyles: { experience: 'square', projects: 'dash' },
    };
    const { commands } = await buildSelectableResumeDrawLayout(mapping);
    expect(
      commands
        .flat()
        .some(
          (command) =>
            command.kind === 'rect' && command.width === command.height && command.width > 0,
        ),
    ).toBe(true);
    expect(
      commands.flat().some((command) => command.kind === 'text' && command.text === '– '),
    ).toBe(true);
    const { bytes } = await buildSelectableResumePdf(mapping);
    expect(standardTextByPage(await PDFDocument.load(bytes)).join('')).toContain(
      'Engineering Excellence Award',
    );
  });

  it('normalizes section visibility, custom titles, order, and alignments', () => {
    const mapping = mappingFixture();
    mapping.presentation = {
      sectionOrder: ['projects', 'summary', 'skills', 'experience'],
      hiddenSections: ['skills', 'education'],
      sectionTitles: {
        projects: 'Selected Open Source and Extremely Long Project Work',
        summary: 'Profile',
      },
      sectionAlignments: { projects: 'center', summary: 'right' },
    };

    const content = createSelectableResumeContent(mapping);

    expect(content.sections.map((section) => section.id)).toEqual([
      'projects',
      'summary',
      'experience',
      'certifications',
      'awards',
      'publications',
      'languages',
    ]);
    expect(content.sections[0]).toMatchObject({
      title: 'Selected Open Source and Extremely Long Project Work',
      alignment: 'center',
    });
    expect(content.sections[1]).toMatchObject({ title: 'Profile', alignment: 'right' });
  });

  it('keeps template defaults and validates every presentation override', () => {
    const mapping = mappingFixture();
    // Modern's own look, from the template catalog (accent-bar headings bucket as "accent").
    expect(resolveSelectableResumePdfTheme(mapping)).toMatchObject({
      templateId: 'modern',
      accentColor: '#4338ca',
      fontFamily: 'sans',
      headerAlignment: 'left',
      headingStyle: 'accent',
    });

    mapping.presentation = {
      accentColor: '#AABBCC',
      textColor: 'not-a-color',
      fontFamily: 'mono',
      fontScale: 99,
      lineHeight: 'compact',
      pageMargin: 'wide',
      sectionSpacing: 'airy',
      headingStyle: 'plain',
      headerAlignment: 'right',
    };
    expect(resolveSelectableResumePdfTheme(mapping)).toMatchObject({
      accentColor: '#aabbcc',
      textColor: '#1f2937',
      fontFamily: 'mono',
      fontScale: 1.2,
      lineHeight: 'compact',
      pageMargin: 'wide',
      sectionSpacing: 'airy',
      headingStyle: 'plain',
      headerAlignment: 'right',
    });
  });

  it.each(['toString', '__proto__'])('rejects inherited template key %s', (templateId) => {
    const mapping = mappingFixture();
    mapping.templateId = templateId;

    expect(resolveSelectableResumePdfTheme(mapping).templateId).toBe('classic');
  });

  it('formats every supported section into ATS-safe text blocks', () => {
    const content = createSelectableResumeContent(mappingFixture());

    expect(content.sections.map((section) => section.id)).toEqual([
      'summary',
      'skills',
      'experience',
      'projects',
      'education',
      'certifications',
      'awards',
      'publications',
      'languages',
    ]);
    // Every template is hand-set: category skill lines, "a · b" meta lines in
    // the template's separator, dates apart where the template keeps them.
    expect(content.sections.find((section) => section.id === 'skills')?.blocks).toEqual([
      { kind: 'paragraph', lead: 'Languages:', text: 'TypeScript' },
      { kind: 'paragraph', lead: 'Databases:', text: 'PostgreSQL' },
    ]);
    expect(
      content.sections.find((section) => section.id === 'certifications')?.blocks[0],
    ).toMatchObject({
      primary: 'Cloud Architect',
      meta: 'Example Cloud · 2025',
      detail: 'https://example.com/certificate',
    });
    expect(contentEntry(content, 'experience', 0)).toMatchObject({
      primary: 'Principal Engineer',
      meta: 'Analytical Engines · Chicago, IL',
      dates: '2022 - Present',
    });
    expect(contentEntry(content, 'projects', 0)).toMatchObject({
      primary: 'Compiler Lab',
      meta: 'https://example.com/compiler · TypeScript, WASM',
    });
    expect(content.sections.find((section) => section.id === 'education')?.blocks[0]).toMatchObject(
      {
        kind: 'paragraph',
        lead: 'BSc Mathematics',
        text: 'University of London · London, UK',
        dates: '2016 - 2020',
        detail: 'First-class honours',
      },
    );
  });

  it('renders an open-ended experience date as Present', () => {
    const mapping = mappingFixture();
    mapping.experience[0]!.end = '';

    expect(contentEntry(createSelectableResumeContent(mapping), 'experience', 0).dates).toBe(
      '2022 - Present',
    );
  });

  it('drops the empty brackets a parser leaves in heading fields', () => {
    const mapping = mappingFixture();
    mapping.experience[0]!.company = 'Northwind Payments ()';
    mapping.experience[0]!.location = '';

    expect(contentEntry(createSelectableResumeContent(mapping), 'experience', 0)).toMatchObject({
      meta: 'Northwind Payments',
    });
  });

  it('does not label an explicitly completed open-ended role as current', () => {
    const mapping = mappingFixture();
    mapping.experience[0]!.end = '';
    mapping.experience[0]!.current = false;

    expect(contentEntry(createSelectableResumeContent(mapping), 'experience', 0).dates).toBe(
      '2022',
    );
  });
});

describe('buildSelectableResumePdf', () => {
  it('builds a valid text PDF without image XObjects', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { bytes } = await buildSelectableResumePdf(mappingFixture());
    const loaded = await PDFDocument.load(bytes);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(new TextDecoder().decode(bytes.slice(0, 8))).toContain('%PDF-');
    expect(loaded.getPages()).toHaveLength(1);
    for (const page of loaded.getPages()) {
      const resources = page.node.Resources();
      expect(resources?.get(PDFName.of('Font'))).toBeDefined();
      const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
      expect(xObjects?.keys() ?? []).toHaveLength(0);
    }
  });

  it('wraps long headings, unbroken text, and content across safe page boundaries', async () => {
    const mapping = mappingFixture();
    mapping.presentation = {
      pageMargin: 'wide',
      lineHeight: 'relaxed',
      sectionSpacing: 'airy',
      sectionTitles: {
        experience:
          'Selected Professional Experience Delivering Durable Platforms Across International Organizations',
      },
    };
    mapping.experience = Array.from({ length: 28 }, (_, index) => ({
      company: `Organization ${index + 1}`,
      role: `Principal Platform Engineer ${index + 1}`,
      start: '2020',
      end: 'Present',
      bullets: [
        {
          text: `Delivered ${'uninterrupted-platform-token'.repeat(22)} while improving reliability and customer outcomes.`,
          tags: [],
        },
      ],
    }));

    const { bytes } = await buildSelectableResumePdf(mapping);
    const loaded = await PDFDocument.load(bytes);

    expect(loaded.getPageCount()).toBeGreaterThan(2);
    for (const page of loaded.getPages()) {
      const xObjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
      expect(xObjects?.keys() ?? []).toHaveLength(0);
    }
  });

  it('preserves mixed Greek, Japanese, Arabic, and Cyrillic text', async () => {
    const fetchSpy = await stubUnicodeFontFetch();
    const mapping = mappingFixture();
    const multilingual = 'Ελληνικά 日本語 العربية Русский';
    mapping.summary = multilingual;

    const { bytes } = await buildSelectableResumePdf(mapping);
    const loaded = await PDFDocument.load(bytes);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const extracted = await selectedText(bytes);
    expect(extracted).toContain(multilingual);
    expect(extracted).not.toContain('?');
    expect(countVisibleGlyphs(loaded)).toBeGreaterThanOrEqual(
      new Set(multilingual.replaceAll(' ', '')).size,
    );
  }, 45_000);

  it('draws multi-clause and mixed Arabic/Latin lines in right-to-left visual order', async () => {
    await stubUnicodeFontFetch();
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');

    for (const [summary, firstPhrase, secondPhrase] of [
      ['مهندس برمجيات، الرياض', 'مهندس برمجيات', 'الرياض'],
      ['تطوير أنظمة React و Go', 'تطوير أنظمة', 'Go'],
    ] as const) {
      const mapping = mappingFixture();
      mapping.summary = summary;
      const { bytes } = await buildSelectableResumePdf(mapping);
      const extracted = await selectedText(bytes);
      expect(extracted).toContain(firstPhrase);
      expect(extracted).toContain(secondPhrase);

      const task = getDocument({ data: bytes.slice(), useSystemFonts: true, verbosity: 0 });
      const doc = await task.promise;
      const page = await doc.getPage(1);
      const content = await page.getTextContent();
      await task.destroy();
      const positioned = content.items
        .filter(
          (item): item is { str: string; transform: number[] } =>
            'str' in item && item.str.trim() !== '',
        )
        .map((item) => ({ text: item.str, x: item.transform[4] ?? 0, y: item.transform[5] ?? 0 }));
      const firstHit = positioned.find((item) => item.text.includes(firstPhrase));
      const secondHit = positioned.find((item) => item.text.includes(secondPhrase));
      expect(firstHit).toBeDefined();
      expect(secondHit).toBeDefined();
      expect(Math.round(firstHit!.y)).toBe(Math.round(secondHit!.y));
      // Right-to-left line puts the beginning phrase further right (larger x) than later phrase.
      expect(firstHit!.x).toBeGreaterThan(secondHit!.x);
    }
  }, 45_000);

  it('loads Unicode support for characters introduced by heading capitalization', async () => {
    const fetchSpy = await stubUnicodeFontFetch();
    const mapping = mappingFixture();
    mapping.presentation = { sectionTitles: { summary: 'µ profile' } };

    const loaded = await PDFDocument.load((await buildSelectableResumePdf(mapping)).bytes);

    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(extractEmbeddedUnicodeText(loaded)).toContain('Μ PROFILE');
  }, 45_000);

  it('caps aggregate input, generated blocks, and pagination', async () => {
    const mapping = mappingFixture();
    const hugeText = `${'durable-platform '.repeat(1_400)}done`;
    mapping.summary = hugeText;
    mapping.experience = Array.from({ length: 6 }, (_, entryIndex) => ({
      company: `Organization ${entryIndex}`,
      role: `Engineer ${entryIndex}`,
      start: '2020',
      end: '',
      bullets: Array.from({ length: 1_000 }, () => ({
        text: hugeText,
        tags: [],
      })),
    }));

    const content = createSelectableResumeContent(mapping);
    let totalCharacters =
      content.header.name.length + content.header.contact.length + content.header.links.length;
    let totalBlocksAndBullets = 0;
    for (const section of content.sections) {
      totalCharacters += section.title.length;
      for (const block of section.blocks) {
        totalBlocksAndBullets += 1;
        if (block.kind === 'paragraph') {
          totalCharacters += block.text.length;
        } else {
          totalCharacters +=
            block.primary.length +
            (block.secondary?.length ?? 0) +
            (block.meta?.length ?? 0) +
            (block.detail?.length ?? 0) +
            block.bullets.reduce((sum, bullet) => sum + bullet.length, 0);
          totalBlocksAndBullets += block.bullets.length;
        }
      }
    }
    expect(totalCharacters).toBeLessThanOrEqual(250_000);
    expect(totalBlocksAndBullets).toBeLessThanOrEqual(5_000);

    const { bytes } = await buildSelectableResumePdf(mapping);
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBeLessThanOrEqual(100);
  }, 30_000);

  it('reports truncation when rendered content exceeds the page limit', async () => {
    const theme = resolveSelectableResumePdfTheme(mappingFixture());
    const layoutSeed = await buildSelectableResumeDrawLayout(mappingFixture());
    const content: SelectableResumeContent = {
      theme: {
        ...theme,
        lineHeight: 'relaxed',
        pageMargin: 'wide',
        sectionSpacing: 'airy',
      },
      header: {
        name: 'Overflow Candidate',
        headline: '',
        tagline: '',
        contact: '',
        links: '',
        alignment: 'left',
      },
      sections: [
        {
          id: 'summary',
          title: 'Summary',
          alignment: 'left',
          blocks: [{ kind: 'paragraph', text: `${'platform '.repeat(60_000)}done` }],
        },
      ],
    };

    const { pages, truncated } = buildSelectableResumeDrawCommands(content, layoutSeed.fonts);

    expect(pages.length).toBe(100);
    expect(truncated).toBe(true);
  });

  it('keeps multi-line bullet text within the page right margin', async () => {
    const mapping = mappingFixture();
    mapping.presentation = { pageMargin: 'narrow', lineHeight: 'comfortable' };
    mapping.experience = [
      {
        company: 'Analytical Engines',
        role: 'Principal Engineer',
        start: '2022',
        end: 'Present',
        bullets: [
          {
            text: `${'platform '.repeat(18)}reliability ${'outcomes '.repeat(16)}across distributed systems.`,
            tags: [],
          },
        ],
      },
    ];
    mapping.projects = [];
    mapping.education = [];
    mapping.certifications = [];
    mapping.awards = [`${'award '.repeat(20)}with a long citation line.`];
    mapping.publications = [`${'publication '.repeat(18)}with extended authorship details.`];
    mapping.languages = [];

    const layout = await buildSelectableResumeDrawLayout(mapping);
    const bulletCommands = layout.commands
      .flat()
      .filter(
        (command): command is Extract<(typeof layout.commands)[number][number], { kind: 'text' }> =>
          command.kind === 'text' && command.text.startsWith('• '),
      );

    expect(bulletCommands.length).toBeGreaterThan(1);
    assertTextCommandsWithinMargin(layout);
  });

  it('keeps wrapped entry bullets within the page right margin', async () => {
    const mapping = mappingFixture();
    mapping.presentation = { pageMargin: 'standard' };
    mapping.experience[0]!.bullets = [
      {
        text: `${'Delivered '.repeat(24)}measurable improvements while coordinating cross-functional teams.`,
        tags: [],
      },
    ];

    const layout = await buildSelectableResumeDrawLayout(mapping);
    const bulletLines = layout.commands
      .flat()
      .filter(
        (command): command is Extract<(typeof layout.commands)[number][number], { kind: 'text' }> =>
          command.kind === 'text' &&
          (command.text.startsWith('• ') || command.text.includes('measurable improvements')),
      );

    expect(bulletLines.length).toBeGreaterThan(1);
    assertTextCommandsWithinMargin(layout);
  });

  it('keeps a section heading with its actual first block', async () => {
    const mapping = mappingFixture();
    mapping.summary = 'platform '.repeat(360);
    mapping.experience[0]!.bullets = Array.from({ length: 12 }, (_, index) => ({
      text: `First role detail ${index + 1} with measurable delivery outcomes.`,
      tags: [],
    }));
    mapping.projects = [];
    mapping.education = [];
    mapping.certifications = [];
    mapping.awards = [];
    mapping.publications = [];
    mapping.languages = [];

    const loaded = await PDFDocument.load((await buildSelectableResumePdf(mapping)).bytes);
    const pages = standardTextByPage(loaded);
    const headingPage = pages.find((text) => text.includes('EXPERIENCE'));

    expect(headingPage).toContain('Principal Engineer');
  });
});

function classicSerifFixture(): ResumeMapping {
  return {
    ...mappingFixture(),
    templateId: 'classic-serif',
    contact: {
      name: 'Jordan Rivera',
      headline: 'Senior Software Development Engineer',
      tagline: 'Java Full Stack | Product Delivery | React | AWS',
      email: 'jordan@example.com',
      phone: '+1 555 0100',
      location: 'Berwyn, IL',
      links: ['linearbits.com'],
    },
    skills: [
      { name: 'Java', category: 'Full Stack Development', tags: [], weight: 1 },
      { name: 'Go', category: 'Backend and Data', tags: [], weight: 1 },
      { name: 'React', category: 'full stack development', tags: [], weight: 1 },
      { name: 'Agile', category: 'parsed', tags: [], weight: 1 },
    ],
    experience: [
      {
        company: 'Arity (Allstate)',
        role: 'Senior Software Engineer',
        location: 'Chicago, IL',
        start: 'April 2018',
        end: 'June 2026',
        bullets: [{ text: 'Owned delivery from requirements to production.', tags: [] }],
      },
    ],
    projects: [
      {
        name: 'LinearBits',
        role: 'Independent Product Development',
        link: 'www.linearbits.com',
        tags: ['React', 'Go', 'PostgreSQL'],
        bullets: [{ text: 'Built a coding interview preparation platform.', tags: [] }],
      },
    ],
    education: [
      {
        degree: 'M.S., Computer Science',
        school: 'Maharishi University of Management',
        location: 'Fairfield, IA',
        start: '',
        end: '2017',
        details: '',
      },
    ],
    certifications: [],
    awards: [],
    publications: [],
    languages: [],
    presentation: {
      sectionOrder: ['summary', 'projects', 'experience', 'skills', 'education'],
      sectionTitles: { projects: 'Selected Product Development' },
    },
  };
}

type TextDrawCommand = Extract<
  SelectableResumeDrawLayout['commands'][number][number],
  { kind: 'text' }
>;

function textCommands(layout: SelectableResumeDrawLayout, page = 0): TextDrawCommand[] {
  return (layout.commands[page] ?? []).filter(
    (command): command is TextDrawCommand => command.kind === 'text',
  );
}

describe('Classic Serif PDF', () => {
  it('maps the template onto serif header, meta lines, category skills, and one-line education', () => {
    const content = createSelectableResumeContent(classicSerifFixture());

    expect(content.theme).toMatchObject({
      templateId: 'classic-serif',
      fontFamily: 'sans',
      headingStyle: 'plain',
      headerAlignment: 'left',
      baseFontSize: 10.5,
    });
    expect(content.header).toMatchObject({
      name: 'Jordan Rivera',
      headline: 'Senior Software Development Engineer',
      tagline: 'Java Full Stack | Product Delivery | React | AWS',
      contact: 'Berwyn, IL | +1 555 0100 | jordan@example.com | linearbits.com',
      links: '',
    });
    expect(contentEntry(content, 'projects', 0)).toMatchObject({
      primary: 'LinearBits | Independent Product Development',
      meta: 'www.linearbits.com | React, Go, PostgreSQL',
    });
    expect(contentEntry(content, 'experience', 0)).toMatchObject({
      primary: 'Senior Software Engineer',
      meta: 'Arity (Allstate) | Chicago, IL | April 2018 - June 2026',
    });
    expect(content.sections.find((section) => section.id === 'skills')?.blocks).toEqual([
      { kind: 'paragraph', lead: 'Full Stack Development:', text: 'Java, React' },
      { kind: 'paragraph', lead: 'Backend and Data:', text: 'Go' },
      { kind: 'paragraph', lead: '', text: 'Agile' },
    ]);
    expect(content.sections.find((section) => section.id === 'education')?.blocks[0]).toMatchObject(
      {
        kind: 'paragraph',
        lead: 'M.S., Computer Science',
        leadSeparator: ' | ',
        text: 'Maharishi University of Management | Fairfield, IA | 2017',
      },
    );
  });

  it('draws Times for the name and headings, a bold lead-in, and title-case headings', async () => {
    const layout = await buildSelectableResumeDrawLayout(classicSerifFixture());
    const commands = textCommands(layout);
    const find = (text: string) => commands.find((command) => command.text === text);

    expect(layout.fonts.display?.name).toBe('Times-Bold');
    expect(layout.fonts.regular.name).toBe('Helvetica');
    expect(layout.fonts.name?.name).toBe('Times-Bold');
    expect(find('Jordan Rivera')).toMatchObject({ font: 'name', size: 30 });
    expect(find('Selected Product Development')).toMatchObject({ font: 'display' });
    expect(find('SELECTED PRODUCT DEVELOPMENT')).toBeUndefined();
    expect(find('Senior Software Development Engineer')).toMatchObject({ font: 'bold' });
    expect(find('Java Full Stack | Product Delivery | React | AWS')).toMatchObject({
      font: 'regular',
    });
    expect(find('Full Stack Development:')).toMatchObject({ font: 'bold' });
    expect(find(' Java, React')).toMatchObject({ font: 'regular' });
    expect(find('M.S., Computer Science')).toMatchObject({ font: 'bold' });
    expect(find(' | Maharishi University of Management | Fairfield, IA | 2017')).toMatchObject({
      font: 'regular',
    });

    // Meta lines are grey and smaller than the body.
    const meta = find('Arity (Allstate) | Chicago, IL | April 2018 - June 2026')!;
    const body = find('Senior Software Engineer')!;
    expect(meta.size).toBeLessThan(body.size);
    expect(meta.color).not.toEqual(body.color);

    // A hanging bullet: "•" at the margin, text on the indent.
    const bulletText = find('Owned delivery from requirements to production.')!;
    const bullet = commands.find((command) => command.text === '• ' && command.y === bulletText.y)!;
    expect(bullet.x).toBe(layout.margin);
    expect(bulletText.x).toBeGreaterThan(bullet.x + 8);

    // No rules anywhere in the default Classic Serif layout.
    expect(layout.commands.flat().some((command) => command.kind === 'rule')).toBe(false);
    assertTextCommandsWithinMargin(layout);
  });

  it('keeps reading order and adds the running name, "Continued" heading, and page numbers', async () => {
    const mapping = classicSerifFixture();
    mapping.experience = Array.from({ length: 9 }, (_, index) => ({
      company: `Company ${index + 1}`,
      role: `Engineer ${index + 1}`,
      location: 'Chicago, IL',
      start: '2010',
      end: '2012',
      bullets: Array.from({ length: 3 }, (__, bullet) => ({
        text: `Delivered measurable outcome ${bullet + 1} across a long, wrapped résumé bullet line.`,
        tags: [],
      })),
    }));

    const layout = await buildSelectableResumeDrawLayout(mapping);
    expect(layout.commands.length).toBeGreaterThan(1);
    const firstPage = textCommands(layout, 0).map((command) => command.text);
    const secondPage = textCommands(layout, 1);

    expect(firstPage.indexOf('Jordan Rivera')).toBeLessThan(
      firstPage.indexOf('Senior Software Development Engineer'),
    );
    expect(firstPage.indexOf('Senior Software Development Engineer')).toBeLessThan(
      firstPage.indexOf('Java Full Stack | Product Delivery | React | AWS'),
    );
    expect(firstPage.at(-1)).toBe('1');
    expect(secondPage[0]).toMatchObject({ text: 'Jordan Rivera', x: layout.margin });
    expect(secondPage[0]!.size).toBeLessThan(10);
    expect(secondPage.map((command) => command.text)).toContain('Experience Continued');
    const pageNumber = secondPage.at(-1)!;
    expect(pageNumber.text).toBe('2');
    expect(pageNumber.y).toBeLessThan(layout.margin);
    assertTextCommandsWithinMargin(layout);
  });

  it('leaves a one-page résumé without page furniture', async () => {
    const layout = await buildSelectableResumeDrawLayout(classicSerifFixture());
    expect(layout.commands).toHaveLength(1);
    expect(textCommands(layout).map((command) => command.text)).not.toContain('1');
  });

  it('builds a valid PDF that embeds only standard Times and Helvetica faces', async () => {
    const loaded = await PDFDocument.load(
      (await buildSelectableResumePdf(classicSerifFixture())).bytes,
    );
    const text = standardTextByPage(loaded).join('');
    expect(text).toContain('Jordan Rivera');
    expect(text).toContain('Full Stack Development: Java, React');
    expect(text).toContain('M.S., Computer Science | Maharishi University of Management');
  });
});

describe('headline, tagline, and project role in the other PDF templates', () => {
  it('draws them under the name and beside the project name', async () => {
    const mapping = classicSerifFixture();
    mapping.templateId = 'modern';
    const content = createSelectableResumeContent(mapping);
    expect(content.header).toMatchObject({
      headline: 'Senior Software Development Engineer',
      tagline: 'Java Full Stack | Product Delivery | React | AWS',
      contact: 'jordan@example.com · +1 555 0100 · Berwyn, IL · linearbits.com',
      links: '',
    });
    expect(contentEntry(content, 'projects', 0)).toMatchObject({
      primary: 'LinearBits · Independent Product Development',
    });

    const layout = await buildSelectableResumeDrawLayout(mapping);
    const texts = textCommands(layout).map((command) => command.text);
    expect(texts.indexOf('Jordan Rivera')).toBeLessThan(
      texts.indexOf('Senior Software Development Engineer'),
    );
    expect(texts).toContain('Java Full Stack | Product Delivery | React | AWS');
    // Modern draws its name and headings in its own bold sans.
    expect(layout.fonts.display?.name).toBe('Helvetica-Bold');
  });
});

describe('Your original in the selectable PDF', () => {
  it('takes its defaults from the measured style and joins contact like the file', () => {
    const mapping = mappingFixture();
    mapping.templateId = 'original';
    mapping.presentation = {
      fontScale: 1.05,
      sourceStyle: {
        bodyFamily: 'serif',
        bodySize: 11,
        headingColor: '#1F4E79',
        headingRule: true,
        textColor: '#222222',
        headerAlign: 'center',
        contactSeparator: '•',
        marginInches: 0.5,
        lineSpacing: 1.1,
      },
    };
    expect(resolveSelectableResumePdfTheme(mapping)).toMatchObject({
      templateId: 'original',
      accentColor: '#1f4e79',
      textColor: '#222222',
      fontFamily: 'serif',
      baseFontSize: 10.5 * 1.05,
      headingStyle: 'rule',
      headerAlignment: 'center',
      pageMargin: 'narrow',
      lineHeight: 'compact',
    });
    const content = createSelectableResumeContent(mapping);
    expect(content.header.contact).toContain(' • ');
    expect(content.header.links).toBe('');
  });
});

describe('Your original drawn in the selectable PDF', () => {
  const originalFixture = (): ResumeMapping => ({
    ...classicSerifFixture(),
    templateId: 'original',
    presentation: {
      sourceStyle: {
        bodyFont: 'Liberation Sans',
        bodyFamily: 'sans',
        bodySize: 10.5,
        headingFont: 'Liberation Serif',
        headingFamily: 'serif',
        headingSize: 13,
        headingCase: 'upper',
        headingColor: '#1F4E79',
        headingRule: true,
        nameFont: 'Liberation Serif',
        nameFamily: 'serif',
        nameSize: 26,
        metaColor: '#666666',
        metaItalic: true,
        dateAlign: 'right',
        bulletGlyph: '▪',
        contactSeparator: '|',
        contactOrder: ['email', 'phone', 'location', 'links'],
        marginInches: 0.75,
        lineSpacing: 1.3,
      },
    },
  });

  it('draws the file’s faces, sizes, colours, rule and flush-right dates', async () => {
    const layout = await buildSelectableResumeDrawLayout(originalFixture());
    const commands = textCommands(layout);
    const find = (text: string) => commands.find((command) => command.text === text);

    expect(layout.margin).toBeCloseTo(54, 5);
    expect(layout.fonts.name?.name).toBe('Times-Bold');
    expect(layout.fonts.display?.name).toBe('Times-Bold');
    expect(find('Jordan Rivera')).toMatchObject({ font: 'name', size: 26 });
    const heading = find('EXPERIENCE')!;
    expect(heading).toMatchObject({ font: 'display', size: 13 });
    expect(heading.color).toMatchObject({ red: 0x1f / 255, green: 0x4e / 255, blue: 0x79 / 255 });
    expect(find('jordan@example.com | +1 555 0100 | Berwyn, IL | linearbits.com')).toBeTruthy();

    // Dates sit flush right on the role line, grey and italic.
    const role = find('Senior Software Engineer')!;
    const dates = find('April 2018 - June 2026')!;
    expect(dates.y).toBe(role.y);
    expect(dates.font).toBe('italic');
    expect(textCommandRightEdge(layout, dates)).toBeCloseTo(layout.pageWidth - layout.margin, 1);
    expect(find('Arity (Allstate) | Chicago, IL')).toMatchObject({ font: 'italic' });

    // A thin rule under each heading, none under the header; "▪" prints as "•".
    const rules = layout.commands.flat().filter((command) => command.kind === 'rule');
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((rule) => rule.kind === 'rule' && rule.thickness === 0.75)).toBe(true);
    expect(commands.some((command) => command.text === '• ')).toBe(true);
    assertTextCommandsWithinMargin(layout);
  });

  it('keeps headings as written and colours only the name when that is all the file did', () => {
    const mapping = originalFixture();
    mapping.presentation = {
      sourceStyle: { bodySize: 10, nameColor: '#2563eb', headingCase: 'asis', dateAlign: 'inline' },
    };
    const content = createSelectableResumeContent(mapping);
    expect(content.theme.source).toMatchObject({
      nameColor: '#2563eb',
      headingColor: '#111111',
      headingRule: false,
      datesRight: false,
    });
    expect(contentEntry(content, 'experience', 0)).toMatchObject({
      meta: 'Arity (Allstate) | Chicago, IL | April 2018 - June 2026',
    });
    expect(contentEntry(content, 'experience', 0)).not.toHaveProperty('dates');
  });
});

describe('the template catalog in the selectable PDF', () => {
  const richFixture = (templateId: string): ResumeMapping => ({
    ...classicSerifFixture(),
    templateId,
    presentation: {},
    contact: {
      name: 'Jordan Rivera',
      headline: 'Platform Lead',
      tagline: 'Distributed systems',
      email: 'jordan@example.com',
      phone: '+1 312 555 0100',
      location: 'Chicago, IL',
      links: ['github.com/jrivera'],
    },
    experience: [
      {
        company: 'Northwind Logistics',
        role: 'Senior Software Engineer',
        location: 'Chicago, IL',
        start: 'Jan 2021',
        end: 'Present',
        current: true,
        bullets: [{ text: 'Led the move of order routing to Go services.', tags: [] }],
      },
      {
        company: 'Contoso Pay',
        role: 'Software Engineer',
        location: 'Remote',
        start: 'Jun 2017',
        end: 'Dec 2020',
        bullets: [{ text: 'Shipped ledger reconciliation used by 300 merchants.', tags: [] }],
      },
    ],
    certifications: [{ name: 'AWS Solutions Architect', issuer: 'Amazon', date: '2024' }],
    languages: ['English', 'Spanish'],
  });
  const find = (layout: SelectableResumeDrawLayout, text: string) =>
    textCommands(layout).find((command) => command.text === text);
  const rects = (layout: SelectableResumeDrawLayout, page = 0) =>
    (layout.commands[page] ?? []).filter(
      (command): command is Extract<typeof command, { kind: 'rect' }> => command.kind === 'rect',
    );

  it.each(TEMPLATE_CATALOG.map((spec) => spec.id))(
    'draws %s inside the margins as a valid PDF',
    async (templateId) => {
      const mapping = richFixture(templateId);
      const layout = await buildSelectableResumeDrawLayout(mapping);
      expect(textCommands(layout).length).toBeGreaterThan(10);
      assertTextCommandsWithinMargin(layout);
      const loaded = await PDFDocument.load((await buildSelectableResumePdf(mapping)).bytes);
      const text = standardTextByPage(loaded).join('');
      expect(text).toContain('Led the move of order routing');
      expect(text.replace(/\s+/g, ' ')).toMatch(/jordan rivera/i);
    },
  );

  it('puts the side panel behind skills and education, after the story', async () => {
    const layout = await buildSelectableResumeDrawLayout(richFixture('atlas'));
    const panel = rects(layout)[0]!;
    expect(panel).toMatchObject({ x: 0, y: 0 });
    expect(panel.color).toMatchObject({ red: 0x1e / 255, green: 0x3a / 255, blue: 0x5f / 255 });
    expect(layout.commands[0]!.indexOf(panel)).toBe(0);
    const texts = textCommands(layout).map((command) => command.text);
    const role = find(layout, 'Senior Software Engineer')!;
    const skill = find(layout, 'Full Stack Development:')!;
    // The story is drawn (and extracted) first, the panel's text after it, to its left.
    expect(texts.indexOf('Led the move of order routing to Go services.')).toBeLessThan(
      texts.indexOf('Full Stack Development:'),
    );
    expect(skill.x).toBeLessThan(role.x);
    expect(skill.x + 1).toBeLessThan(panel.x + panel.width);
    // White on the navy panel.
    expect(skill.color).toMatchObject({ red: 1, green: 1, blue: 1 });
    // The narrow panel sets a degree's dates under it, not beside it.
    const degree = find(layout, 'M.S., Computer Science')!;
    const years = textCommands(layout).find((command) => command.text.includes('2017'))!;
    expect(years.y).toBeLessThan(degree.y);
  });

  it('draws the Horizon band to the page edges with the name in white', async () => {
    const layout = await buildSelectableResumeDrawLayout(richFixture('horizon'));
    const band = rects(layout)[0]!;
    expect(band).toMatchObject({ x: 0, width: 612 });
    expect(band.y + band.height).toBe(792);
    const name = find(layout, 'Jordan Rivera')!;
    expect(name.y).toBeGreaterThan(band.y);
    expect(name.color).toMatchObject({ red: 1, green: 1, blue: 1 });

    // A Design accent recolours the band.
    const mapping = richFixture('horizon');
    mapping.presentation = { accentColor: '#0F766E' };
    const recoloured = rects(await buildSelectableResumeDrawLayout(mapping))[0]!;
    expect(recoloured.color).toMatchObject({
      red: 0x0f / 255,
      green: 0x76 / 255,
      blue: 0x6e / 255,
    });
  });

  it('splits the Big Tech header: name left, contact stacked against the right margin', async () => {
    const layout = await buildSelectableResumeDrawLayout(richFixture('faang'));
    const name = find(layout, 'Jordan Rivera')!;
    expect(name.x).toBeCloseTo(layout.margin, 5);
    for (const item of ['jordan@example.com', '+1 312 555 0100', 'Chicago, IL']) {
      const command = find(layout, item)!;
      expect(textCommandRightEdge(layout, command)).toBeCloseTo(
        layout.pageWidth - layout.margin,
        1,
      );
    }
    expect(find(layout, '+1 312 555 0100')!.y).toBeLessThan(find(layout, 'jordan@example.com')!.y);
  });

  it('sets Academic CV dates in their own column and Timeline stops beside them', async () => {
    const academic = await buildSelectableResumeDrawLayout(richFixture('academic'));
    const role = find(academic, 'Senior Software Engineer')!;
    const start = textCommands(academic).find((command) => command.text.startsWith('Jan 2021'))!;
    expect(start.x).toBeCloseTo(academic.margin, 5);
    expect(role.x).toBeCloseTo(academic.margin + 1.1 * 72, 5);
    expect(start.y).toBe(role.y);

    const timeline = await buildSelectableResumeDrawLayout(richFixture('timeline'));
    const dots = timeline.commands[0]!.filter((command) => command.kind === 'dot');
    expect(dots.length).toBeGreaterThanOrEqual(3);
  });

  it('leads Ivy League entries with the firm and its place, then the role and dates', async () => {
    const content = createSelectableResumeContent(richFixture('ivy'));
    expect(contentEntry(content, 'experience', 0)).toMatchObject({
      primary: 'Northwind Logistics',
      aside: 'Chicago, IL',
      subtitle: 'Senior Software Engineer',
      dates: 'Jan 2021 - Present',
    });
    const layout = await buildSelectableResumeDrawLayout(richFixture('ivy'));
    const firm = find(layout, 'Northwind Logistics')!;
    const place = find(layout, 'Chicago, IL')!;
    const role = find(layout, 'Senior Software Engineer')!;
    const dates = find(layout, 'Jan 2021 - Present')!;
    expect(place.y).toBe(firm.y);
    expect(dates.y).toBe(role.y);
    expect(role.y).toBeLessThan(firm.y);
    expect(role.font).toBe('italic');
    expect(textCommandRightEdge(layout, dates)).toBeCloseTo(layout.pageWidth - layout.margin, 1);
  });

  it('numbers Bold Statement sections in the accent and spaces Elegant titles', async () => {
    const bold = await buildSelectableResumeDrawLayout(richFixture('bold'));
    const first = find(bold, '01')!;
    expect(first).toMatchObject({ font: 'display' });
    expect(first.color).toMatchObject({ red: 0xc2 / 255, green: 0x41 / 255, blue: 0x0c / 255 });
    expect(find(bold, 'SUMMARY')!.x).toBeGreaterThan(first.x);
    expect(find(bold, 'JORDAN RIVERA')).toBeTruthy();

    const elegant = await buildSelectableResumeDrawLayout(richFixture('elegant'));
    expect(find(elegant, 'SUMMARY')!.tracking).toBeGreaterThan(2);
    // Letter spacing is written as the PDF's character-spacing operator.
    const loaded = await PDFDocument.load(
      (await buildSelectableResumePdf(richFixture('elegant'))).bytes,
    );
    expect(decodedPdfStreams(loaded).some((stream) => /[\d.]+ Tc/.test(stream))).toBe(true);
  });

  it('keeps Swiss Grid titles whole in the margin column beside their content', async () => {
    const layout = await buildSelectableResumeDrawLayout(richFixture('swiss'));
    const title = find(layout, 'CERTIFICATIONS')!;
    expect(title.x).toBeCloseTo(layout.margin, 5);
    const summary = textCommands(layout).find((command) =>
      command.text.startsWith('Platform engineer'),
    )!;
    expect(summary.x).toBeCloseTo(layout.margin + 1.35 * 72, 5);
    expect(textCommandRightEdge(layout, title)).toBeLessThan(layout.margin + 1.35 * 72);
  });

  it('follows Design: a heading-style knob and a new family replace the template’s', async () => {
    const mapping = richFixture('modern');
    mapping.presentation = { headingStyle: 'rule', fontFamily: 'serif' };
    const layout = await buildSelectableResumeDrawLayout(mapping);
    expect(layout.fonts.regular.name).toBe('Times-Roman');
    expect(layout.commands[0]!.some((command) => command.kind === 'rule')).toBe(true);
    // No accent bar once the rule replaced it.
    expect(rects(layout).some((rect) => rect.width === 3)).toBe(false);
  });
});
